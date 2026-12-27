import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, test } from 'vitest';
import { readAnswer } from '../src/core/read.ts';
import { askWeb, type WebOptions } from '../src/run/web.ts';

const known = new Set(['BR-01']);
const read = (body: string) => readAnswer(body, '', { known });
const servers: ReturnType<typeof createServer>[] = [];

afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

async function serve(answer: (request: IncomingMessage, response: ServerResponse) => void) {
  const server = createServer(answer);
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/validate`;
}
const ask = (address: string, options: Partial<WebOptions> = {}, timeoutMs = 10_000) =>
  askWeb(address, { read, ...options })('<a>é</a>', 'one', AbortSignal.timeout(timeoutMs));
const reply = (status: number, body: string, headers = {}) =>
  serve((_, response) => response.writeHead(status, headers).end(body));

describe('askWeb', () => {
  test('posts the document as XML', async () => {
    let got = '';
    const address = await serve(async (request, response) => {
      const { method, url, headers } = request;
      got = `${method} ${url} ${headers['content-type']} ${headers['x-key']} `;
      for await (const chunk of request.setEncoding('utf8')) got += chunk;
      response.end('[BR-01]');
    });
    const answer = await ask(address, { headers: [['X-Key', 'secret']] });
    expect(answer).toEqual({ rules: ['BR-01'] });
    expect(got).toBe('POST /validate application/xml; charset=utf-8 secret <a>é</a>');
  });

  test('or as a form file', async () => {
    let [type, body] = ['', ''];
    const address = await serve(async (request, response) => {
      type = request.headers['content-type'] ?? '';
      for await (const chunk of request.setEncoding('utf8')) body += chunk;
      response.end('');
    });
    expect(await ask(address, { field: 'invoice' })).toEqual({ rules: [] });
    expect(type).toMatch(/^multipart\/form-data; boundary=/);
    expect(body).toMatch(/name="invoice"; filename="one\.xml"/);
    expect(body).toContain('<a>é</a>');
  });

  test('headers given replace its own', async () => {
    let type = '';
    const address = await serve((request, response) => {
      type = request.headers['content-type'] ?? '';
      response.end();
    });
    await ask(address, { headers: [['content-type', 'text/xml']] });
    expect(type).toBe('text/xml');
  });

  test.each([
    [200, 'BR-01', { rules: ['BR-01'] }],
    [200, '', { rules: [] }],
    [422, '{"errors":["BR-01"]}', { rules: ['BR-01'] }],
    [400, 'bad request', { failed: 'status 400' }],
    [401, 'who are you', { failed: 'status 401' }],
    [500, 'BR-01', { failed: 'status 500' }],
    [503, '', { failed: 'status 503' }],
  ])('status %i with %j', async (status, body, expected) => {
    expect(await ask(await reply(status, body))).toEqual(expected);
  });

  test('follows no redirect', async () => {
    let followed = false;
    const other = await serve((_, response) => {
      followed = true;
      response.end('BR-01');
    });
    const address = await reply(307, '', { location: other });
    expect(await ask(address)).toEqual({ failed: 'status 307, a redirect is not followed' });
    expect(followed).toBe(false);
  });

  test('stops an endless answer at 1 MB', async () => {
    const address = await serve((_, response) => {
      const more = () => {
        while (!response.destroyed && response.write('x'.repeat(65_536)));
      };
      response.on('drain', more);
      more();
    });
    expect(await ask(address)).toEqual({ failed: 'more than 1 MB of output' });
  });

  test('gives up at the time limit, before and inside an answer', async () => {
    const silent = await serve(() => {});
    const halting = await serve((_, response) => response.write('BR-01'));
    const start = performance.now();
    expect(await ask(silent, {}, 200)).toHaveProperty('failed');
    expect(await ask(halting, {}, 200)).toHaveProperty('failed');
    expect(performance.now() - start).toBeLessThan(5000);
  });

  test('a closed port is no answer', async () => {
    const address = await reply(200, '');
    servers[0]?.close();
    servers[0]?.closeAllConnections();
    expect(await ask(address)).toMatchObject({ failed: expect.stringContaining('ECONNREFUSED') });
  });

  test('bytes that are not UTF-8 do not break it', async () => {
    const address = await serve((_, response) => {
      response.end(Buffer.from([0xff, 0x20, ...Buffer.from('BR-01')]));
    });
    expect(await ask(address)).toEqual({ rules: ['BR-01'] });
  });
});

describe('addresses', () => {
  const make = (address: string, options: Partial<WebOptions> = {}) =>
    askWeb(address, { read, ...options });

  test.each([
    'http://localhost:1/',
    'http://LOCALHOST/',
    'http://a.localhost/x',
    'https://127.8.9.1/',
    'http://[::1]:8080/',
    'http://2130706433/',
  ])('on this computer: %s', (address) => {
    expect(() => make(address)).not.toThrow();
  });

  test.each([
    'https://example.com/',
    'http://10.0.0.1/',
    'http://localhost.example.com/',
    'http://127.0.0.1.example.com/',
    'http://0.0.0.0/',
    'http://[::2]/',
  ])('elsewhere, only with a word that it is yours: %s', (address) => {
    expect(() => make(address)).toThrow('--my-server');
    expect(() => make(address, { myServer: true })).not.toThrow();
  });

  test.each([
    ['file:///etc/passwd', 'http'],
    ['ftp://localhost/', 'http'],
    ['localhost:8080', 'http'],
    ['nonsense', 'not an address'],
    ['http://user:word@localhost/', '--header'],
  ])('refused: %s', (address, expected) => {
    expect(() => make(address, { myServer: true })).toThrow(expected);
  });

  test('an address that cannot be read is not shown: it may hold a password', () => {
    expect(() => make('http://me:secret@ho st/')).toThrow('not an address');
    expect(() => make('http://me:secret@ho st/')).not.toThrow('secret');
  });

  test('a header that cannot be sent is refused without showing its value', () => {
    const headers: [string, string][] = [['X-Key', 'secret\r\nX: y']];
    expect(() => make('http://localhost/', { headers })).toThrow('X-Key');
    expect(() => make('http://localhost/', { headers })).not.toThrow('secret');
  });
});
