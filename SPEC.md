# e-invoice-validator-test-kit: specification

**Who uses it.** Someone who writes an EN 16931 validator and wants to know which rules it gets wrong, on every change; someone who has to choose or buy one and wants more than the seller's word.

**What it does.** It gives the official test cases of CEN/TC 434 (release 1.3.17) to a validator you name, reads which rules the validator reports, and says rule by rule where that differs from the official answer. It is not a validator and has no rules of its own.

**The cases** (`data/cases.json`, made from `official/` by `scripts/cases.ts`):
- 1,140 small documents with 1,142 official answers on 201 rules: 915 invoices and 216 credit notes in UBL, 9 in CII. An answer says of ONE rule whether the document breaks it (`error` and `warning` in the source: broken; `success`: not broken). Other rules may be broken as well, that is never counted.
- 62 whole invoices CEN publishes beside them. The official rules find nothing in them (`npm run reference` shows it), so every tested rule a validator reports there is a false alarm.
- `id` is also the file name without `.xml`: `ubl-invoice_BR-29_1` = kind, source file, place in the file from 1. Whole: `whole_ubl_<name>`, `whole_cii_<name>`, everything outside `A-Za-z0-9-` in the name turned into one `-`, none at the ends. Order: ubl-invoice, ubl-creditnote, cii-invoice, then whole (testfiles, ubl/examples, cii/examples); inside by file name in code units.
- `xml` is the exact text between and including the document's own tags; for whole invoices the whole file. `description`: the test's own, else the file's, blanks folded to one.
- What a validator gets (`documentText(xml)`, everywhere the same): the `xml`, with `<?xml version="1.0" encoding="UTF-8"?>` and a line end before it if it has no declaration, as UTF-8.

## Reading an answer (`src/core/read.ts`)
`readAnswer(stdout, stderr, { known, path?, refused? })` gives `{ rules }` or `{ failed: reason }`. Never throws.
1. `refused` stands somewhere in the output: failed. For validators that say "schema error" and never get to the rules.
2. `path`, such as `errors[].id` or `[].rule` or `report.items[].rule.code`: `stdout` must be JSON, otherwise failed with its beginning (`the answer is not JSON, it begins: …`, 100 characters, of `stderr` if `stdout` is empty; both empty: `the answer is empty, not JSON`). A key missing before the first `[]` fails (`the answer has no "errors"`); after it, it is skipped. Rule names are read in the strings found.
   At the place itself every string below it is read.
3. No `path`: rule names anywhere. If `stdout` is JSON, its strings and keys are read decoded, otherwise the text; `stderr` always as text.
A rule name counts only as a whole word: letters, digits, `_` and inner `-` belong to a word, so `BR-1`, `BR-10`, `PEPPOL-BR-01` and `BR-01-x` are not `BR-01`; `[BR-01]-text` is. Case matters. Each known rule once, in order of appearance. Bytes are UTF-8, or UTF-16LE if they begin with its byte order mark (Windows PowerShell writes that with `>`); the mark is never part of the text. Time grows evenly with length.

## Comparing (`src/core/compare.ts`)
`compareAnswers(set, answers)`; `answers` is a Map from id to answer; an id that is missing counts as failed (`not in the answers`). Per official answer: right, missed (broken, not reported), false alarm (not broken, reported), unanswered. State of a rule, first that fits:
| State | When |
|---|---|
| `differs` | a false alarm, or something missed while another broken case was reported |
| `never-reported` | something missed, no broken case ever reported |
| `incomplete` | a case without an answer |
| `untested` | the key holds no broken case for it (2 of 201: BR-CO-25, UBL-SR-43) |
| `agrees` | everything else |

So a validator that says nothing agrees on 0 rules, and one that reports everything agrees on 0. Only rules with a case in the set are listed. A whole invoice's false alarms stand in the order of the rules; a reason is cleaned and cut like all text of a validator (Limits). The report (`--json` prints exactly this):
```ts
{ release, states: Record<State, number>,
  answers: { right, missed, falseAlarms, unanswered },            // numbers
  rules: { rule, state, right: number, missed: string[], falseAlarms: string[], unanswered: string[] }[],  // order of first appearance
  whole: { clean: number, falseAlarms: { id, rules: string[] }[], unanswered: string[] },
  failures: { id, reason }[] }
```
`passes(report)`: every state is `agrees` or `untested`, no whole invoice has a false alarm or lacks an answer. `worse(report, before)`: names of rules that were `agrees` or `untested` in `before` and are not now, and ids of whole invoices that were clean or not asked and now are not.

