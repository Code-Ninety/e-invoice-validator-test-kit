import { isNames, isObject } from './answers.ts';
import { loadCases } from './cases.ts';
import { compareAnswers } from './core/compare.ts';
import { documentText, selectCases } from './core/select.ts';
import type { Answer, Report, Selection } from './core/types.ts';
import { type Ask, askAll } from './run/ask.ts';

export { loadCases } from './cases.ts';
export { compareAnswers, passes, worse } from './core/compare.ts';
export { type ReadOptions, readAnswer } from './core/read.ts';
export { type RenderOptions, renderReport } from './core/report.ts';
export { documentText, selectCases } from './core/select.ts';
export type * from './core/types.ts';
export { CannotRunError } from './run/ask.ts';

/** The validator under test: the names of the rules it reports, or a whole answer. */
export type Validate = (
  xml: string,
  id: string,
  signal: AbortSignal,
) => string[] | Answer | Promise<string[] | Answer>;

export interface TestOptions extends Selection {
  parallel?: number;
  timeoutMs?: number;
  keepGoing?: boolean;
  onAnswer?: (answer: Answer, id: string) => void;
}

/** Checked, because a validator may be written without types. */
function answerOf(given: unknown): Answer {
  if (isNames(given)) return { rules: given };
  if (isObject(given)) {
    const { rules, failed } = given;
    if (typeof failed === 'string') return { failed };
    if (isNames(rules)) return { rules };
  }
  return { failed: 'the validator returned neither rule names nor an answer' };
}

/** Gives the official cases to a validator and compares what it reports. */
export async function testValidator(
  validate: Validate,
  { parallel = 4, timeoutMs = 30_000, keepGoing = false, onAnswer, ...selection }: TestOptions = {},
): Promise<Report> {
  const set = selectCases(loadCases(), selection);
  const documents = [...set.cases, ...set.whole].map(({ id, xml }) => ({
    id,
    text: documentText(xml),
  }));
  const ask: Ask = async (xml, id, signal) => answerOf(await validate(xml, id, signal));
  const options = { parallel, timeoutMs, keepGoing, ...(onAnswer && { onAnswer }) };
  return compareAnswers(set, await askAll(documents, ask, options));
}
