import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { readAnswers, readReport } from './answers.ts';
import { loadCases } from './cases.ts';
import { compareAnswers, passes, worse } from './core/compare.ts';
import { type ReadOptions, readAnswer } from './core/read.ts';
import { clean, renderReport } from './core/report.ts';
import { documentText, selectCases } from './core/select.ts';
import type { CaseSet, Report, Selection, Syntax } from './core/types.ts';
import { testValidator } from './index.ts';
import { type Ask, CannotRunError } from './run/ask.ts';
import { askCommand, endAll } from './run/command.ts';
import { askWeb } from './run/web.ts';

const NAME = 'e-invoice-validator-test-kit';

export const HELP = `Usage:
  ${NAME} run [options] -- <command> [arguments]
  ${NAME} run [options] --url <address>
  ${NAME} export <new folder>
  ${NAME} compare [options] <answers.json | folder>
  ${NAME} mcp

Runs the official EN 16931 cases against your validator and shows, rule by rule, where its
answers differ. The word INVOICE_FILE in the command is replaced by the file with the invoice.
Without it the invoice goes to standard input. --url sends one POST per invoice.

Which cases:
  --rule <id>          only this rule, may be repeated; leaves the whole invoices out
  --syntax ubl|cii     only one syntax
  --cases-only         no whole invoices

Reading answers:
  --ids <path>         where the rule names stand in JSON, such as errors[].id
  --refused <text>     an answer with this text in it is a refusal, not an answer

Asking an address:
  --url <address>      POST one invoice per request
  --field <name>       send it as a file in a form, under this name
  --header "N: value"  add a header, may be repeated
  --my-server          allow an address that is not this computer

Running:
  --parallel <1-32>    how many at a time (4)
  --timeout <seconds>  per invoice (30)
  --keep-going         do not stop when the first five all get no answer

Output:
  --baseline <file>    an earlier --json report: only what got worse counts
  --all                every case of the rules that differ or are incomplete, not just three
  --json               the report as JSON
  -h, --help
  -v, --version

compare reads { "<id>": ["BR-01"] | null }, where null is no answer, or a folder with one output
per case, named <id>.txt or with any other ending.

Exit codes: 0 everything agrees (with --baseline: nothing is worse), 1 it does not, 2 could not run.
`;

export interface Around {
  version: string;
  terminal: boolean;
  out: (text: string) => void;
  err: (text: string) => void;
  serve: () => Promise<void>;
}

const OPTIONS = {
  rule: { type: 'string', multiple: true },
  syntax: { type: 'string' },
  'cases-only': { type: 'boolean' },
  ids: { type: 'string' },
  refused: { type: 'string' },
  url: { type: 'string' },
  field: { type: 'string' },
  header: { type: 'string', multiple: true },
  'my-server': { type: 'boolean' },
  parallel: { type: 'string' },
  timeout: { type: 'string' },
  'keep-going': { type: 'boolean' },
  baseline: { type: 'string' },
  all: { type: 'boolean' },
  json: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
} as const;

const PATH = /^(?:[^.[\]]*\[\]|[^.[\]]+)(?:\.[^.[\]]+(?:\[\])?)*$/;
const HEADER = /^([^:]+):(.*)$/s;
const DIGITS = /^\d+$/;

const parse = (args: string[]) =>
  parseArgs({ args, options: OPTIONS, allowPositionals: true, strict: true });
type Values = ReturnType<typeof parse>['values'];

const CHOICE = ['rule', 'syntax', 'cases-only'];
/** The options of each command. `run` takes them all. */
const TAKES = {
  compare: [...CHOICE, 'ids', 'refused', 'baseline', 'all', 'json'],
  export: CHOICE,
  mcp: [],
};

interface Call {
  values: Values;
  targets: string[];
  words: string[];
  around: Around;
}

