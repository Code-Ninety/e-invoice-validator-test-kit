import type { Case, CaseSet, Selection, Syntax } from './types.ts';

const DECLARATION = /^\uFEFF?<\?xml\s/;

/** The document as every validator gets it. */
export function documentText(xml: string): string {
  return DECLARATION.test(xml) ? xml : `<?xml version="1.0" encoding="UTF-8"?>\n${xml}`;
}

/** A part of the cases. `rules` leaves the whole invoices out and the other answers too. */
export function selectCases(set: CaseSet, { rules, syntax, whole }: Selection): CaseSet {
  const wanted = rules?.length ? new Set(rules) : undefined;
  const unknown = [...(wanted ?? [])].find((rule) => !set.rules.includes(rule));
  if (unknown !== undefined) throw new RangeError(`No official case tests ${unknown}.`);
  const cases = ofRules(ofSyntax(set.cases, '', syntax), wanted);
  if (cases.length === 0) throw new RangeError('No official case fits this choice.');
  const withWhole = whole !== false && wanted === undefined;
  return {
    ...set,
    rules: wanted ? set.rules.filter((rule) => wanted.has(rule)) : set.rules,
    cases,
    whole: withWhole ? ofSyntax(set.whole, 'whole_', syntax) : [],
  };
}

function ofSyntax<T extends { id: string }>(all: T[], before: string, syntax?: Syntax): T[] {
  return syntax ? all.filter(({ id }) => id.startsWith(`${before}${syntax}`)) : all;
}

function ofRules(cases: Case[], wanted?: Set<string>): Case[] {
  if (!wanted) return cases;
  return cases.flatMap((one) => {
    const expect = one.expect.filter(({ rule }) => wanted.has(rule));
    return expect.length ? [{ ...one, expect }] : [];
  });
}
