import { lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { ReadOptions } from './core/read.ts';
import { readAnswer } from './core/read.ts';
import { clean } from './core/report.ts';
import type { Answer, Report } from './core/types.ts';
import { MAX_OUTPUT, TOO_MUCH } from './run/command.ts';
import { decode } from './text.ts';

const MAX_FILE = 20_000_000;

/** What has an official case under this name. */
type Ids = Pick<ReadonlySet<string>, 'has'>;

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string';
export const isNames = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(isText);

/** The answers in `{ "<id>": ["BR-01"] | null }`. Every id has to be one of the official ones. */
export function answersFrom(value: unknown, ids: Ids): Map<string, Answer> {
  if (!isObject(value)) throw new TypeError('must hold an object');
  return new Map(
    Object.entries(value).map(([id, rules]): [string, Answer] => {
      if (!ids.has(id)) throw new TypeError(`No official case is named "${clean(id)}"`);
      if (rules === null) return [id, { failed: 'no answer' }];
      if (!isNames(rules)) throw new TypeError(`${id}: a list of rule names or null`);
      return [id, { rules }];
    }),
  );
}

function readJson(path: string): { value: unknown } | undefined {
  const stats = statSync(path);
  if (!stats.isFile()) throw new TypeError(`${path} is not a regular file`);
  if (stats.size > MAX_FILE) throw new TypeError(`${path} is larger than 20 MB`);
  try {
    return { value: JSON.parse(decode(readFileSync(path))) };
  } catch {
    return undefined;
  }
}

/** One output in a folder. No link is followed and nothing large is read. */
function readOutput(path: string): { text: string } | { failed: string } {
  const stats = lstatSync(path);
  if (!stats.isFile()) return { failed: 'not a regular file' };
  if (stats.size > MAX_OUTPUT) return { failed: TOO_MUCH };
  return { text: decode(readFileSync(path)) };
}

/**
 * The outputs `<id>.<any ending>` in a folder. Other files are left alone, and so are the invoices
 * themselves, which stand there when the outputs were written beside them.
 */
function folderAnswers(
  folder: string,
  documents: ReadonlyMap<string, string>,
  options: ReadOptions,
): Map<string, Answer> {
  const answers = new Map<string, Answer>();
  for (const name of readdirSync(folder).sort()) {
    const [id = ''] = name.split('.', 1);
    const document = documents.get(id);
    if (document === undefined || id === name) continue;
    const output = readOutput(join(folder, name));
    if ('text' in output && output.text === document) continue;
    if (answers.has(id)) throw new TypeError(`Two outputs for ${id}`);
    answers.set(id, 'text' in output ? readAnswer(output.text, '', options) : output);
  }
  if (answers.size === 0) {
    throw new TypeError(`${folder} holds no output named after a case, such as <id>.txt`);
  }
  return answers;
}

/** The answers in a file or a folder. `documents` holds what a validator gets for each id. */
export function readAnswers(
  path: string,
  documents: ReadonlyMap<string, string>,
  options: ReadOptions,
): Map<string, Answer> {
  if (statSync(path).isDirectory()) return folderAnswers(path, documents, options);
  if (options.path !== undefined || options.refused !== undefined) {
    throw new TypeError('--ids and --refused are for a folder of outputs, not for a file');
  }
  const parsed = readJson(path);
  if (!parsed) throw new TypeError(`${path} is not JSON`);
  if (!isObject(parsed.value)) throw new TypeError(`${path} must hold an object`);
  return answersFrom(parsed.value, documents);
}

function isReport(value: unknown): value is Report {
  if (!(isObject(value) && isObject(value['whole']) && Array.isArray(value['rules']))) return false;
  const { falseAlarms, unanswered } = value['whole'];
  return (
    value['rules'].every((one) => isObject(one) && isText(one['rule']) && isText(one['state'])) &&
    Array.isArray(falseAlarms) &&
    falseAlarms.every((one) => isObject(one) && isText(one['id'])) &&
    isNames(unanswered)
  );
}

/** An earlier report, as `--json` printed it. */
export function readReport(path: string): Report {
  const value = readJson(path)?.value;
  if (!isReport(value)) throw new TypeError(`${path} is not a report of this command`);
  return value;
}