/** An option that would do nothing is a mistake, so it is said. */
function checkOptions(name: keyof typeof TAKES, { values, words }: Call): void {
  const takes: string[] = TAKES[name];
  const other = Object.keys(values).find((option) => !takes.includes(option));
  if (other !== undefined) throw new TypeError(`--${other} does not go with ${name}`);
  if (words.length > 0) throw new TypeError('Only run takes a command after --');
}

function wholeNumber(
  text: string | undefined,
  option: string,
  most: number,
  usual: number,
): number {
  if (text === undefined) return usual;
  const value = Number(text);
  if (!DIGITS.test(text) || value < 1 || value > most) {
    throw new TypeError(`${option} is a whole number from 1 to ${most}`);
  }
  return value;
}

function selectionOf(values: Values): Selection {
  const { rule, syntax } = values;
  if (syntax !== undefined && syntax !== 'ubl' && syntax !== 'cii') {
    throw new TypeError('--syntax is ubl or cii');
  }
  return {
    whole: !values['cases-only'],
    ...(rule && { rules: rule }),
    ...(syntax && { syntax: syntax as Syntax }),
  };
}

function readingOf({ ids, refused }: Values, set: CaseSet): ReadOptions {
  if (ids !== undefined && !PATH.test(ids)) {
    throw new TypeError('--ids is a path such as errors[].id or [].rule');
  }
  return {
    known: set.rules,
    ...(ids !== undefined && { path: ids }),
    ...(refused !== undefined && { refused }),
  };
}

function headerOf(text: string): [string, string] {
  const [, name, value] = HEADER.exec(text) ?? [];
  if (name === undefined || value === undefined) {
    throw new TypeError('Write a header as --header "Name: value"');
  }
  return [name.trim(), value.trim()];
}

/** How to ask, from either a command or an address. */
function askerOf({ values, words }: Call, reading: ReadOptions, folder: () => string): Ask {
  const { url, field, header } = values;
  if (words.length > 0 && url !== undefined) {
    throw new TypeError('Give a command or an address, not both');
  }
  const read = (stdout: string, stderr: string) => readAnswer(stdout, stderr, reading);
  if (url !== undefined) {
    return askWeb(url, {
      read: (body) => read(body, ''),
      headers: (header ?? []).map(headerOf),
      myServer: values['my-server'] === true,
      ...(field !== undefined && { field }),
    });
  }
  const lone = (['field', 'header', 'my-server'] as const).find(
    (name) => values[name] !== undefined,
  );
  if (lone) throw new TypeError(`--${lone} goes with --url`);
  if (words.length === 0) {
    throw new TypeError('Name a command after -- or an address with --url');
  }
  return askCommand(words, { folder: folder(), read });
}

/** A private folder, made when first needed and removed at the end, also on Ctrl-C. */
function temporary() {
  let folder: string | undefined;
  const remove = () => {
    endAll();
    if (folder !== undefined) rmSync(folder, { recursive: true, force: true });
  };
  process.once('exit', remove);
  return {
    folder: () => {
      folder ??= mkdtempSync(join(tmpdir(), `${NAME}-`));
      return folder;
    },
    done: () => {
      process.off('exit', remove);
      remove();
    },
  };
}

function progress({ terminal, err }: Around, total: number) {
  let done = 0;
  return {
    answered: () => {
      done += 1;
      if (terminal) err(`\r${done} of ${total}`);
    },
    end: () => {
      if (terminal && done > 0) err('\n');
    },
  };
}

function finish(call: Call, report: Report, set: CaseSet, before: Report | undefined): number {
  const { values, around } = call;
  const fallen = before && worse(report, before);
  const change = fallen?.length
    ? `Worse than before: ${fallen.join(', ')}\n`
    : 'Nothing is worse than before.\n';
  if (values.json) {
    around.out(`${JSON.stringify(report, null, 2)}\n`);
    if (fallen?.length) around.err(change);
  } else {
    around.out(renderReport(report, set, { all: values.all === true }));
    if (fallen) around.out(`\n${change}`);
  }
  return (fallen ? fallen.length === 0 : passes(report)) ? 0 : 1;
}

