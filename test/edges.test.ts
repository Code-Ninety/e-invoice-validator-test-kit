import { mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { answersFrom } from '../src/answers.ts';
import { loadCases } from '../src/cases.ts';
import { run } from '../src/command.ts';
import { compareAnswers } from '../src/core/compare.ts';
import { renderReport } from '../src/core/report.ts';
import { selectCases } from '../src/core/select.ts';
import { createServer } from '../src/mcp/server.ts';
import { tools } from '../src/mcp/tools.ts';

const folder = mkdtempSync(join(tmpdir(), 'kit-edges-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

async function command(args: string[], terminal = false) {
  let err = '';
  const code = await run(args, {
    version: '1.2.3',
    terminal,
    out: () => {},
    err: (text) => {
      err += text;
    },
    serve: async () => {},
  });
  return { code, err };
}

test('shows progress on a terminal', async () => {
  const { err } = await command(['run', '--rule', 'BR-29', '--', process.execPath, '-e', ''], true);
  expect(err).toMatch(/^\r1 of \d+\r2 of/);
  expect(err).toMatch(/(\d+) of \1\n$/);
});

test('an error begins on a line of its own', async () => {
  const words = [process.execPath, '-e', 'process.exitCode = 1'];
  const { err } = await command(['run', '--', ...words], true);
  expect(err).toMatch(/\r\d+ of 1202\ne-invoice-validator-test-kit: The first 5/);
});

test('says why a folder cannot be made', async () => {
  const { code, err } = await command(['export', join(folder, 'no', 'parent')]);
  expect([code, err.includes('ENOENT')]).toEqual([2, true]);
});

test('reads no baseline larger than 20 MB', async () => {
  const large = join(folder, 'large.json');
  writeFileSync(large, '');
  truncateSync(large, 20_000_001);
  const { err } = await command(['compare', '--baseline', large, large]);
  expect(err).toContain('is larger than 20 MB');
});

test.skipIf(process.platform === 'win32')('reads no device as answers', async () => {
  const { err } = await command(['compare', '/dev/null']);
  expect(err).toContain('is not a regular file');
});

test('answers have to be an object', () => {
  expect(() => answersFrom([], new Set())).toThrow('must hold an object');
});

test('counts false alarms in the plural', () => {
  const set = selectCases(loadCases(), { rules: ['BR-29'] });
  const answers = new Map(set.cases.map(({ id }) => [id, { rules: ['BR-29'] }]));
  expect(renderReport(compareAnswers(set, answers), set, {})).toMatch(/\d false alarms\n/);
});

describe('the server', () => {
  const server = createServer({ name: 'test', version: '1', tools });
  const _meta = {
    'io.modelcontextprotocol/protocolVersion': '2026-07-28',
    'io.modelcontextprotocol/clientCapabilities': {},
  };
  const send = (method: string, params: object) => server({ id: 1, method, params });

  test('lists and calls its tools in both kinds of revision', () => {
    const names = { tools: [{ name: 'official_cases' }, { name: 'compare_answers' }] };
    expect(send('tools/list', { _meta })).toMatchObject({ result: names });
    send('initialize', {});
    expect(send('tools/list', {})).toMatchObject({ result: names });
    const call = { name: 'official_cases', arguments: { rule: 'BR-29' } };
    expect(send('tools/call', call)).toMatchObject({ result: { isError: false } });
    expect(send('tools/call', { name: 'official_cases', arguments: [] })).toMatchObject({
      error: { code: -32602 },
    });
  });
});
