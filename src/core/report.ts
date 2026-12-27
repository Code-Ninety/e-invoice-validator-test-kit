import type { CaseSet, Report, RuleResult, State } from './types.ts';

const HIDDEN = /[\p{Cc}\p{Bidi_Control}]+/gu;
const LONGEST = 200;
const SHOWN = 3;
const STATES: [State, string, string][] = [
  ['agrees', 'agrees', ''],
  ['differs', 'differs', ''],
  ['never-reported', 'never reported', ''],
  ['incomplete', 'incomplete', ''],
  ['untested', 'untested', '  (no official case shows them broken)'],
];

const NOTHING_REPORTED =
  'Look at what the validator prints for one case: a usage message counts as an answer without rules.';

/** Text from outside, made safe to print. */
export function clean(text: string): string {
  return text.replace(HIDDEN, ' ').slice(0, LONGEST);
}

export interface RenderOptions {
  all?: boolean;
}

const count = (number: number, thing: string) => `${number} ${thing}${number === 1 ? '' : 's'}`;

function headline(report: Report, set: CaseSet): string[] {
  const { release, states, answers, rules, whole } = report;
  const { right, missed, falseAlarms, unanswered } = answers;
  const lines = [
    `Official EN 16931 cases, release ${release}: ${count(rules.length, 'rule')}, ${count(set.cases.length, 'case')}, ${count(set.whole.length, 'whole invoice')}`,
    '',
    ...STATES.map(([state, label, note]) => `${label.padEnd(18)}${states[state]}${note}`),
    '',
    `answers: ${right} right, ${missed} missed, ${count(falseAlarms, 'false alarm')}, ${unanswered} without an answer`,
  ];
  if (set.whole.length > 0) {
    lines.push(`whole invoices: ${whole.clean} of ${set.whole.length} clean`);
  }
  return lines;
}

function summary({ rule, state, right, missed, falseAlarms, unanswered }: RuleResult): string {
  const parts = [`${right} right`];
  if (missed.length) parts.push(`${missed.length} missed`);
  if (falseAlarms.length) parts.push(count(falseAlarms.length, 'false alarm'));
  if (unanswered.length) parts.push(`${unanswered.length} without an answer`);
  return `${rule}  ${state}: ${parts.join(', ')}`;
}

type Notes = (id: string) => string;

function detail(result: RuleResult, about: Notes, why: Notes, all: boolean): string[] {
  const rows: [string, string, string][] = [
    ...result.missed.map((id): [string, string, string] => ['missed', id, about(id)]),
    ...result.falseAlarms.map((id): [string, string, string] => ['false alarm', id, about(id)]),
    ...result.unanswered.map((id): [string, string, string] => ['no answer', id, why(id)]),
  ];
  const shown = all ? rows : rows.slice(0, SHOWN);
  const lines = shown.map(([kind, id, note]) => `  ${kind.padEnd(13)}${id}  ${clean(note)}`);
  if (rows.length > shown.length) {
    lines.push(`  and ${rows.length - shown.length} more, shown with --all`);
  }
  return ['', summary(result), ...lines];
}

function wholeLines({ whole }: Report, why: Notes): string[] {
  return [
    ...whole.falseAlarms.map(
      ({ id, rules }) => `${id}  whole invoice, false alarm: ${clean(rules.join(', '))}`,
    ),
    ...whole.unanswered.map((id) => `${id}  whole invoice, no answer: ${clean(why(id))}`),
  ];
}

/** The report as text. */
export function renderReport(
  report: Report,
  set: CaseSet,
  { all = false }: RenderOptions = {},
): string {
  const descriptions = new Map(set.cases.map(({ id, description }) => [id, description]));
  const reasons = new Map(report.failures.map(({ id, reason }) => [id, reason]));
  const about = (id: string) => descriptions.get(id) ?? '';
  const why = (id: string) => reasons.get(id) ?? '';
  const lines = headline(report, set);
  for (const result of report.rules) {
    if (result.state === 'differs' || result.state === 'incomplete') {
      lines.push(...detail(result, about, why, all));
    }
  }
  const never = report.rules.filter(({ state }) => state === 'never-reported');
  if (never.length) {
    lines.push('', `Never reported: ${never.map(({ rule }) => rule).join(', ')}`);
    if (report.states.agrees + report.states.differs === 0) lines.push(NOTHING_REPORTED);
  }
  const whole = wholeLines(report, why);
  if (whole.length) lines.push('', ...whole);
  return `${lines.join('\n')}\n`;
}