const baselineOf = ({ baseline }: Values) =>
  baseline === undefined ? undefined : readReport(baseline);

async function runValidator(call: Call): Promise<number> {
  const { values, targets, around } = call;
  if (targets.length > 0) throw new TypeError('Name a command after -- or an address with --url');
  const selection = selectionOf(values);
  const set = selectCases(loadCases(), selection);
  const parallel = wholeNumber(values.parallel, '--parallel', 32, 4);
  const timeout = wholeNumber(values.timeout, '--timeout', 3600, 30);
  const reading = readingOf(values, set);
  const before = baselineOf(values);
  const shown = progress(around, set.cases.length + set.whole.length);
  const temp = temporary();
  try {
    const ask = askerOf(call, reading, temp.folder);
    const report = await testValidator((xml, id, signal) => ask(xml, id, signal), {
      ...selection,
      parallel,
      timeoutMs: timeout * 1000,
      keepGoing: values['keep-going'] === true,
      onAnswer: shown.answered,
    });
    return finish(call, report, set, before);
  } finally {
    shown.end();
    temp.done();
  }
}

function compareGiven(call: Call): number {
  checkOptions('compare', call);
  const { values, targets } = call;
  const [path] = targets;
  if (path === undefined || targets.length > 1) {
    throw new TypeError('Name the file or folder of answers');
  }
  const all = loadCases();
  const set = selectCases(all, selectionOf(values));
  const documents = new Map(
    [...all.cases, ...all.whole].map(({ id, xml }) => [id, documentText(xml)]),
  );
  const answers = readAnswers(path, documents, readingOf(values, all));
  return finish(call, compareAnswers(set, answers), set, baselineOf(values));
}

function exportCases(call: Call): number {
  checkOptions('export', call);
  const { values, targets, around } = call;
  const [folder] = targets;
  if (folder === undefined || targets.length > 1) throw new TypeError('Name a new folder');
  const set = selectCases(loadCases(), selectionOf(values));
  try {
    mkdirSync(folder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    throw new TypeError(`${folder} exists already`);
  }
  for (const { id, xml } of [...set.cases, ...set.whole]) {
    writeFileSync(join(folder, `${id}.xml`), documentText(xml));
  }
  const list = {
    ...set,
    cases: set.cases.map(({ xml: _, ...one }) => one),
    whole: set.whole.map(({ id }) => ({ id })),
  };
  writeFileSync(join(folder, 'cases.json'), `${JSON.stringify(list, null, 2)}\n`);
  around.out(
    `${set.cases.length} cases and ${set.whole.length} whole invoices written to ${folder}\n`,
  );
  return 0;
}

async function dispatch(args: string[], around: Around): Promise<number> {
  const split = args.indexOf('--');
  const words = split < 0 ? [] : args.slice(split + 1);
  const { values, positionals } = parse(split < 0 ? args : args.slice(0, split));
  if (values.help) {
    around.out(HELP);
    return 0;
  }
  if (values.version) {
    around.out(`${around.version}\n`);
    return 0;
  }
  const [name, ...targets] = positionals;
  const call = { values, targets, words, around };
  if (name === 'run') return runValidator(call);
  if (name === 'compare') return compareGiven(call);
  if (name === 'export') return exportCases(call);
  if (name === 'mcp') {
    checkOptions('mcp', call);
    if (targets.length > 0) throw new TypeError('mcp takes nothing else');
    await around.serve();
    return 0;
  }
  if (name !== undefined) around.err(`Unknown command "${clean(name)}"\n`);
  around.err(HELP);
  return 2;
}

export async function run(args: string[], around: Around): Promise<number> {
  try {
    return await dispatch(args, around);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const known = error instanceof CannotRunError ? clean(message) : message;
    around.err(`${NAME}: ${known}\n`);
    return 2;
  }
}
