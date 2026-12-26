// Makes data/cases.json from the official files in official/.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Case, CaseSet, Expectation, WholeInvoice } from '../src/core/types.ts';

// Comments, CDATA, instructions, declarations, then tags.
const MARKUP =
  /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<[?!][^>]*>|<(\/?)([^\s/>]+)(?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*\s*(\/?)>/g;
const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const ENTITY = /&(lt|gt|amp|quot|apos);/g;

interface Element {
  name: string;
  start: number;
  end: number;
  text: string;
  children: Element[];
}

/** The elements of a document with their places in it. */
function parse(xml: string): Element {
  const top: Element = { name: '', start: 0, end: xml.length, text: '', children: [] };
  const open = [top];
  let after = 0;
  for (const match of xml.matchAll(MARKUP)) {
    const [markup, cdata, closing, name, empty] = match;
    const current = open.at(-1) ?? top;
    current.text += xml.slice(after, match.index).replace(ENTITY, (_, key) => ENTITIES[key] ?? '');
    current.text += cdata ?? '';
    after = match.index + markup.length;
    if (name === undefined) continue;
    if (closing) {
      current.end = after;
      open.pop();
      continue;
    }
    const element = { name, start: match.index, end: after, text: '', children: [] };
    current.children.push(element);
    if (!empty) open.push(element);
  }
  return top;
}

const named = (element: Element | undefined, name: string) =>
  element?.children.filter((child) => child.name === name) ?? [];

function describe(assert: Element | undefined): string {
  return named(assert, 'description')[0]?.text.replace(/\s+/g, ' ').trim() ?? '';
}

function expectations(assert: Element | undefined): Expectation[] {
  return (assert?.children ?? [])
    .filter(({ name }) => name === 'success' || name === 'error' || name === 'warning')
    .map(({ name, text }) => ({ rule: text.trim(), broken: name !== 'success' }));
}

function casesOf(xml: string, idStart: string): Case[] {
  const testSet = named(parse(xml), 'testSet')[0];
  const fileDescription = describe(named(testSet, 'assert')[0]);
  return named(testSet, 'test').flatMap((test, i) => {
    const assert = named(test, 'assert')[0];
    const document = test.children.find(({ name }) => name !== 'assert');
    const expect = expectations(assert);
    if (!document || expect.length === 0) return [];
    return [
      {
        id: `${idStart}_${i + 1}`,
        description: describe(assert) || fileDescription,
        expect,
        xml: xml.slice(document.start, document.end),
      },
    ];
  });
}

const xmlFiles = (folder: string) =>
  readdirSync(folder)
    .filter((name) => /\.xml$/i.test(name))
    .sort();
const read = (folder: string, name: string) => readFileSync(join(folder, name), 'utf8');

const UNITS = [
  ['test/Invoice-unit-UBL', 'ubl-invoice'],
  ['test/CreditNote-unit-UBL', 'ubl-creditnote'],
  ['test/cii', 'cii-invoice'],
] as const;
const WHOLE = [
  ['test/testfiles', 'ubl'],
  ['ubl/examples', 'ubl'],
  ['cii/examples', 'cii'],
] as const;

export function readOfficialCases(folder: string): CaseSet {
  const cases = UNITS.flatMap(([path, kind]) => {
    const from = join(folder, path);
    return xmlFiles(from).flatMap((name) =>
      casesOf(read(from, name), `${kind}_${name.slice(0, -4)}`),
    );
  });
  const whole: WholeInvoice[] = WHOLE.flatMap(([path, syntax]) => {
    const from = join(folder, path);
    return xmlFiles(from).map((name) => {
      const safe = name.slice(0, -4).replace(/[^A-Za-z0-9-]+/g, '-');
      return { id: `whole_${syntax}_${safe.replace(/^-+|-+$/g, '')}`, xml: read(from, name) };
    });
  });
  return {
    release: '1.3.17',
    source: 'https://github.com/ConnectingEurope/eInvoicing-EN16931',
    commit: '6e35e0ab8b09eb183f7d84b282e24ef95f9f5715',
    licence: 'EUPL-1.2',
    rules: [...new Set(cases.flatMap((one) => one.expect.map(({ rule }) => rule)))],
    cases,
    whole,
  };
}

if (import.meta.main) {
  const set = readOfficialCases('official');
  mkdirSync('data', { recursive: true });
  writeFileSync('data/cases.json', `${JSON.stringify(set)}\n`);
  copyFileSync('official/LICENSE.txt', 'data/LICENSE');
  console.log(`${set.cases.length} cases, ${set.whole.length} whole invoices`);
}
