import { clean } from './report.ts';
import type { Answer, CaseSet, Report, RuleResult, State } from './types.ts';

const MISSING: Answer = { failed: 'not in the answers' };

interface Tally extends Omit<RuleResult, 'state'> {
  hasBroken: boolean;
  brokenReported: number;
}

function stateOf(tally: Tally): State {
  const { falseAlarms, missed, unanswered, hasBroken, brokenReported } = tally;
  if (falseAlarms.length > 0 || (missed.length > 0 && brokenReported > 0)) return 'differs';
  if (missed.length > 0) return 'never-reported';
  if (unanswered.length > 0) return 'incomplete';
  return hasBroken ? 'agrees' : 'untested';
}

function count(tally: Tally, id: string, broken: boolean, answer: Answer): void {
  if (broken) tally.hasBroken = true;
  if ('failed' in answer) {
    tally.unanswered.push(id);
    return;
  }
  const reported = answer.rules.includes(tally.rule);
  if (reported !== broken) {
    (broken ? tally.missed : tally.falseAlarms).push(id);
    return;
  }
  tally.right += 1;
  if (broken) tally.brokenReported += 1;
}

function tallyRules(set: CaseSet, answers: ReadonlyMap<string, Answer>): Tally[] {
  const tallies = new Map<string, Tally>();
  const tallyOf = (rule: string) => {
    const known = tallies.get(rule);
    if (known) return known;
    const fresh: Tally = {
      rule,
      right: 0,
      missed: [],
      falseAlarms: [],
      unanswered: [],
      hasBroken: false,
      brokenReported: 0,
    };
    tallies.set(rule, fresh);
    return fresh;
  };
  for (const { id, expect } of set.cases) {
    const answer = answers.get(id) ?? MISSING;
    for (const { rule, broken } of expect) count(tallyOf(rule), id, broken, answer);
  }
  return set.rules.flatMap((rule) => tallies.get(rule) ?? []);
}

/** In a whole invoice every rule the set knows is a false alarm. */
function compareWhole(set: CaseSet, answers: ReadonlyMap<string, Answer>): Report['whole'] {
  const whole: Report['whole'] = { clean: 0, falseAlarms: [], unanswered: [] };
  for (const { id } of set.whole) {
    const answer = answers.get(id) ?? MISSING;
    if ('failed' in answer) {
      whole.unanswered.push(id);
      continue;
    }
    const reported = new Set(answer.rules);
    const rules = set.rules.filter((rule) => reported.has(rule));
    if (rules.length > 0) whole.falseAlarms.push({ id, rules });
    else whole.clean += 1;
  }
  return whole;
}

export function compareAnswers(set: CaseSet, answers: ReadonlyMap<string, Answer>): Report {
  const states: Report['states'] = {
    agrees: 0,
    differs: 0,
    'never-reported': 0,
    incomplete: 0,
    untested: 0,
  };
  const totals = { right: 0, missed: 0, falseAlarms: 0, unanswered: 0 };
  const rules = tallyRules(set, answers).map((tally): RuleResult => {
    const { rule, right, missed, falseAlarms, unanswered } = tally;
    const state = stateOf(tally);
    const result = { rule, state, right, missed, falseAlarms, unanswered };
    states[result.state] += 1;
    totals.right += result.right;
    totals.missed += result.missed.length;
    totals.falseAlarms += result.falseAlarms.length;
    totals.unanswered += result.unanswered.length;
    return result;
  });
  const failures = [...set.cases, ...set.whole].flatMap(({ id }) => {
    const answer = answers.get(id) ?? MISSING;
    return 'failed' in answer ? [{ id, reason: clean(answer.failed) }] : [];
  });
  const whole = compareWhole(set, answers);
  return { release: set.release, states, answers: totals, rules, whole, failures };
}

const good = ({ state }: RuleResult) => state === 'agrees' || state === 'untested';

/** Nothing differs and everything asked was answered. */
export function passes({ rules, whole }: Report): boolean {
  return rules.every(good) && whole.falseAlarms.length === 0 && whole.unanswered.length === 0;
}

const badWhole = ({ whole }: Report) => [
  ...whole.falseAlarms.map(({ id }) => id),
  ...whole.unanswered,
];

/** What was good in the earlier report and is not any more. */
export function worse(now: Report, before: Report): string[] {
  const goodBefore = new Set(before.rules.filter(good).map(({ rule }) => rule));
  const badBefore = new Set(badWhole(before));
  return [
    ...now.rules.filter((one) => !good(one) && goodBefore.has(one.rule)).map(({ rule }) => rule),
    ...badWhole(now).filter((id) => !badBefore.has(id)),
  ];
}
