# Files of CEN/TC 434

Unchanged copies from https://github.com/ConnectingEurope/eInvoicing-EN16931, tag `validation-1.3.17`, commit `6e35e0ab8b09eb183f7d84b282e24ef95f9f5715` (published 12 October 2026).

| Here | What it is |
|---|---|
| `test/Invoice-unit-UBL`, `test/CreditNote-unit-UBL`, `test/cii` | the test cases with their answers |
| `test/testfiles`, `ubl/examples`, `cii/examples` | whole invoices |

One example is left out for its size (3.3 MB): `ubl/examples/FT G2G_TD01 con Allegato, Bonifico e Split Payment.xml`. The rules themselves are not copied; `npm run reference` fetches them.

**Licence:** European Union Public Licence 1.2, `LICENSE.txt`. The publisher says the work derives from its release 1.2.3, which was under the Apache License 2.0. `data/cases.json` holds the same cases in one file, made by `scripts/cases.ts`, and stays under the EUPL. The program around them is under the MIT licence.

`SHA256SUMS` holds the hash of every file; a test compares them.
