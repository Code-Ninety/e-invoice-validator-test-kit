import { readFileSync } from 'node:fs';
import * as fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { loadCases } from '../src/cases.ts';
import { compareAnswers, passes, worse } from '../src/core/compare.ts';
import { renderReport } from '../src/core/report.ts';
import { selectCases } from '../src/core/select.ts';
import type { Answer, CaseSet } from '../src/core/types.ts';

// Control characters, and those that turn the direction of the text around.
const HIDDEN = /[\p{Cc}\p{Bidi_Control}]/u;
const official = loadCases();
const small: CaseSet = {
  ...official,
  rules: ['R-1', 'R-2', 'R-3'],
  cases: [
    one('a', 'R-1', false),
    one('b', 'R-1', true),
    one('c', 'R-1', true),
    { ...one('d', 'R-2', true), expect: [is('R-2', true), is('R-1', false)] },
    one('e', 'R-3', false),
  ],
  whole: [
    { id: 'w1', xml: '<w1/>' },
    { id: 'w2', xml: '<w2/>' },
  ],
};
const right = { a: [], b: ['R-1'], c: ['R-1'], d: ['R-2'], e: [], w1: [], w2: [] };

function is(rule: string, broken: boolean) {
  return { rule, broken };
}
function one(id: string, rule: string, broken: boolean) {
  return { id, description: `about ${id}`, expect: [is(rule, broken)], xml: `<${id}/>` };
}
function answers(rows: Record<string, readonly string[] | string>): Map<string, Answer> {
  return new Map(
    Object.entries(rows).map(([id, row]) => [
      id,
      typeof row === 'string' ? { failed: row } : { rules: [...row] },
    ]),
  );
}
const compare = (rows: Record<string, readonly string[] | string>) =>
  compareAnswers(small, answers(rows));
const states = (rows: Record<string, readonly string[] | string>) =>
  compare(rows).rules.map(({ state }) => state);
const everyId = [...official.cases, ...official.whole].map(({ id }) => id);

describe('compareAnswers', () => {
  test('gives the whole report', () => {
    const report = compare({
      a: ['R-1', 'R-2'],
      b: ['R-1', 'R-1', 'unknown'],
      c: [],
      d: 'crashed',
      w1: ['R-3', 'unknown'],
    });
    expect(report).toEqual({
      release: '1.3.17',
      states: { agrees: 0, differs: 1, 'never-reported': 0, incomplete: 2, untested: 0 },
      answers: { right: 1, missed: 1, falseAlarms: 1, unanswered: 3 },
      rules: [
        {
          rule: 'R-1',
          state: 'differs',
          right: 1,
          missed: ['c'],
          falseAlarms: ['a'],
          unanswered: ['d'],
        },
        {
          rule: 'R-2',
          state: 'incomplete',
          right: 0,
          missed: [],
          falseAlarms: [],
          unanswered: ['d'],
        },
        {
          rule: 'R-3',
          state: 'incomplete',
          right: 0,
          missed: [],
          falseAlarms: [],
          unanswered: ['e'],
        },
      ],
      whole: { clean: 0, falseAlarms: [{ id: 'w1', rules: ['R-3'] }], unanswered: ['w2'] },
      failures: [
        { id: 'd', reason: 'crashed' },
        { id: 'e', reason: 'not in the answers' },
        { id: 'w2', reason: 'not in the answers' },
      ],
    });
  });

  test.each([
    ['all right', {}, ['agrees', 'agrees', 'untested']],
    ['one of two missed', { b: [] }, ['differs', 'agrees', 'untested']],
    ['all missed', { b: [], c: [] }, ['never-reported', 'agrees', 'untested']],
    ['a false alarm only', { a: ['R-1'] }, ['differs', 'agrees', 'untested']],
    ['a false alarm, all missed', { a: ['R-1'], b: [], c: [] }, ['differs', 'agrees', 'untested']],
    ['a false alarm without a broken case', { e: ['R-3'] }, ['agrees', 'agrees', 'differs']],
    ['one without an answer', { b: 'x' }, ['incomplete', 'agrees', 'untested']],
    ['one missed, one without', { b: 'x', c: [] }, ['never-reported', 'agrees', 'untested']],
    ['no answer to the only case', { e: 'x' }, ['agrees', 'agrees', 'incomplete']],
    ['a case with two answers', { d: ['R-1'] }, ['differs', 'never-reported', 'untested']],
  ])('%s', (_, change, expected) => {
    expect(states({ ...right, ...change })).toEqual(expected);
  });

  test('ignores answers to cases that were left out', () => {
    expect(compare({ ...right, z: ['R-1'] })).toEqual(compare(right));
  });
});

describe('passes and worse', () => {
  const report = (change = {}) => compare({ ...right, ...change });

  test.each([
    [{}, true],
    [{ b: [] }, false],
    [{ e: 'x' }, false],
    [{ w1: ['R-2'] }, false],
    [{ w1: 'x' }, false],
  ])('passes: %j', (change, expected) => {
    expect(passes(report(change))).toBe(expected);
  });

  test('worse names what was good and is not any more, nothing else', () => {
    const before = report({ b: [], w1: ['R-2'] });
    expect(worse(report({ b: [], w1: ['R-2'] }), before)).toEqual([]);
    expect(worse(report({ b: [], c: [] }), before)).toEqual([]);
    expect(worse(report({ d: [], e: ['R-3'], w1: 'x', w2: ['R-1'] }), before)).toEqual([
      'R-2',
      'R-3',
      'w2',
    ]);
    expect(worse(report({ d: 'x', w2: 'x' }), before)).toEqual(['R-2', 'w2']);
  });

  test('a rule or an invoice the earlier report does not have is not worse', () => {
    const before = compareAnswers({ ...small, rules: ['R-1'], cases: [], whole: [] }, new Map());
    expect(worse(report({ d: [] }), before)).toEqual([]);
  });
});

