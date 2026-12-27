import * as fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { readAnswer } from '../src/core/read.ts';

const known = new Set(['BR-01', 'BR-1', 'BR-CO-15', 'BR-S-08', 'UBL-SR-43']);
const rules = (stdout: string, stderr = '') => readAnswer(stdout, stderr, { known });
const at = (path: string, value: unknown) =>
  readAnswer(typeof value === 'string' ? value : JSON.stringify(value), '', { known, path });

describe('rule names in text', () => {
  test.each([
    ['[BR-CO-15]-Invoice total amount with VAT', ['BR-CO-15']],
    ['<svrl:failed-assert id="BR-01" flag="fatal">', ['BR-01']],
    ['BR-S-08, BR-01 and BR-01 again', ['BR-S-08', 'BR-01']],
    ['error:BR-01.', ['BR-01']],
    ['--BR-01--', ['BR-01']],
    ['BR-10 BR-011 BR-01-x BR-01_x xBR-01 PEPPOL-BR-01 br-01', []],
    ['', []],
  ])('%j', (text, expected) => {
    expect(rules(text)).toEqual({ rules: expected });
  });

  test('come from both streams, standard output first', () => {
    expect(rules('BR-01', 'BR-CO-15')).toEqual({ rules: ['BR-01', 'BR-CO-15'] });
  });
});

describe('rule names in JSON', () => {
  test('are read decoded: a line end before the name does not hide it', () => {
    expect(rules(JSON.stringify({ log: 'first\nBR-01\tand\u0042R-S-08 é\nBR-S-08' }))).toEqual({
      rules: ['BR-01', 'BR-S-08'],
    });
  });

  test('count as keys too', () => {
    expect(rules('{"BR-01": 1, "more": [{"id": "BR-CO-15"}]}')).toEqual({
      rules: ['BR-01', 'BR-CO-15'],
    });
  });

  test.each([
    ['errors[].id', { errors: [{ id: 'BR-01' }, { id: null }, {}, { id: '[BR-CO-15]' }] }, 2],
    ['[].rule', [{ rule: 'BR-01' }, { rule: 'BR-CO-15' }], 2],
    ['report.items[].rule.code', { report: { items: [{ rule: { code: 'BR-01' } }] } }, 1],
    ['errors', { errors: ['BR-01'], passed: ['BR-CO-15'] }, 1],
    ['errors[]', { errors: [], passed: ['BR-CO-15'] }, 0],
  ])('at %s', (path, value, count) => {
    const answer = at(path, value);
    expect(answer).toEqual({ rules: ['BR-01', 'BR-CO-15'].slice(0, count) });
  });

  test.each([
    ['errors[].id', { message: 'schema error in BR-01' }, 'the answer has no "errors"'],
    ['report.errors', { report: null }, 'the answer has no "report.errors"'],
    ['errors[].id', { errors: 'BR-01' }, 'the answer has no list at "errors"'],
    ['toString', {}, 'the answer has no "toString"'],
    ['errors', 'Internal error BR-01', 'the answer is not JSON, it begins: Internal error BR-01'],
    ['errors', ' ', 'the answer is empty, not JSON'],
  ])('at %s: fails when the place is missing', (path, value, reason) => {
    expect(at(path, value)).toEqual({ failed: reason });
  });
});

test('an answer that is not JSON is quoted, from standard error if there is no other', () => {
  const reason = (stdout: string, stderr: string) =>
    readAnswer(stdout, stderr, { known, path: 'errors' });
  expect(reason('', '\nError: no such module\n')).toEqual({
    failed: 'the answer is not JSON, it begins: Error: no such module',
  });
  expect(reason('x'.repeat(5000), 'y')).toEqual({
    failed: `the answer is not JSON, it begins: ${'x'.repeat(100)}`,
  });
});

describe('refusals', () => {
  test('do not count as an answer, on either stream', () => {
    const options = { known, refused: 'schema invalid' };
    const failed = 'the validator refused the document ("schema invalid")';
    expect(readAnswer('schema invalid, BR-01', '', options)).toEqual({ failed });
    expect(readAnswer('', 'x schema invalid', options)).toEqual({ failed });
    expect(readAnswer('BR-01', '', options)).toEqual({ rules: ['BR-01'] });
  });
});

describe('any input', () => {
  const word = fc.constantFrom('BR-01', 'BR-1', '-', '_', ' ', '"', '{', '[', '\\n', 'x', '0');
  const text = fc.oneof(
    fc.string({ unit: 'binary' }),
    fc.array(word).map((all) => all.join('')),
  );
  const path = fc.constantFrom(undefined, 'a', 'a[].b', '[]', '__proto__', 'constructor.name');

  test('gives known rules, each once, or a reason; never throws', () => {
    fc.assert(
      fc.property(text, text, path, (stdout, stderr, place) => {
        const options = place === undefined ? { known } : { known, path: place };
        const answer = readAnswer(stdout, stderr, options);
        if ('failed' in answer) return answer.failed.length > 0;
        const unique = new Set(answer.rules);
        return unique.size === answer.rules.length && answer.rules.every((r) => known.has(r));
      }),
      { numRuns: 1000 },
    );
  });

  test('gives the same rules as text and as a JSON string', () => {
    fc.assert(
      fc.property(text, (value) => {
        fc.pre(!isJson(value));
        expect(rules(JSON.stringify({ value }))).toEqual(rules(value));
      }),
      { numRuns: 500 },
    );
  });

  test('may be JSON 400,000 levels deep', () => {
    const deep = `${'['.repeat(400_000)}"BR-01"${']'.repeat(400_000)}`;
    expect(rules(deep)).toEqual({ rules: ['BR-01'] });
    expect(at('[]', deep)).toHaveProperty('rules');
  });

  test.each(['-', 'BR-', 'BR-01', 'a', '0-', '{"', '[-'])('grows evenly: %j', (part) => {
    const time = (length: number) => {
      const long = part.repeat(length / part.length);
      const start = performance.now();
      rules(long, long);
      return performance.now() - start;
    };
    time(100_000);
    expect(time(1_000_000)).toBeLessThan(15_000);
  });
});

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}
