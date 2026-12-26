// Installs the packed package in an empty folder and uses it the ways a stranger would.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { npm } from './npm.ts';

const { name, version } = JSON.parse(readFileSync('package.json', 'utf8')) as {
  name: string;
  version: string;
};
const tsc = resolve('node_modules/typescript/bin/tsc');
const folder = mkdtempSync(join(tmpdir(), 'smoke-'));
try {
  const [packed] = JSON.parse(
    npm(['pack', '--json', '--ignore-scripts', '--loglevel=error', '--pack-destination', folder]),
  ) as { filename: string }[];
  assert(packed);
  writeFileSync(join(folder, 'package.json'), '{ "private": true, "type": "module" }');
  npm(['install', '--ignore-scripts', '--no-audit', '--no-fund', `./${packed.filename}`], folder);

  // Library, and its types as a strict user sees them.
  writeFileSync(
    join(folder, 'use.ts'),
    `import { passes, type Report, testValidator } from '${name}';
const report: Report = await testValidator(() => [], { rules: ['BR-29'] });
if (passes(report) || report.states['never-reported'] !== 1) throw new Error('wrong answer');
`,
  );
  const strict = ['--strict', '--module', 'nodenext', '--target', 'es2023', '--types', ''];
  execFileSync(process.execPath, [tsc, ...strict, 'use.ts'], { cwd: folder, stdio: 'inherit' });
  execFileSync(process.execPath, ['use.js'], { cwd: folder, stdio: 'inherit' });

  // Command: a validator of one line, which reports nothing.
  writeFileSync(join(folder, 'quiet.js'), '');
  const quiet = command(['run', '--rule', 'BR-29', '--', process.execPath, 'quiet.js']);
  assert.equal(quiet.status, 1, quiet.stderr);
  assert.match(quiet.stdout, /\nNever reported: BR-29\n/);
  writeFileSync(join(folder, 'answers.json'), '{ "ubl-invoice_BR-29_1": [] }');
  const compared = command(['compare', '--rule', 'BR-29', '--json', 'answers.json']);
  assert.equal(compared.status, 1, compared.stderr);
  assert.equal(JSON.parse(compared.stdout).answers.right, 1);
  assert.equal(command(['export', 'cases']).status, 0);
  assert.match(readFileSync(join(folder, 'cases', 'ubl-invoice_BR-29_1.xml'), 'utf8'), /<Invoice/);
  assert.equal(command(['--version']).stdout, `${version}\n`);
  assert.equal(command(['wrong']).status, 2);

  // MCP server: one request in, one answer out, and it ends when its input closes.
  const _meta = {
    'io.modelcontextprotocol/protocolVersion': '2026-07-28',
    'io.modelcontextprotocol/clientCapabilities': {},
  };
  const request = { jsonrpc: '2.0', id: 1, method: 'server/discover', params: { _meta } };
  const mcp = command(['mcp'], `${JSON.stringify(request)}\n`);
  assert.equal(mcp.status, 0);
  assert.deepEqual(JSON.parse(mcp.stdout).result.supportedVersions, ['2026-07-28']);

  console.log(`${packed.filename}: library, types, command and MCP server work`);
} finally {
  rmSync(folder, { recursive: true, force: true });
}

function command(args: string[], input = '') {
  const cli = process.env['npm_execpath'] ?? '';
  const all = [cli, 'exec', '--offline', '--no', '--', name, ...args];
  return spawnSync(process.execPath, all, {
    cwd: folder,
    input,
    encoding: 'utf8',
    timeout: 60_000,
  });
}