describe('the official cases', () => {
  const recorded: Record<string, string[]> = JSON.parse(
    readFileSync('test/key/official-rules-answers.json', 'utf8'),
  );
  const clean = Object.fromEntries(official.whole.map(({ id }) => [id, []]));

  test("CEN's own rules agree everywhere", () => {
    const report = compareAnswers(official, answers({ ...recorded, ...clean }));
    expect(report.answers).toEqual({ right: 1142, missed: 0, falseAlarms: 0, unanswered: 0 });
    expect(report.states).toEqual({
      agrees: 199,
      differs: 0,
      'never-reported': 0,
      incomplete: 0,
      untested: 2,
    });
    expect(report.whole).toEqual({ clean: 62, falseAlarms: [], unanswered: [] });
    expect(passes(report)).toBe(true);
  });

  test('a validator that says nothing agrees on no rule', () => {
    const report = compareAnswers(official, new Map(everyId.map((id) => [id, { rules: [] }])));
    expect(report.states).toMatchObject({ agrees: 0, 'never-reported': 199, untested: 2 });
    expect(report.answers).toMatchObject({ missed: 574, right: 568 });
  });

  test('a validator that reports everything agrees on no rule', () => {
    const all = { rules: [...official.rules] };
    const report = compareAnswers(official, new Map(everyId.map((id) => [id, all])));
    expect(report.states).toMatchObject({ agrees: 0, differs: 201 });
    expect(report.whole.falseAlarms).toHaveLength(62);
  });

  test('any answers: every official answer is counted once', () => {
    const answer = fc.oneof(
      fc.subarray(official.rules).map((rules): Answer => ({ rules })),
      fc.constant<Answer>({ failed: 'x' }),
    );
    fc.assert(
      fc.property(fc.array(answer, { minLength: 1, maxLength: 7 }), (some) => {
        const given = new Map(everyId.map((id, i) => [id, some[i % some.length] as Answer]));
        const report = compareAnswers(official, given);
        const { right: good, missed, falseAlarms, unanswered } = report.answers;
        expect(good + missed + falseAlarms + unanswered).toBe(1142);
        expect(Object.values(report.states).reduce((a, b) => a + b)).toBe(201);
        const { whole } = report;
        expect(whole.clean + whole.falseAlarms.length + whole.unanswered.length).toBe(62);
        expect(worse(report, report)).toEqual([]);
      }),
      { numRuns: 50 },
    );
  });
});

describe('renderReport', () => {
  const text = (change = {}, options = {}) =>
    renderReport(compare({ ...right, ...change }), small, options);

  test('begins with the result', () => {
    expect(text()).toBe(
      [
        'Official EN 16931 cases, release 1.3.17: 3 rules, 5 cases, 2 whole invoices',
        '',
        'agrees            2',
        'differs           0',
        'never reported    0',
        'incomplete        0',
        'untested          1  (no official case shows them broken)',
        '',
        'answers: 6 right, 0 missed, 0 false alarms, 0 without an answer',
        'whole invoices: 2 of 2 clean',
        '',
      ].join('\n'),
    );
  });

  test('names every case that is wrong, with its description', () => {
    const lines = text({ a: ['R-1'], c: [], w1: ['R-2'], e: 'crashed' }).split('\n');
    expect(lines).toContain('R-1  differs: 2 right, 1 missed, 1 false alarm');
    expect(lines).toContain('  missed       c  about c');
    expect(lines).toContain('  false alarm  a  about a');
    expect(lines).toContain('R-3  incomplete: 0 right, 1 without an answer');
    expect(lines).toContain('  no answer    e  crashed');
    expect(lines).toContain('w1  whole invoice, false alarm: R-2');
  });

  test('shows three cases of a rule unless all are asked for', () => {
    const cases = ['f', 'g', 'h', 'i', 'j'].map((id) => one(id, 'R-1', true));
    const set = { ...small, rules: ['R-1'], cases, whole: [] };
    const report = compareAnswers(set, answers({ f: ['R-1'], g: [], h: [], i: [], j: [] }));
    expect(renderReport(report, set, {})).toContain('  and 1 more, shown with --all\n');
    expect(renderReport(report, set, {})).not.toContain('about j');
    expect(renderReport(report, set, { all: true })).toContain('  missed       j  about j\n');
  });

  test('lists rules that were never reported in one paragraph', () => {
    const lines = text({ b: [], c: [], d: [] }).split('\n');
    expect(lines).toContain('Never reported: R-1, R-2');
  });

  test('lets no control characters of a validator through, and cuts long reasons', () => {
    const esc = String.fromCharCode(27);
    const shown = text({ e: `${esc}[2J${esc}]0;x\u0007\r\n\u009b\u202e${'y'.repeat(500)}` });
    expect([...shown].filter((sign) => sign !== '\n' && HIDDEN.test(sign))).toEqual([]);
    expect(shown).toContain('y'.repeat(100));
    expect(shown).not.toContain('y'.repeat(201));
  });

  test('a choice of cases is said', () => {
    const cii = selectCases(official, { syntax: 'cii', whole: false });
    const report = compareAnswers(cii, new Map());
    expect(renderReport(report, cii, {})).toContain('2 rules, 9 cases, 0 whole invoices');
  });
});
