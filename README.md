# E-invoice validator test kit for EN 16931

[![Tests](https://github.com/Code-Ninety/e-invoice-validator-test-kit/actions/workflows/ci.yml/badge.svg)](https://github.com/Code-Ninety/e-invoice-validator-test-kit/actions/workflows/ci.yml) [![Security](https://github.com/Code-Ninety/e-invoice-validator-test-kit/actions/workflows/security.yml/badge.svg)](https://github.com/Code-Ninety/e-invoice-validator-test-kit/actions/workflows/security.yml)

This kit tests an e-invoice validator, yours or one you are about to buy, with the official EN 16931 test cases and shows rule by rule where its answers differ from the official ones.

It is for developers who write or maintain such a validator, and for teams who have to choose one. You need Node.js 22 or newer. The kit has no other dependencies, no account and no sign-in, and your validator can be written in any language.

## Try it

This tests a one-line "validator" on one rule, BR-16: an invoice needs at least one line. The command is for macOS and Linux.

```bash
npx e-invoice-validator-test-kit run --rule BR-16 -- sh -c "grep -q '<cac:InvoiceLine>' INVOICE_FILE || echo BR-16"
```

```text
Official EN 16931 cases, release 1.3.17: 1 rule, 4 cases, 0 whole invoices

agrees            0
differs           1
never reported    0
incomplete        0
untested          0  (no official case shows them broken)

answers: 2 right, 1 missed, 1 false alarm, 0 without an answer

BR-16  differs: 2 right, 1 missed, 1 false alarm
  missed       ubl-invoice_BR-16_2  Trigger error if invoice line is missing
  false alarm  ubl-creditnote_BR-16_1  Verify that each credit note has an credit note line
```

In the missed case the invoice line is commented out, which a text search does not notice. The false alarm is a credit note, where the line has another name.

## Test your own validator

**A command.** Put your command after `--`. `INVOICE_FILE` is replaced by the path of each test invoice; leave it out and the invoice goes to standard input.

```bash
npx e-invoice-validator-test-kit run -- node my-validator.mjs INVOICE_FILE
```

**A web address.** Each invoice is sent as one POST request. Only addresses on your own computer are allowed unless you add `--my-server`.

```bash
npx e-invoice-validator-test-kit run --url http://localhost:8080/validate
```

**A slow validator, or one that reads a folder.** Write the invoices to a folder, run your validator over them yourself, save one output per invoice under the same name (`ubl-invoice_BR-16_2.txt`), then compare.

```bash
npx e-invoice-validator-test-kit export cases
npx e-invoice-validator-test-kit compare outputs
```

The kit looks for rule names such as `BR-16` anywhere in the output. If your validator answers in JSON, `--ids "errors[].id"` says where the names stand.

Most official cases are fragments of an invoice, made to test one rule. A validator that checks the XML schema first will refuse them. Switch that check off, or name the words it refuses with, for example `--refused "schema error"`, so that a refusal is not counted as an answer.

Other useful options: `--syntax ubl` for validators without CII, `--json` for a report a program can read. `--help` lists them all.

## Use it in CI

Save a report once, then fail the build only when a rule gets worse:

```bash
npx e-invoice-validator-test-kit run --json -- node my-validator.mjs INVOICE_FILE > baseline.json
npx e-invoice-validator-test-kit run --baseline baseline.json -- node my-validator.mjs INVOICE_FILE
```

The exit code is 0 when everything agrees (with `--baseline`: when nothing is worse), 1 when it does not, and 2 when the test could not run.

## What is in it

The cases come from CEN, the European standards body behind EN 16931, [release 1.3.17](https://github.com/ConnectingEurope/eInvoicing-EN16931):

- 1,140 small documents with 1,142 official answers on 201 rules: 915 invoices and 216 credit notes in UBL, 9 invoices in CII
- 62 whole invoices in which the official rules find nothing, so a tested rule reported there is a false alarm

To test the kit itself, we ran CEN's own published rules through it. They gave 1,142 of 1,142 answers right and all 62 whole invoices came out clean. For 2 of the 201 rules CEN has no document that breaks them, so the kit lists those as untested. To repeat the run, which downloads the rules and takes about five minutes:

```bash
git clone https://github.com/Code-Ninety/e-invoice-validator-test-kit.git
cd e-invoice-validator-test-kit
npm ci --ignore-scripts
npm run reference
```

Machines check every change, and [anyone can read the runs](https://github.com/Code-Ninety/e-invoice-validator-test-kit/actions):

- More than 250 tests, on Linux, macOS and Windows with Node.js 22, 24 and 26. They cover 99% of the lines.
- Small faults, put into the core one at a time: the tests have to notice every one.
- CodeQL, a search for secrets in the whole history, and an audit of the tools for known holes.

## What it does not do

- It does not check your invoices. For that use a validator, such as the [KoSIT validator](https://github.com/itplr-kosit/validator) or [Mustang](https://github.com/ZUGFeRD/mustangproject).
- It does not test the extra rules of XRechnung, Peppol, Factur-X or PINT. KoSIT publishes an [XRechnung test suite](https://github.com/itplr-kosit/xrechnung-testsuite), and OpenPeppol keeps test files [beside its rules](https://github.com/OpenPEPPOL/peppol-bis-invoice-3/tree/master/rules).
- It does not cover all of EN 16931. CEN has published cases for 201 rules, not for every rule, and only 9 of the small documents are CII.
- It compares the names of the rules, not the wording of messages, and not whether something is an error or a warning.
- Full agreement is no certificate.

We have not run it against other makers' validators, so there is no ranking here.

## How it works

For each document the kit starts your command or calls your address, collects the rule names in the answer and compares them with the one answer CEN gives for that document. Other rules your validator reports on the same document are not counted, because the official case says nothing about them. Your command is started without a shell, each answer has a time limit (30 seconds, `--timeout`), and the temporary files are removed at the end. Nothing is sent anywhere except to the address you name.

## Use it from JavaScript or an AI client

```js
import { loadCases, renderReport, selectCases, testValidator } from 'e-invoice-validator-test-kit';

const choice = { rules: ['BR-16'] };
const report = await testValidator((xml) => (xml.includes('<cac:InvoiceLine>') ? [] : ['BR-16']), choice);
console.log(renderReport(report, selectCases(loadCases(), choice)));
```

`npx e-invoice-validator-test-kit mcp` starts a small MCP server with two tools: one gives the official cases of a rule, the other compares answers with the official ones.

## Help and licence

[Issues](https://github.com/Code-Ninety/e-invoice-validator-test-kit/issues) | [Changelog](https://github.com/Code-Ninety/e-invoice-validator-test-kit/blob/main/CHANGELOG.md) | [Contributing](https://github.com/Code-Ninety/e-invoice-validator-test-kit/blob/main/CONTRIBUTING.md) | [Security](https://github.com/Code-Ninety/e-invoice-validator-test-kit/blob/main/SECURITY.md)

The code is under the [MIT licence](https://github.com/Code-Ninety/e-invoice-validator-test-kit/blob/main/LICENSE). CEN's test cases stay under the [EUPL 1.2](https://github.com/Code-Ninety/e-invoice-validator-test-kit/blob/main/data/LICENSE).

Maintained by [Code Ninety, ERP market share study 2026](https://codeninety.com/research/erp-market-share-2026)
