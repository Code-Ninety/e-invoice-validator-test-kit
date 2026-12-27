import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { HELP, run } from '../src/command.ts';
import type { Report } from '../src/core/types.ts';

const NAME = 'e-invoice-validator-test-kit';
const fixture = join(import.meta.dirname, 'fixtures', 'validator.mjs');
const validator = (mode: string) => ['--', process.execPath, fixture, mode, 'INVOICE_FILE'];
const recorded: Record<string, string[]> = JSON.parse(
  readFileSync('test/key/official-rules-answers.json', 'utf8'),
);
let folder = '';

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'kit-'));
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

async function command(...args: string[]) {
  let [out, err, served] = ['', '', false];
  const code = await run(args, {
    version: '1.2.3',
    terminal: false,
    out: (text) => {
      out += text;
    },
    err: (text) => {
      err += text;
    },
    serve: async () => {
      served = true;
    },
  });
  return { code, out, err, served };
}
const save = (name: string, content: unknown) => {
  const path = join(folder, name);
  writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content));
  return path;
};
const report = (out: string) => JSON.parse(out) as Report;
const some = ['--rule', 'BR-CO-15', '--rule', 'BR-29'];

describe('run', () => {
  test("agrees with CEN's own rules, played back", { timeout: 60_000 }, async () => {
    const { code, out, err } = await command('run', ...some, ...validator('recorded'));
    expect(err).toBe('');
    expect(out).toMatch(/^Official EN 16931 cases, release 1\.3\.17: 2 rules, \d+ cases, 0 whole/);
    expect(out).toMatch(/\nagrees {12}2\n/);
    expect(code).toBe(0);
  });

  test('reads JSON at a place, and prints JSON', { timeout: 60_000 }, async () => {
    const args = ['run', '--rule', 'BR-29', '--json', '--ids', 'errors[].id'];
    const { code, out } = await command(...args, ...validator('json'));
    expect(report(out).states.agrees).toBe(1);
    expect(code).toBe(0);
  });

  test('answers 1 when a rule differs', { timeout: 60_000 }, async () => {
    const { code, out } = await command('run', '--rule', 'BR-01', ...validator('silent'));
    expect(out).toContain('Never reported: BR-01');
    expect(code).toBe(1);
  });

  test('answers 2 when nothing can be asked', async () => {
    const crash = await command('run', ...validator('crash'));
    expect(crash).toMatchObject({ code: 2, out: '' });
    expect(crash.err).toContain('exit code 3 and no output');
    const gone = await command('run', '--', 'no-such-validator');
    expect(gone).toMatchObject({ code: 2, out: '' });
    expect(gone.err).toBe(`${NAME}: Cannot start "no-such-validator": not found\n`);
  });

  test('asks an address', async () => {
    const keys: unknown[] = [];
    const server = createServer((request, response) => {
      keys.push(request.headers['x-key']);
      request.resume().on('end', () => response.end('refused by schema'));
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    const args = ['--rule', 'BR-01', '--url', url, '--header', 'X-Key: a: b'];
    const answered = await command('run', ...args);
    const refused = await command('run', ...args, '--refused', 'by schema', '--keep-going');
    server.close();
    expect(answered.out).toContain('Never reported: BR-01');
    expect(refused.out).toContain('BR-01  incomplete');
    expect([answered.code, refused.code, new Set(keys)]).toEqual([1, 1, new Set(['a: b'])]);
  });

  test.skipIf(process.platform === 'win32')('answers 2 when files run out', async () => {
    const words = 'ulimit -n 64; exec "$0" src/bin.ts run --parallel 32 -- sleep 2';
    const kit = spawn('/bin/sh', ['-c', words, process.execPath]);
    let err = '';
    kit.stderr.on('data', (part) => {
      err += part;
    });
    const [code] = await once(kit, 'close');
    expect(err).toBe(`${NAME}: Cannot start "sleep": too many open files, lower --parallel\n`);
    expect(code).toBe(2);
  });

  test('leaves no folder behind', async () => {
    const mine = () => readdirSync(tmpdir()).filter((name) => name.startsWith(NAME));
    const before = mine();
    await command('run', '--rule', 'BR-01', ...validator('silent'));
    await command('run', ...validator('crash'));
    expect(mine()).toEqual(before);
  });
});

const existsProcess = (id: number) => {
  try {
    return process.kill(id, 0);
  } catch {
    return false;
  }
};

describe.skipIf(process.platform === 'win32')('Ctrl-C', () => {
  test('ends the validator and removes the folder', { timeout: 20_000 }, async () => {
    const note = join(folder, 'child');
    const args = [
      'src/bin.ts',
      'run',
      '--',
      process.execPath,
      fixture,
      'child',
      note,
      'INVOICE_FILE',
    ];
    const kit = spawn(process.execPath, args, { env: { ...process.env, TMPDIR: folder } });
    while (!existsSync(note) || readFileSync(note, 'utf8') === '') await sleep(50);
    expect(readdirSync(folder)).toHaveLength(2);
    kit.kill('SIGINT');
    const [code] = await once(kit, 'exit');
    expect(code).toBe(130);
    expect(readdirSync(folder)).toEqual(['child']);
    const child = Number(readFileSync(note, 'utf8'));
    // A busy machine may take a moment to clear it away.
    await expect.poll(() => existsProcess(child), { timeout: 10_000 }).toBe(false);
  });
});

describe('export', () => {
  test('writes every document and what is asked about it', async () => {
    const target = join(folder, 'new');
    const { code, out } = await command('export', target);
    expect([code, out]).toEqual([0, `1140 cases and 62 whole invoices written to ${target}\n`]);
    const names = readdirSync(target);
    expect(names).toHaveLength(1203);
    expect(readFileSync(join(target, 'ubl-invoice_BR-29_1.xml'), 'utf8')).toMatch(
      /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<Invoice\s/,
    );
    const list = JSON.parse(readFileSync(join(target, 'cases.json'), 'utf8'));
    expect(list.licence).toBe('EUPL-1.2');
    expect(list.cases[0]).toEqual({
      id: 'ubl-invoice_BR-01_1',
      description: expect.any(String),
      expect: [{ rule: 'BR-01', broken: expect.any(Boolean) }],
    });
    expect(list.whole).toHaveLength(62);
  });

  test('writes into no folder that exists', async () => {
    const { code, err } = await command('export', folder);
    expect([code, err]).toEqual([2, `${NAME}: ${folder} exists already\n`]);
    expect(readdirSync(folder)).toEqual([]);
  });
});

describe('compare', () => {
  const whole = (answers: object) => ({ ...recorded, ...answers });

  test('reads a file of answers', async () => {
    const path = save('answers.json', whole({ 'ubl-invoice_BR-01_1': null }));
    const { code, out } = await command('compare', '--cases-only', '--json', path);
    const { answers, failures } = report(out);
    expect(answers).toEqual({ right: 1141, missed: 0, falseAlarms: 0, unanswered: 1 });
    expect(failures).toEqual([{ id: 'ubl-invoice_BR-01_1', reason: 'no answer' }]);
    expect(code).toBe(1);
  });

  test('reads a folder of outputs, one per document', async () => {
    const target = join(folder, 'outputs');
    mkdirSync(target);
    for (const [id, rules] of Object.entries(recorded)) {
      if (id.includes('_BR-CO-15_')) writeFileSync(join(target, `${id}.txt`), rules.join('\n'));
    }
    writeFileSync(join(target, 'notes.md'), 'BR-CO-15');
    const { code, out } = await command('compare', '--rule', 'BR-CO-15', '--json', target);
    expect(report(out).answers.missed).toBe(0);
    expect(report(out).answers.right).toBeGreaterThan(8);
    expect(code).toBe(report(out).answers.unanswered === 0 ? 0 : 1);
  });

  test.skipIf(process.platform === 'win32')('opens no link and no large file', async () => {
    const target = join(folder, 'outputs');
    mkdirSync(target);
    const secret = save('secret', 'BR-01');
    symlinkSync(secret, join(target, 'ubl-invoice_BR-01_1.txt'));
    writeFileSync(join(target, 'ubl-invoice_BR-01_2.txt'), 'x'.repeat(1_100_000));
    const { out } = await command('compare', '--rule', 'BR-01', '--json', target);
    expect(report(out).failures).toContainEqual({
      id: 'ubl-invoice_BR-01_1',
      reason: 'not a regular file',
    });
    expect(report(out).failures).toContainEqual({
      id: 'ubl-invoice_BR-01_2',
      reason: 'more than 1 MB of output',
    });
  });

  test('reads outputs named after the exported file, beside the exported files', async () => {
    const target = join(folder, 'cases');
    await command('export', '--rule', 'BR-29', target);
    const { err } = await command('compare', '--rule', 'BR-29', target);
    expect(err).toContain('holds no output named after a case');
    for (const [id, rules] of Object.entries(recorded)) {
      if (existsSync(join(target, `${id}.xml`))) {
        writeFileSync(join(target, `${id}.xml.txt`), rules.join('\n'));
      }
    }
    const { code, out } = await command('compare', '--rule', 'BR-29', target);
    expect(out).toMatch(/\nagrees {12}1\n/);
    expect(code).toBe(0);
  });

  test('reads what Windows PowerShell writes with >: UTF-16', async () => {
    const wide = (text: string) => Buffer.from(`\ufeff${text}`, 'utf16le');
    const target = join(folder, 'outputs');
    mkdirSync(target);
    for (const [id, rules] of Object.entries(recorded)) {
      writeFileSync(join(target, `${id}.txt`), wide(rules.join('\n')));
    }
    const args = ['compare', '--rule', 'BR-29'];
    const { code, out } = await command(...args, '--json', target);
    expect(code).toBe(0);
    const before = join(folder, 'before.json');
    writeFileSync(before, wide(out));
    expect((await command(...args, '--baseline', before, target)).code).toBe(0);
  });

  test('two outputs for one document are refused', async () => {
    const target = join(folder, 'outputs');
    mkdirSync(target);
    for (const end of ['txt', 'json'])
      writeFileSync(join(target, `ubl-invoice_BR-01_1.${end}`), '');
    const { code, err } = await command('compare', target);
    expect([code, err]).toEqual([2, `${NAME}: Two outputs for ubl-invoice_BR-01_1\n`]);
  });

  test.each([
    ['{"ubl-invoice_BR-1_1": []}', 'No official case is named "ubl-invoice_BR-1_1"'],
    ['{"__proto__": ["BR-01"]}', 'No official case is named "__proto__"'],
    ['{"ubl-invoice_BR-01_1": "BR-01"}', 'ubl-invoice_BR-01_1: a list of rule names or null'],
    ['{"ubl-invoice_BR-01_1": [1]}', 'ubl-invoice_BR-01_1: a list of rule names or null'],
    ['[]', 'must hold an object'],
    ['null', 'must hold an object'],
    ['{', 'is not JSON'],
  ])('refuses %s', async (content, expected) => {
    const { code, out, err } = await command('compare', save('answers.json', content));
    expect([code, out]).toEqual([2, '']);
    expect(err).toContain(expected);
  });

  test('with a baseline only what got worse counts', async () => {
    const first = save('first.json', whole({ 'ubl-invoice_BR-01_1': null }));
    const { out } = await command('compare', '--cases-only', '--json', first);
    const args = ['compare', '--cases-only', '--baseline', save('before.json', out)];
    expect((await command(...args, first)).code).toBe(0);
    const later = save('later.json', whole({ 'ubl-invoice_BR-CO-15_1': ['BR-CO-15'] }));
    const worse = await command(...args, later);
    expect(worse.code).toBe(1);
    expect(worse.out).toMatch(/\nWorse than before: BR-CO-15\n$/);
    const asJson = await command(...args, '--json', later);
    expect(report(asJson.out).states.differs).toBe(1);
    expect(asJson.err).toBe('Worse than before: BR-CO-15\n');
  });

  test.each(['{}', '[]', 'x', '{"rules":[{"rule":1}],"whole":{}}'])(
    'refuses %s as a baseline',
    async (content) => {
      const path = save('before.json', content);
      const { code, err } = await command('compare', '--baseline', path, save('a.json', recorded));
      expect(code).toBe(2);
      expect(err).toContain('before.json is not a report of this command');
    },
  );
});

describe('the command line', () => {
  test.each([
    ['--help', HELP],
    ['--version', '1.2.3\n'],
  ])('%s', async (option, expected) => {
    expect(await command(option)).toMatchObject({ code: 0, out: expected, err: '' });
  });

  test('the help names every option and the exit codes', () => {
    const named = new Set(HELP.match(/--[a-z][a-z-]*/g));
    const options =
      'rule syntax cases-only ids refused url field header my-server parallel timeout keep-going';
    for (const option of `${options} baseline all json help version`.split(' ')) {
      expect(named).toContain(`--${option}`);
    }
    expect(HELP).toContain('Exit codes: 0');
  });

  test.each([
    [[], 'Usage:'],
    [['wrong'], 'Unknown command "wrong"'],
    [['run'], 'Name a command after -- or an address with --url'],
    [['run', '--'], 'Name a command after -- or an address with --url'],
    [['run', '--url', 'http://localhost/', '--', 'x'], 'not both'],
    [['run', 'x'], 'Name a command after -- or an address with --url'],
    [['run', '--wrong', '--', 'x'], "Unknown option '--wrong'"],
    [['run', '--url', 'https://example.com/'], '--my-server'],
    [['run', '--rule', 'BR-99', '--', 'x'], 'No official case tests BR-99.'],
    [['run', '--syntax', 'edifact', '--', 'x'], '--syntax is ubl or cii'],
    [['run', '--parallel', '0', '--', 'x'], '--parallel is a whole number from 1 to 32'],
    [['run', '--parallel', '1e1', '--', 'x'], '--parallel is a whole number from 1 to 32'],
    [['run', '--timeout', '-1', '--', 'x'], '--timeout'],
    [['run', '--timeout', '3601', '--', 'x'], '--timeout is a whole number from 1 to 3600'],
    [['run', '--ids', 'a[0]', '--', 'x'], '--ids'],
    [['run', '--header', 'nothing', '--url', 'http://localhost/'], '--header "Name: value"'],
    [['run', '--field', 'x', '--', 'x'], '--field goes with --url'],
    [['compare'], 'Name the file or folder of answers'],
    [['compare', 'a', 'b'], 'Name the file or folder of answers'],
    [['compare', 'gone.json'], 'gone.json'],
    [['export'], 'Name a new folder'],
    [['compare', '--url', 'http://localhost/', 'a.json'], '--url does not go with compare'],
    [['compare', '--parallel', '9', 'a.json'], '--parallel does not go with compare'],
    [['compare', 'a.json', '--', 'java'], 'Only run takes a command after --'],
    [['compare', '--ids', 'a', 'package.json'], '--ids and --refused are for a folder of outputs'],
    [['export', '--json', 'x'], '--json does not go with export'],
    [['mcp', '--all'], '--all does not go with mcp'],
    [['mcp', 'x'], 'mcp takes nothing else'],
  ])('answers 2 for %j', async (args, expected) => {
    const { code, out, err } = await command(...args);
    expect([code, out]).toEqual([2, '']);
    expect(err).toContain(expected);
  });

  test('starts the server', async () => {
    expect(await command('mcp')).toMatchObject({ code: 0, out: '', served: true });
  });

  test('the licence of the cases travels with them', () => {
    expect(existsSync('data/LICENSE')).toBe(true);
    expect(readFileSync('data/LICENSE')).toEqual(readFileSync('official/LICENSE.txt'));
  });
});
