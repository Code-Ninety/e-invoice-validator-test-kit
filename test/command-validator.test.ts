import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { readAnswer } from '../src/core/read.ts';
import type { Answer } from '../src/core/types.ts';
import { askAll } from '../src/run/ask.ts';
import { askCommand } from '../src/run/command.ts';

const fixture = join(import.meta.dirname, 'fixtures', 'validator.mjs');
const known = new Set(['BR-01', 'BR-02']);
const read = (stdout: string, stderr: string) => readAnswer(stdout, stderr, { known });
const outputs: string[] = [];
const keep = (stdout: string): Answer => {
  outputs.push(stdout);
  return { rules: [] };
};
let folder = '';

beforeEach(() => {
  outputs.length = 0;
  folder = mkdtempSync(join(tmpdir(), 'kit test '));
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

function ask(words: string[], reader = read, timeoutMs = 20_000, xml = '<a>é</a>') {
  const command = askCommand([process.execPath, fixture, ...words], { folder, read: reader });
  return command(xml, 'one', AbortSignal.timeout(timeoutMs));
}

describe('askCommand', () => {
  test('puts the file where INVOICE_FILE stands, and nothing else changes', async () => {
    const strange = [
      'words',
      '$HOME',
      '`id`',
      '; exit 1',
      '*',
      'a b',
      '--in=INVOICE_FILE',
      '"',
      '',
    ];
    await ask(strange, keep);
    const given = JSON.parse(outputs[0] ?? '') as string[];
    expect(given.map((word) => word.replace(join(folder, 'one.xml'), 'INVOICE_FILE'))).toEqual(
      strange,
    );
  });

  test('writes the document into the file, and removes it afterwards', async () => {
    await ask(['echo', 'INVOICE_FILE'], keep);
    expect(outputs).toEqual(['<a>é</a>']);
    expect(readdirSync(folder)).toEqual([]);
  });

  test('writes to standard input when no word holds INVOICE_FILE', async () => {
    await ask(['echo'], keep);
    expect(outputs).toEqual(['<a>é</a>']);
    expect(readdirSync(folder)).toEqual([]);
  });

  test('takes an answer whatever the exit code is', async () => {
    expect(await ask(['exit-1', 'INVOICE_FILE'])).toEqual({ rules: ['BR-01'] });
    expect(await ask(['silent', 'INVOICE_FILE'])).toEqual({ rules: [] });
  });

  test('reads JSON behind a byte order mark, as .NET writes it', async () => {
    const script = "process.stdout.write('\\ufeff' + JSON.stringify({ errors: ['BR-01'] }))";
    const asJson = (stdout: string, stderr: string) =>
      readAnswer(stdout, stderr, { known, path: 'errors[]' });
    const command = askCommand([process.execPath, '-e', script], { folder, read: asJson });
    expect(await command('<a/>', 'one', AbortSignal.timeout(20_000))).toEqual({ rules: ['BR-01'] });
  });

  test('takes a crash without output as no answer', async () => {
    expect(await ask(['crash', 'INVOICE_FILE'])).toEqual({ failed: 'exit code 3 and no output' });
  });

  test.skipIf(process.platform === 'win32')('takes half an answer as none', async () => {
    expect(await ask(['killed', 'INVOICE_FILE'])).toEqual({ failed: 'ended by SIGKILL' });
  });

  test('does not mind a validator that closes its input', async () => {
    const large = `<a>${'x'.repeat(3_000_000)}</a>`;
    expect(await ask(['closed-input'], read, 20_000, large)).toEqual({ rules: ['BR-01'] });
  });

  test('stops an endless output at 1 MB', async () => {
    const start = performance.now();
    expect(await ask(['flood', 'INVOICE_FILE'])).toEqual({ failed: 'more than 1 MB of output' });
    expect(performance.now() - start).toBeLessThan(10_000);
  });

  test('ends a validator that hangs, and its children', async () => {
    const note = `${folder}-child`;
    const start = performance.now();
    const answer = await ask(['child', note, 'INVOICE_FILE'], read, 1500);
    expect(answer).toHaveProperty('failed');
    expect(performance.now() - start).toBeLessThan(8000);
    expect(readdirSync(folder)).toEqual([]);
    const child = Number(readFileSync(note, 'utf8'));
    rmSync(note);
    expect(child).toBeGreaterThan(0);
    for (let tries = 0; tries < 40 && isAlive(child); tries += 1) await sleep(50);
    expect(isAlive(child)).toBe(false);
  });

  test('says when the command cannot be started, and stops the whole run', async () => {
    const command = askCommand(['no-such-validator', 'INVOICE_FILE'], { folder, read });
    await expect(command('<a/>', 'one', AbortSignal.timeout(5000))).rejects.toThrow(
      'Cannot start "no-such-validator"',
    );
    const documents = [{ id: 'one', text: '<a/>' }];
    await expect(askAll(documents, command, { parallel: 1, timeoutMs: 5000 })).rejects.toThrow(
      'Cannot start "no-such-validator"',
    );
  });
});

function isAlive(id: number): boolean {
  try {
    process.kill(id, 0);
    return true;
  } catch {
    return false;
  }
}
