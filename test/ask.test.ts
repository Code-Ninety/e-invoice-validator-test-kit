import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, test } from 'vitest';
import type { Answer } from '../src/core/types.ts';
import { type Ask, askAll, CannotRunError } from '../src/run/ask.ts';

const documents = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ id: `d${i}`, text: `<d${i}/>` }));
const options = { parallel: 3, timeoutMs: 1000 };

describe('askAll', () => {
  test('asks each document once, never more at a time than allowed', async () => {
    let [now, most] = [0, 0];
    const asked: string[] = [];
    const ask: Ask = async (text, id) => {
      now += 1;
      most = Math.max(most, now);
      asked.push(`${id} ${text}`);
      await sleep(Math.random() * 5);
      now -= 1;
      return { rules: [id] };
    };
    const seen: Answer[] = [];
    const answers = await askAll(documents(40), ask, {
      ...options,
      onAnswer: (answer) => seen.push(answer),
    });
    expect(most).toBe(3);
    expect(asked).toEqual(documents(40).map(({ id, text }) => `${id} ${text}`));
    expect([...answers.keys()].sort()).toEqual(
      documents(40)
        .map(({ id }) => id)
        .sort(),
    );
    expect(answers.get('d7')).toEqual({ rules: ['d7'] });
    expect(seen).toHaveLength(40);
  });

  test('takes an error as no answer and goes on', async () => {
    const ask: Ask = async (_, id) => {
      if (id === 'd1') throw new Error('boom');
      return { rules: [] };
    };
    const answers = await askAll(documents(8), ask, options);
    expect(answers.get('d1')).toEqual({ failed: 'boom' });
    expect(answers.size).toBe(8);
  });

  test('stops waiting after the time limit, even if nobody listens to the signal', async () => {
    const ask: Ask = (_, id) =>
      id === 'd0' ? new Promise(() => {}) : Promise.resolve({ rules: [] });
    const start = performance.now();
    const answers = await askAll(documents(8), ask, { ...options, timeoutMs: 100 });
    expect(answers.get('d0')).toEqual({ failed: 'no answer within 0.1 seconds' });
    expect(performance.now() - start).toBeLessThan(10_000);
  });

  test('stops when the first five all fail, and says why', async () => {
    let asked = 0;
    const ask: Ask = async () => {
      asked += 1;
      return { failed: 'schema error' };
    };
    await expect(askAll(documents(100), ask, { ...options, parallel: 1 })).rejects.toThrow(
      new CannotRunError('The first 5 documents got no answer. The last reason: schema error'),
    );
    expect(asked).toBe(5);
  });

  test('goes on when asked to, when there are fewer, or when one of five answered', async () => {
    const ask: Ask = async (_, id) => (id === 'd3' ? { rules: [] } : { failed: 'x' });
    expect((await askAll(documents(20), ask, options)).size).toBe(20);
    const fail: Ask = async () => ({ failed: 'x' });
    expect((await askAll(documents(20), fail, { ...options, keepGoing: true })).size).toBe(20);
    expect((await askAll(documents(4), fail, options)).size).toBe(4);
  });

  test('asks nothing more after a stop', async () => {
    let asked = 0;
    const ask: Ask = async () => {
      asked += 1;
      throw new CannotRunError('no such command');
    };
    await expect(askAll(documents(100), ask, options)).rejects.toThrow('no such command');
    await sleep(20);
    expect(asked).toBeLessThanOrEqual(3);
  });
});
