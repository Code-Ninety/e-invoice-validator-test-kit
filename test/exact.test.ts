import { describe, expect, test } from 'vitest';
import { compareAnswers } from '../src/core/compare.ts';
import { readAnswer } from '../src/core/read.ts';
import { clean, renderReport } from '../src/core/report.ts';
import { documentText } from '../src/core/select.ts';
import type { Answer, CaseSet } from '../src/core/types.ts';

const one = (id: string, rule: string, broken: boolean) => ({
  id,
  description: `about ${id}`,
  expect: [{ rule, broken }],
  xml: `<${id}/>`,
});
const set: CaseSet = {
  release: '1',
  source: '',
  commit: '',
  licence: '',
  rules: ['R-1', 'R-2', 'R-3'],
  cases: [one('a', 'R-1', false), one('b', 'R-2', true), one('c', 'R-3', true)],
  whole: [
    { id: 'w1', xml: '' },
    { id: 'w2', xml: '' },
  ],
};
const answers = new Map<string, Answer>([
  ['a', { rules: ['R-1'] }],
  ['b', { rules: [] }],
  ['c', { failed: 'slow' }],
  ['w1', { rules: ['R-1', 'R-2'] }],
  ['w2', { failed: 'gone' }],
]);

describe('the text of a report', () => {
  test('is exactly this', () => {
    expect(renderReport(compareAnswers(set, answers), set, {}).split('\n')).toEqual([
      'Official EN 16931 cases, release 1: 3 rules, 3 cases, 2 whole invoices',
      '',
      'agrees            0',
      'differs           1',
      'never reported    1',
      'incomplete        1',
      'untested          0  (no official case shows them broken)',
      '',
      'answers: 0 right, 1 missed, 1 false alarms, 1 without an answer',
      'whole invoices: 0 of 2 clean',
      '',
      'R-1  differs: 0 right, 1 false alarm',
      '  false alarm  a  about a',
      '',
      'R-3  incomplete: 0 right, 1 without an answer',
      '  no answer    c  slow',
      '',
      'Never reported: R-2',
      '',
      'w1  whole invoice, false alarm: R-1, R-2',
      'w2  whole invoice, no answer: gone',
      '',
    ]);
  });

  test('says nothing about whole invoices when none were asked', () => {
    const none = { ...set, whole: [] };
    expect(renderReport(compareAnswers(none, answers), none, {})).not.toContain('whole invoices:');
  });

  test('counts no more cases when three are all there are', () => {
    const cases = ['d', 'e', 'f'].map((id) => one(id, 'R-1', false));
    const three = { ...set, cases, whole: [] };
    const report = compareAnswers(three, new Map());
    expect(renderReport(report, three, {})).not.toContain('more, shown');
  });

  test('leaves a note empty for a case the set does not have', () => {
    const report = compareAnswers(set, answers);
    const other = { ...set, cases: [] };
    const lines = renderReport({ ...report, failures: [] }, other, {}).split('\n');
    expect(lines).toContain('  false alarm  a  ');
    expect(lines).toContain('  no answer    c  ');
  });
});

test('a hidden sign from outside becomes a space', () => {
  expect(clean('a\u001b\u0007b\u202ec')).toBe('a b c');
});

describe('a place in JSON', () => {
  const at = (path: string, value: unknown) =>
    readAnswer(JSON.stringify(value), '', { known: ['BR-01'], path });

  test('has no members inside a string', () => {
    expect(at('a.length', { a: 'x' })).toEqual({ failed: 'the answer has no "a.length"' });
  });

  test('may be missing in every item of a list', () => {
    expect(at('errors[].id', { errors: [{}] })).toEqual({ rules: [] });
  });

  test('skips an item that is no list where a list is expected', () => {
    const value = { a: [{ b: 'BR-01' }, { b: [] }] };
    expect(at('a[].b[]', value)).toEqual({ rules: [] });
  });

  test('reads strings there, not keys', () => {
    expect(at('a', { a: { 'BR-01': 1 } })).toEqual({ rules: [] });
  });
});

test('a declaration further down is not one', () => {
  const xml = '<!-- <?xml version="1.0"?> -->\n<a/>';
  expect(documentText(xml)).toBe(`<?xml version="1.0" encoding="UTF-8"?>\n${xml}`);
});

test('whole invoices list their false alarms in the order of the rules', () => {
  const given = new Map<string, Answer>([['w1', { rules: ['R-3', 'R-1', 'R-3'] }]]);
  expect(compareAnswers(set, given).whole.falseAlarms).toEqual([
    { id: 'w1', rules: ['R-1', 'R-3'] },
  ]);
});

test('a reason in the report is safe to print and short', () => {
  const given = new Map<string, Answer>([['a', { failed: `\u009b2J${'y'.repeat(500)}` }]]);
  const [first] = compareAnswers(set, given).failures;
  expect(first?.reason).toBe(` 2J${'y'.repeat(197)}`);
});

describe('when no rule was reported anywhere', () => {
  const hint = 'a usage message counts as an answer without rules';
  const quiet: Answer = { rules: [] };
  const text = (one: Answer) =>
    renderReport(
      compareAnswers(set, new Map(['a', 'b', 'c'].map((id) => [id, id === 'b' ? one : quiet]))),
      set,
    );

  test('the report says where to look', () => {
    expect(text(quiet)).toContain(`${hint}.\n`);
  });

  test('but not when one was', () => {
    expect(text({ rules: ['R-2'] })).not.toContain(hint);
    const one = new Map([...answers, ['b', { rules: ['R-2'] }], ['c', quiet]]);
    expect(renderReport(compareAnswers(set, one), set)).not.toContain(hint);
    expect(renderReport(compareAnswers(set, answers), set)).not.toContain(hint);
    expect(renderReport(compareAnswers(set, new Map()), set)).not.toContain(hint);
  });
});
