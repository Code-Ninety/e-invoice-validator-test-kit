export interface Expectation {
  rule: string;
  broken: boolean;
}

export interface Case {
  id: string;
  description: string;
  expect: Expectation[];
  xml: string;
}

export interface WholeInvoice {
  id: string;
  xml: string;
}

export interface CaseSet {
  release: string;
  source: string;
  commit: string;
  licence: string;
  rules: string[];
  cases: Case[];
  whole: WholeInvoice[];
}

export type Syntax = 'ubl' | 'cii';

export interface Selection {
  rules?: readonly string[];
  syntax?: Syntax;
  whole?: boolean;
}

/** What a validator said about one document. */
export type Answer = { rules: string[] } | { failed: string };

export type State = 'agrees' | 'differs' | 'never-reported' | 'incomplete' | 'untested';

export interface RuleResult {
  rule: string;
  state: State;
  right: number;
  missed: string[];
  falseAlarms: string[];
  unanswered: string[];
}

export interface Report {
  release: string;
  states: Record<State, number>;
  answers: { right: number; missed: number; falseAlarms: number; unanswered: number };
  rules: RuleResult[];
  whole: {
    clean: number;
    falseAlarms: { id: string; rules: string[] }[];
    unanswered: string[];
  };
  failures: { id: string; reason: string }[];
}
