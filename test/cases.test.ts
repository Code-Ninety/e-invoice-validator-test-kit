import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { readOfficialCases } from '../scripts/cases.ts';
import { loadCases } from '../src/cases.ts';
import { documentText, selectCases } from '../src/core/select.ts';

interface KeyRow {
  id: string;
  description: string;
  expect: { rule: string; broken: boolean }[];
  sha256: string;
}
// Read from the same official files by another program (Python's expat), to check ours.
const key: KeyRow[] = JSON.parse(readFileSync('test/key/cases.json', 'utf8'));
const set = loadCases();
const byId = new Map(set.cases.map((one) => [one.id, one]));
const sha256 = (text: string | Buffer) => createHash('sha256').update(text).digest('hex');
const SAFE = /^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/;

describe('the official files', () => {
  test('are the ones CEN published', () => {
    const lines = readFileSync('official/SHA256SUMS', 'utf8').trimEnd().split('\n');
    expect(lines).toHaveLength(342);
    const changed = lines.filter((line) => {
      const [sum, path] = [line.slice(0, 64), line.slice(66)];
      return sha256(readFileSync(`official/${path}`)) !== sum;
    });
    expect(changed).toEqual([]);
  });

  test('give exactly data/cases.json', () => {
    expect(readOfficialCases('official')).toEqual(set);
  });
});

describe('data/cases.json', () => {
  test('says where it comes from', () => {
    expect(set).toMatchObject({
      release: '1.3.17',
      source: 'https://github.com/ConnectingEurope/eInvoicing-EN16931',
      commit: '6e35e0ab8b09eb183f7d84b282e24ef95f9f5715',
      licence: 'EUPL-1.2',
    });
  });

  test('holds every case once, under a name that is safe as a file name', () => {
    const ids = [...set.cases, ...set.whole].map(({ id }) => id);
    expect([set.cases.length, set.whole.length]).toEqual([1140, 62]);
    expect(new Set(ids.map((id) => id.toLowerCase())).size).toBe(1202);
    expect(ids.filter((id) => !SAFE.test(id))).toEqual([]);
    const count = (kind: string) => ids.filter((id) => id.startsWith(`${kind}_`)).length;
    expect(['ubl-invoice', 'ubl-creditnote', 'cii-invoice', 'whole'].map(count)).toEqual([
      915, 216, 9, 62,
    ]);
  });

  test('holds 1,142 answers on 201 rules, two of them never shown broken', () => {
    const answers = set.cases.flatMap((one) => one.expect);
    expect(answers).toHaveLength(1142);
    expect(set.rules).toEqual([...new Set(answers.map(({ rule }) => rule))]);
    expect(set.rules).toHaveLength(201);
    const broken = new Set(answers.filter((answer) => answer.broken).map(({ rule }) => rule));
    expect(set.rules.filter((rule) => !broken.has(rule)).sort()).toEqual(['BR-CO-25', 'UBL-SR-43']);
  });

  test('agrees with the second reading of the files', () => {
    const wrong = key.filter((row) => {
      const one = byId.get(row.id);
      return (
        one === undefined ||
        one.description !== row.description ||
        JSON.stringify(one.expect) !== JSON.stringify(row.expect) ||
        sha256(one.xml) !== row.sha256
      );
    });
    expect(wrong.map(({ id }) => id)).toEqual([]);
  });

  test('keeps the official order', () => {
    const places = key.map(({ id }) => set.cases.findIndex((one) => one.id === id));
    expect(places).toEqual(places.toSorted((a, b) => a - b));
  });

  test('keeps whole invoices byte for byte', () => {
    expect(set.whole[0]?.id).toBe('whole_ubl_BIS-Billing-30-DataIT');
    const one = set.whole.find(({ id }) => id === 'whole_ubl_BIS-Billing-30-Forskott-ej-moms');
    expect(one?.xml).toBe(
      readFileSync('official/test/testfiles/BIS_Billing_30-Forskott_(ej moms).xml', 'utf8'),
    );
    expect(set.whole.at(-1)?.id).toBe('whole_cii_huf-example-cii');
  });
});

describe('selectCases', () => {
  test('takes one rule, without the whole invoices', () => {
    const one = selectCases(set, { rules: ['BR-CO-15'] });
    expect(one.rules).toEqual(['BR-CO-15']);
    expect(one.whole).toEqual([]);
    expect(one.cases.length).toBeGreaterThan(8);
    expect(one.cases.every((c) => c.expect.every(({ rule }) => rule === 'BR-CO-15'))).toBe(true);
  });

  test('leaves out the other answer of a case that has two', () => {
    const one = selectCases(set, { rules: ['BR-29'] });
    const twice = one.cases.find(({ id }) => id === 'ubl-invoice_BR-29_1');
    expect(twice?.expect).toEqual([{ rule: 'BR-29', broken: false }]);
  });

  test('takes one syntax, and every tested rule still counts for its whole invoices', () => {
    const cii = selectCases(set, { syntax: 'cii' });
    expect([cii.cases.length, cii.whole.length, cii.rules.length]).toEqual([9, 15, 201]);
    const ubl = selectCases(set, { syntax: 'ubl' });
    expect([ubl.cases.length, ubl.whole.length]).toEqual([1131, 47]);
  });

  test('leaves the whole invoices out, and leaves the set it was given alone', () => {
    const before = JSON.stringify(set).length;
    expect(selectCases(set, { whole: false })).toEqual({ ...set, whole: [] });
    expect(selectCases(set, {})).toEqual(set);
    expect(JSON.stringify(set)).toHaveLength(before);
  });

  test('names a rule that has no case', () => {
    expect(() => selectCases(set, { rules: ['BR-01', 'BR-99'] })).toThrow(
      new RangeError('No official case tests BR-99.'),
    );
  });

  test('refuses a choice that leaves nothing', () => {
    expect(() => selectCases(set, { rules: ['BR-01'], syntax: 'cii' })).toThrow(
      new RangeError('No official case fits this choice.'),
    );
  });
});

describe('documentText', () => {
  test('adds a declaration only where there is none', () => {
    const line = '<?xml version="1.0" encoding="UTF-8"?>\n';
    expect(documentText('<a/>')).toBe(`${line}<a/>`);
    expect(documentText(`${line}<a/>`)).toBe(`${line}<a/>`);
  });
});
