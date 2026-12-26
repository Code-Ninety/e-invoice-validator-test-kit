import type { Answer } from '../core/types.ts';

export type Ask = (text: string, id: string, signal: AbortSignal) => Promise<Answer>;

/** Ends the whole run: there is no point in asking further. */
export class CannotRunError extends Error {}

export interface Document {
  id: string;
  text: string;
}

export interface AskOptions {
  parallel: number;
  timeoutMs: number;
  keepGoing?: boolean;
  onAnswer?: (answer: Answer, id: string) => void;
}

const FIRST = 5;

/** One document, with a time limit that holds even if `ask` does not watch the signal. */
async function askOne(
  ask: Ask,
  { id, text }: Document,
  stop: AbortSignal,
  timeoutMs: number,
): Promise<Answer> {
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), timeoutMs);
  const signal = AbortSignal.any([stop, limit.signal]);
  const late = new Promise<Answer>((done) => {
    const failed = () => done({ failed: `no answer within ${timeoutMs / 1000} seconds` });
    signal.addEventListener('abort', failed, { once: true });
  });
  try {
    return await Promise.race([late, ask(text, id, signal)]);
  } catch (error) {
    if (error instanceof CannotRunError) throw error;
    return { failed: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(timer);
  }
}

/** Throws when the first documents asked all got no answer. */
function checkFirst(documents: Document[], answers: Map<string, Answer>): void {
  if (documents.length < FIRST) return;
  let reason = '';
  for (const { id } of documents.slice(0, FIRST)) {
    const answer = answers.get(id);
    if (!(answer && 'failed' in answer)) return;
    reason = answer.failed;
  }
  throw new CannotRunError(
    `The first ${FIRST} documents got no answer. The last reason: ${reason}`,
  );
}

export async function askAll(
  documents: Document[],
  ask: Ask,
  { parallel, timeoutMs, keepGoing, onAnswer }: AskOptions,
): Promise<Map<string, Answer>> {
  const answers = new Map<string, Answer>();
  const stop = new AbortController();
  let next = 0;
  let checked = keepGoing === true;
  const work = async () => {
    for (let one = documents[next++]; one && !stop.signal.aborted; one = documents[next++]) {
      const answer = await askOne(ask, one, stop.signal, timeoutMs);
      if (stop.signal.aborted) return;
      answers.set(one.id, answer);
      onAnswer?.(answer, one.id);
      if (!checked && documents.slice(0, FIRST).every(({ id }) => answers.has(id))) {
        checked = true;
        checkFirst(documents, answers);
      }
    }
  };
  const workers = Array.from({ length: parallel }, () =>
    work().catch((error: unknown) => {
      stop.abort(error);
    }),
  );
  await Promise.all(workers);
  if (stop.signal.aborted) throw stop.signal.reason;
  return answers;
}
