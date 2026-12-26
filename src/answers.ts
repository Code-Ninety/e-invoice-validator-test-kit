import { lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { ReadOptions } from './core/read.ts';
import { readAnswer } from './core/read.ts';
import { clean } from './core/report.ts';
import type { Answer, Report } from './core/types.ts';
import { MAX_OUTPUT, TOO_MUCH } from './run/command.ts';

const MAX_FILE = 20_000_000;
const ENDING = /\.[^.]*$/;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string';

/** The answers in `{ "<id>": ["BR-01"] | null }`. Every id has to be one of the official ones. */
export function answersFrom(value: unknown, ids: ReadonlySet<string>): Map<string, Answer> {
  if (!isObject(value)) throw new TypeError('must hold an object');
  return new Map(
    Object.entries(value).map(([id, rules]): [string, Answer] => {
      if (!ids.has(id)) throw new TypeError(`No official case is named "${clean(id)}"`);
      if (rules === null) return [id, { failed: 'no answer' }];
      if (!(Array.isArray(rules) && rules.every(isText))) {
        throw new TypeError(`${id}: a list of rule names or null`);
      }
      return [id, { rules }];
    }),
  );
}

function readJson(path: string): { value: unknown } | undefined {
  const stats = statSync(path);
  if (!stats.isFile()) throw new TypeError(`${path} is not a regular file`);
  if (stats.size > MAX_FILE) throw new TypeError(`${path} is larger than 20 MB`);
  try {
    return { value: JSON.parse(readFileSync(path, 'utf8')) };
  } catch {
    return undefined;
  }
}

/** One output in a folder. No link is followed and nothing large is read. */
function outputAnswer(path: string, options: ReadOptions): Answer {
  const stats = lstatSync(path);
  if (!stats.isFile()) return { failed: 'not a regular file' };
  if (stats.size > MAX_OUTPUT) return { failed: TOO_MUCH };
  return readAnswer(readFileSync(path, 'utf8'), '', options);
}

/** The outputs `<id>.<any ending>` in a folder. Other files are left alone. */
function folderAnswers(folder: string, ids: ReadonlySet<string>, options: ReadOptions) {
  const answers = new Map<string, Answer>();
  for (const name of readdirSync(folder).sort()) {
    const id = name.replace(ENDING, '');
    if (id === name || !ids.has(id)) continue;
    if (answers.has(id)) throw new TypeError(`Two outputs for ${id}`);
    answers.set(id, outputAnswer(join(folder, name), options));
  }
  return answers;
}

/** The answers in a file or a folder. */
export function readAnswers(
  path: string,
  ids: ReadonlySet<string>,
  options: ReadOptions,
): Map<string, Answer> {
  if (statSync(path).isDirectory()) return folderAnswers(path, ids, options);
  const parsed = readJson(path);
  if (!parsed) throw new TypeError(`${path} is not JSON`);
  if (!isObject(parsed.value)) throw new TypeError(`${path} must hold an object`);
  return answersFrom(parsed.value, ids);
}

function isReport(value: unknown): value is Report {
  if (!(isObject(value) && isObject(value['whole']) && Array.isArray(value['rules']))) return false;
  const { falseAlarms, unanswered } = value['whole'];
  return (
    value['rules'].every((one) => isObject(one) && isText(one['rule']) && isText(one['state'])) &&
    Array.isArray(falseAlarms) &&
    falseAlarms.every((one) => isObject(one) && isText(one['id'])) &&
    Array.isArray(unanswered) &&
    unanswered.every(isText)
  );
}

/** An earlier report, as `--json` printed it. */
export function readReport(path: string): Report {
  const value = readJson(path)?.value;
  if (!isReport(value)) throw new TypeError(`${path} is not a report of this command`);
  return value;
}
