import { readFileSync } from 'node:fs';
import type { CaseSet } from './core/types.ts';

/** The official cases that come with the package. */
export function loadCases(): CaseSet {
  return JSON.parse(readFileSync(new URL('../data/cases.json', import.meta.url), 'utf8'));
}
