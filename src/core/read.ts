import type { Answer } from './types.ts';

export interface ReadOptions {
  known: Iterable<string>;
  path?: string;
  refused?: string;
}

// A run of the signs a name is made of. Hyphens at its ends are cut off afterwards.
const RUN = /[\p{L}\p{N}_-]+/gu;
const QUOTED = 100;

function trimHyphens(run: string): string {
  let start = 0;
  let end = run.length;
  while (start < end && run[start] === '-') start += 1;
  while (end > start && run[end - 1] === '-') end -= 1;
  return run.slice(start, end);
}

function namesIn(texts: Iterable<string>, known: Set<string>): string[] {
  const found = new Set<string>();
  for (const text of texts) {
    for (const [run] of text.matchAll(RUN)) {
      const word = trimHyphens(run);
      if (known.has(word)) found.add(word);
    }
  }
  return [...found];
}

/** Every string below a value, in order. A list instead of recursion: any depth is fine. */
function* strings(value: unknown, withKeys: boolean): Generator<string> {
  const left: unknown[] = [value];
  while (left.length > 0) {
    const next = left.pop();
    if (typeof next === 'string') yield next;
    else if (typeof next === 'object' && next !== null) {
      const list = Array.isArray(next);
      for (const [key, inner] of Object.entries(next).reverse()) {
        left.push(inner);
        if (withKeys && !list) left.push(key);
      }
    }
  }
}

function json(text: string): { value: unknown } | undefined {
  try {
    return { value: JSON.parse(text) };
  } catch {
    return undefined;
  }
}

function step(value: unknown, key: string): { value: unknown } | undefined {
  if (key === '') return { value };
  if (typeof value !== 'object' || value === null || !Object.hasOwn(value, key)) return undefined;
  return { value: (value as Record<string, unknown>)[key] };
}

/** The values at a path such as `report.items[].rule`, or why there are none. */
function valuesAt(root: unknown, path: string): { values: unknown[] } | { failed: string } {
  let values = [root];
  let inList = false;
  const passed: string[] = [];
  for (const segment of path.split('.')) {
    const list = segment.endsWith('[]');
    const key = list ? segment.slice(0, -2) : segment;
    passed.push(key);
    const name = passed.join('.');
    values = values.flatMap((value) => {
      const next = step(value, key);
      return next ? [next.value] : [];
    });
    if (!inList && values.length === 0) return { failed: `the answer has no "${name}"` };
    if (!list) continue;
    if (!inList && !Array.isArray(values[0])) {
      return { failed: `the answer has no list at "${name}"` };
    }
    inList = true;
    values = values.flatMap((value) => (Array.isArray(value) ? value : []));
  }
  return { values };
}

function readAt(stdout: string, stderr: string, path: string, known: Set<string>): Answer {
  const parsed = json(stdout);
  if (!parsed) {
    const begins = (stdout.trim() || stderr.trim()).slice(0, QUOTED);
    const failed = begins
      ? `the answer is not JSON, it begins: ${begins}`
      : 'the answer is empty, not JSON';
    return { failed };
  }
  const at = valuesAt(parsed.value, path);
  if ('failed' in at) return at;
  return { rules: namesIn(strings(at.values, false), known) };
}

/** Which of the known rules a validator reports in what it printed. */
export function readAnswer(
  stdout: string,
  stderr: string,
  { known, path, refused }: ReadOptions,
): Answer {
  if (refused && (stdout.includes(refused) || stderr.includes(refused))) {
    return { failed: `the validator refused the document ("${refused}")` };
  }
  const names = new Set(known);
  if (path !== undefined) return readAt(stdout, stderr, path, names);
  const parsed = json(stdout);
  const out = parsed ? [...strings(parsed.value, true)] : [stdout];
  return { rules: namesIn([...out, stderr], names) };
}
