import { describe, expect, test } from 'vitest';
import {
  type Answer,
  CannotRunError,
  documentText,
  loadCases,
  passes,
  testValidator,
} from '../src/index.ts';

const set = loadCases();
const rules = ['BR-01'];
const count = set.cases.filter(({ expect: all }) =>
  all.some(({ rule }) => rule === 'BR-01'),
).length;

describe('testValidator', () => {
  test('gives a sync validator each document as every validator gets it', async () => {
    const seen = new Map<string, string>();
    const report = await testValidator(
      (xml, id) => {
        seen.set(id, xml);
        return [];
      },
      { rules },
    );
    expect(seen.size).toBe(count);
    const first = set.cases.find(({ id }) => id === 'ubl-invoice_BR-01_1');
    expect(seen.get('ubl-invoice_BR-01_1')).toBe(documentText(first?.xml ?? ''));
    expect(report.states['never-reported']).toBe(1);
  });

  test('takes an async validator and an answer object', async () => {
    const refused = async (): Promise<Answer> => ({ failed: 'refused' });
    const report = await testValidator(refused, { rules, keepGoing: true });
    expect(report.answers.unanswered).toBe(count);
    expect(passes(report)).toBe(false);
  });

  test('takes a throwing validator, or a wrong return, as no answer', async () => {
    const throwing = () => {
      throw new Error('boom');
    };
    const thrown = await testValidator(throwing, { rules, keepGoing: true });
    expect(thrown.failures[0]?.reason).toBe('boom');
    const wrong = await testValidator(() => undefined as never, { rules, keepGoing: true });
    expect(wrong.failures[0]?.reason).toBe(
      'the validator returned neither rule names nor an answer',
    );
  });

  test.each([
    [[{ id: 'BR-01' }]],
    [{ rules: 'BR-01' }],
    [{ rules: [1] }],
    [{ rules: undefined }],
    [{ failed: undefined }],
    [null],
    ['BR-01'],
  ])('%j is no answer', async (given) => {
    const report = await testValidator(() => given as never, { rules, keepGoing: true });
    expect(report.answers.unanswered).toBe(count);
    expect(report.failures[0]?.reason).toBe(
      'the validator returned neither rule names nor an answer',
    );
  });

  test.each([
    [{ parallel: 0 }, 'parallel'],
    [{ parallel: Number.NaN }, 'parallel'],
    [{ parallel: 1.5 }, 'parallel'],
    [{ parallel: Number.POSITIVE_INFINITY }, 'parallel'],
    [{ timeoutMs: 0 }, 'timeoutMs'],
    [{ timeoutMs: Number.NaN }, 'timeoutMs'],
    [{ timeoutMs: Number.POSITIVE_INFINITY }, 'timeoutMs'],
  ])('refuses %j', async (options, name) => {
    const never = testValidator(() => [], { rules, ...options });
    await expect(never).rejects.toThrow(RangeError);
    await expect(never).rejects.toThrow(name);
  });

  test('stops when nothing answers', async () => {
    await expect(testValidator(() => ({ failed: 'x' }))).rejects.toThrow(CannotRunError);
  });

  test('follows the options', async () => {
    let [now, most, asked] = [0, 0, 0];
    const slow = async () => {
      now += 1;
      most = Math.max(most, now);
      await new Promise((done) => setTimeout(done, 1));
      now -= 1;
      return [];
    };
    const report = await testValidator(slow, {
      syntax: 'cii',
      whole: false,
      parallel: 2,
      onAnswer: () => {
        asked += 1;
      },
    });
    expect([most, asked, report.rules.length]).toEqual([2, 9, 2]);
    const hanging = () => new Promise<string[]>(() => {});
    const late = await testValidator(hanging, { rules, timeoutMs: 10, keepGoing: true });
    expect(late.failures[0]?.reason).toBe('no answer within 0.01 seconds');
  });
});
