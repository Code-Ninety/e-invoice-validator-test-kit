import { answersFrom } from '../answers.ts';
import { loadCases } from '../cases.ts';
import { compareAnswers } from '../core/compare.ts';
import { documentText, selectCases } from '../core/select.ts';
import type { CaseSet } from '../core/types.ts';
import { type Tool, ToolInputError } from './server.ts';

let loaded: CaseSet | undefined;
const official = () => {
  loaded ??= loadCases();
  return loaded;
};

function only(args: Record<string, unknown>, name: string): unknown {
  const other = Object.keys(args).find((key) => key !== name);
  if (other !== undefined) throw new ToolInputError(`Unknown argument: ${other}`);
  return args[name];
}

const text = { type: 'string' };
const number = { type: 'integer' };
const list = (items: object) => ({ type: 'array', items });
const object = (properties: Record<string, object>) => ({
  type: 'object' as const,
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

const READS = { readOnlyHint: true, idempotentHint: true, openWorldHint: false };

const officialCases: Tool = {
  name: 'official_cases',
  title: 'Official EN 16931 test cases of a rule',
  description:
    'The official CEN/TC 434 test documents for one EN 16931 business rule, such as BR-CO-15, ' +
    'each with whether it breaks the rule. Use it to see what a rule asks for, or to get ' +
    'documents to give to an e-invoice validator.',
  inputSchema: {
    type: 'object',
    properties: { rule: { type: 'string', description: 'The rule, such as BR-29' } },
    required: ['rule'],
    additionalProperties: false,
  },
  outputSchema: object({
    release: text,
    licence: text,
    cases: list(
      object({
        id: text,
        description: text,
        expect: list(object({ rule: text, broken: { type: 'boolean' } })),
        xml: text,
      }),
    ),
  }),
  annotations: READS,
  call(args) {
    const rule = only(args, 'rule');
    if (typeof rule !== 'string') throw new ToolInputError('"rule" must be a string');
    let set: CaseSet;
    try {
      set = selectCases(official(), { rules: [rule] });
    } catch (error) {
      throw new ToolInputError((error as Error).message);
    }
    const cases = set.cases.map((one) => ({ ...one, xml: documentText(one.xml) }));
    return { release: set.release, licence: set.licence, cases };
  },
};

const ruleResult = object({
  rule: text,
  state: { enum: ['agrees', 'differs', 'never-reported', 'incomplete', 'untested'] },
  right: number,
  missed: list(text),
  falseAlarms: list(text),
  unanswered: list(text),
});

const compare: Tool = {
  name: 'compare_answers',
  title: 'Compare a validator with the official answers',
  description:
    'Give the rule names your e-invoice validator reported for official cases, and get rule by ' +
    'rule where that differs from the official EN 16931 answers. Only the cases you name are ' +
    'counted. Use null for a case the validator gave no answer to.',
  inputSchema: {
    type: 'object',
    properties: {
      answers: {
        type: 'object',
        description: 'Case id (from official_cases) to the list of rule names reported, or null',
        additionalProperties: { anyOf: [list(text), { type: 'null' }] },
      },
    },
    required: ['answers'],
    additionalProperties: false,
  },
  outputSchema: object({
    release: text,
    states: object({
      agrees: number,
      differs: number,
      'never-reported': number,
      incomplete: number,
      untested: number,
    }),
    answers: object({ right: number, missed: number, falseAlarms: number, unanswered: number }),
    rules: list(ruleResult),
    whole: object({
      clean: number,
      falseAlarms: list(object({ id: text, rules: list(text) })),
      unanswered: list(text),
    }),
    failures: list(object({ id: text, reason: text })),
  }),
  annotations: READS,
  call(args) {
    const given = only(args, 'answers');
    if (typeof given !== 'object' || given === null || Array.isArray(given)) {
      throw new ToolInputError('"answers" must be an object');
    }
    const set = official();
    const ids = new Set([...set.cases, ...set.whole].map(({ id }) => id));
    let answers: ReturnType<typeof answersFrom>;
    try {
      answers = answersFrom(given, ids);
    } catch (error) {
      throw new ToolInputError((error as Error).message);
    }
    const asked = {
      ...set,
      cases: set.cases.filter(({ id }) => answers.has(id)),
      whole: set.whole.filter(({ id }) => answers.has(id)),
    };
    return { ...compareAnswers(asked, answers) };
  },
};

export const tools: readonly Tool[] = [officialCases, compare];