If no rule is ever reported where it is broken, the text report says to look at what the validator prints: a usage message with an exit code counts as an answer without rules.

## Command
```
e-invoice-validator-test-kit run [options] -- <command> [arguments]    without the word INVOICE_FILE the invoice goes to standard input
e-invoice-validator-test-kit run [options] --url <address>             POST, one invoice per request
e-invoice-validator-test-kit export <new folder>                       writes every <id>.xml and cases.json, for validators that read a folder
e-invoice-validator-test-kit compare [options] <answers.json | folder>
e-invoice-validator-test-kit mcp
```
`compare` reads `{ "<id>": ["BR-01"] | null }` (null: no answer; an unknown id is an error that names it), or a folder of outputs `<id>.<any ending>` read as above (`<id>.xml.txt` too). The exported invoices themselves are not outputs, so both may stand in one folder. A folder without any output is an error.
Options: `--rule <id>` (repeat; leaves whole invoices out), `--syntax ubl|cii`, `--cases-only` (no whole invoices), `--ids <path>`, `--refused <text>`, `--field <name>` (send as a form file), `--header "Name: value"` (repeat), `--my-server`, `--parallel <1-32>` (4), `--timeout <seconds>` (30), `--keep-going`, `--baseline <report.json>`, `--all` (every case of the rules that differ or are incomplete, otherwise three per rule), `--json`, `-h`, `-v`. `compare` takes the choice of cases, `--ids`, `--refused` (both for a folder only), `--baseline`, `--all`, `--json`; `export` the choice of cases; `mcp` nothing. Any other option is an error, not ignored.
Exit: 0 `passes` (with `--baseline`: nothing worse), 1 otherwise, 2 could not run. Progress goes to standard error, only on a terminal; with `--json` and `--baseline` also what got worse. `INVOICE_FILE` is a plain word because zsh and PowerShell change `{file}`.

## Library
`loadCases()`, `selectCases(set, { rules, syntax, whole })`, `testValidator(validate, options)` with `validate(xml, id, signal)` returning rule names or an answer (anything else is no answer; `parallel` and `timeoutMs` out of range are a `RangeError`), `readAnswer`, `compareAnswers`, `passes`, `worse`, `renderReport`, and the types. MCP: `official_cases { rule }` gives the cases of a rule; `compare_answers { answers }` (the object `compare` reads) gives the report on just the cases in it. The MCP server starts no command and opens no address.

## Limits against hostile input
- The command is started without a shell, words as given, only `INVOICE_FILE` replaced. Files go into a fresh private folder (`e-invoice-validator-test-kit-…` in the system's temporary folder) that is removed at the end, also after Ctrl-C (exit 130).
- Each answer: at most 1 MB per stream (more: failed), at most `--timeout`, then the process AND its children are ended. A command that can't be started, also for want of file descriptors, stops the run with exit 2. Ended by a signal, or a non-zero exit with no output at all: failed. Other exit codes mean nothing, validators use them differently.
- Addresses: http and https. Without `--my-server` only this computer (`localhost`, `*.localhost`, `127.0.0.0/8`, `[::1]`): 1,202 requests are not to be sent to a stranger. No redirect is followed. Read: 2xx; 4xx if it names a known rule. Everything else: failed.
- If the first five documents asked all fail, the run stops and shows why, unless `--keep-going`.
- Text of a validator is printed without control characters, cut to 200 characters. Header values are never printed, nor an address that cannot be read. JSON of any depth is read without a crash. `compare` opens only regular files with known names, no links, at most 1 MB each; answers.json and the baseline at most 20 MB.

## What it does not do
- It does not test XRechnung, Peppol, Factur-X or PINT rules, only EN 16931 ones; of the 982 checks in CEN's UBL rules its published cases test 201.
- The cases are fragments. A validator that checks the XML schema first refuses most of them: switch that off, or use `--refused` so that refusals do not count as answers.
- It compares names of rules, not texts, not whether an error or a warning was given, not how often.
- BR-CO-15 and BR-CO-17 have cases in both syntaxes: test a validator that only knows UBL with `--syntax ubl`.
- Agreement on these cases is no certificate.
