// Runs CEN's own rules over all the cases with the kit: they have to agree everywhere.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import SaxonJS from 'saxon-js';
import { loadCases } from '../src/cases.ts';
import { readAnswer } from '../src/core/read.ts';
import { renderReport } from '../src/core/report.ts';
import { testValidator } from '../src/index.ts';

const RULES = [
  [
    'ubl',
    'ubl/xslt/EN16931-UBL-validation.xslt',
    'fc4e6cfa8596bba0c2abd19038a98960c6ee9fc1f44566787c115efd4f4aca7c',
  ],
  [
    'cii',
    'cii/xslt/EN16931-CII-validation.xslt',
    '0757f07909938b1b297b8356ab7b66406c89f1b342325385d6a2def998c817f0',
  ],
] as const;

const set = loadCases();
const recorded: Record<string, string[]> = JSON.parse(
  readFileSync('test/key/official-rules-answers.json', 'utf8'),
);
const folder = mkdtempSync(join(tmpdir(), 'reference-'));
try {
  const compiled = { ubl: '', cii: '' };
  for (const [syntax, path, sha256] of RULES) compiled[syntax] = await compile(path, sha256);

  const different: string[] = [];
  const report = await testValidator(
    async (xml, id) => {
      const syntax = /^(?:whole_)?cii/.test(id) ? 'cii' : 'ubl';
      const { principalResult } = await SaxonJS.transform(
        {
          stylesheetFileName: compiled[syntax],
          sourceText: xml,
          destination: 'serialized',
        },
        'async',
      );
      const answer = readAnswer(principalResult, '', { known: set.rules });
      const expected = recorded[id];
      if (expected && 'rules' in answer && !same(answer.rules, expected)) different.push(id);
      return answer;
    },
    { parallel: 1 },
  );

  console.log(renderReport(report, set, {}));
  console.log(`differences from test/key/official-rules-answers.json: ${different.length}`);
  for (const id of different.slice(0, 20)) console.log(`  ${id}`);
  const { right } = report.answers;
  if (right !== 1142 || report.whole.clean !== 62 || different.length > 0) process.exitCode = 1;
} finally {
  rmSync(folder, { recursive: true, force: true });
}

function same(one: string[], other: string[]): boolean {
  return one.toSorted().join() === other.toSorted().join();
}

/** Fetches a rule file of the same commit as the cases, checks its hash and compiles it. */
async function compile(path: string, sha256: string): Promise<string> {
  const repository = new URL(set.source).pathname;
  const address = `https://raw.githubusercontent.com${repository}/${set.commit}/${path}`;
  const response = await fetch(address, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`${address}: status ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const found = createHash('sha256').update(bytes).digest('hex');
  if (found !== sha256) throw new Error(`${address}: hash ${found}, expected ${sha256}`);
  const name = join(folder, path.replaceAll('/', '-'));
  writeFileSync(name, bytes);
  const out = `${name}.sef.json`;
  const xslt3 = resolve('node_modules/xslt3/xslt3.js');
  execFileSync(process.execPath, [xslt3, `-xsl:${name}`, `-export:${out}`, '-nogo'], {
    cwd: folder,
    stdio: 'inherit',
  });
  return out;
}
