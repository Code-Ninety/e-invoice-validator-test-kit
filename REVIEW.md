# Review, 27 December 2026

Read cold by someone who did not build it. Every finding below was seen first as a failing test (or, where
it says so, as a command), then fixed. No official answer was changed.

## Fixed

| # | Finding | How it showed | Now |
|---|---|---|---|
| 1 | **The kit crashed when file descriptors ran out** and left with exit 1, which means "the validator differs" | `ulimit -n 28`, `--parallel 32`: uncaught `spawn EMFILE`. Test "answers 2 when files run out" | Exit 2, "too many open files, lower --parallel" |
| 2 | **Outputs from Windows PowerShell were read as "no rule reported"**: `>` writes UTF-16 there. Reports saved for `--baseline` were refused for the same reason | Test "reads what Windows PowerShell writes" | UTF-16LE is read when its byte order mark is there |
| 3 | **JSON behind a byte order mark was "not JSON"**, with a message that showed perfectly good JSON | Test "reads JSON behind a byte order mark" | The mark is dropped, for commands, addresses and files |
| 4 | **`compare` on the exported folder judged the invoices themselves** as answers (568 right, 574 missed). Outputs beside the invoices were "two outputs", and outputs named `<id>.xml.txt` were passed over in silence | Test "reads outputs named after the exported file, beside the exported files" | The invoices are left alone, any ending counts, a folder without outputs is an error |
| 5 | **One message ended the MCP server**: a protocol version nested 200,000 levels deep | Test "survives a version nested 200,000 levels deep" | Refused with -32022, the server goes on |
| 6 | **Library: wrong use gave wrong reports.** A list of error objects counted as "nothing reported"; `{ rules: 'BR-01' }` matched by letters; `{ rules: undefined }` crashed; `parallel: 0` asked nothing; `timeoutMs: Infinity` became 1 ms | 12 new tests that failed, in `test/library.test.ts` | Counted as no answer, or a `RangeError` that names the option |
| 7 | An address that cannot be read was printed, with the password in it | Test "an address that cannot be read is not shown" | Not printed |
| 8 | Reasons in the `--json` report held a validator's control characters (such as U+009B) and any length | Test "a reason in the report is safe to print and short" | Cleaned and cut to 200 characters, as in the text report |
| 9 | False alarms in whole invoices stood in the order the validator printed them, so two equal results could differ as text. The held-back cases showed it: 369 of 371 | Held-back sets `careless`, `careless-ubl`; own test in `test/exact.test.ts` | Order of the rules, 371 of 371 |
| 10 | Options that do nothing were passed over: `compare --url …`, `export --json`, `compare a.json -- java` | 7 new rows in `test/cli.test.ts` | Exit 2 with the option's name |
| 11 | `--json --baseline` left with exit 1 and did not say what got worse | Test "with a baseline only what got worse counts" | Said on standard error |
| 12 | A wrong command that prints its usage gave "never reported: 199 rules" and no clue why | Test "the report says where to look" | One line says that a usage message counts as an answer without rules |
| 13 | On a terminal an error was glued to the progress count | Test "an error begins on a line of its own" | New line first |
| 14 | One test failed now and then (20 of 200 starts of its stand-in validator crashed: Node 24.7.0 can crash in `process.exit()` while a module loads) | `test/fixtures/validator.mjs crash x`, 200 times | The stand-in ends by itself: 0 of 200; the whole test run passed 6 times in a row |

The help now says what `compare` reads.

## Looked for and not found

- Code or links from input that are run or opened: no shell, no XML parser in the package, words reach the validator unchanged, redirects are refused, links and pipes in an output folder are not opened.
- Slow patterns: every pattern on outside text was read; 1,000,000 signs of seven awkward kinds stay within the limit of the test.
- Hangs: a child in a session of its own that keeps the output open ends the wait after 1 second, or at the time limit.
- Folders left behind: none after a normal end, `| head`, a time limit, a missing command, too few files, Ctrl-C, SIGTERM or SIGHUP. Only killing the kit itself with SIGKILL leaves one (the mutation run does that to its workers).
- Runtime dependencies: none. Known holes in the development tools: none.

## Left as it is

- **`"errors": null` with `--ids errors[].id` is no answer.** Go programs write an empty list that way, but programs that failed do too, and a refusal must never count as an answer. Without `--ids` such an answer is read.
- **`--baseline` compares states, not counts.** A rule that differed before and now differs in more cases is not "worse". That is what SPEC.md asks for.
- **`renderReport` needs the same choice of cases as the run** (`selectCases` with the same options); with the full set the counts in its first line are too high. The first page should show it so.
- **Windows was not tried.** `taskkill` is started by name, and Windows may look in the current folder first; its full path would be safer. Change it when the Windows job can show that it still works.
- Four official documents hold a rule's name in their own text. A validator that prints the whole invoice back needs `--ids`.
- Not covered by tests: the Windows way to end a process, and a few branches for errors without a code.

## Numbers (Node 24.7.0, macOS)

| Command | Result |
|---|---|
| `npm run check` | lint and types clean; 261 tests in 11 files pass; coverage 99.03% statements, 96.88% branches, 99.42% functions, 99.27% lines; package 199,003 bytes of 215,000; no dependency; installed package works as library, types, command and MCP server |
| held-back cases, `check.mjs` | 371 of 371 (369 before) |
| `npm run mutation` before the changes | 100: 454 killed, 7 timed out, none survived |
| `npx stryker run --mutate src/core/compare.ts,src/core/report.ts`, then `report.ts` again | 139 of 139 and 141 of 141 killed. `read.ts` and `select.ts` did not change, so the whole was not run again |
| `npm run reference` (2.5 minutes) | CEN's own rules: 1,142 of 1,142 answers right, 62 of 62 whole invoices clean, no difference from the key |
| `npm audit`, `npm audit signatures` | 0 holes; 267 signatures and 143 attestations good |
| `run -- node -e ''`, all 1,202 documents | 22 seconds |

**As a new user:** packed, installed into an empty folder (one package), read `--help`, wrote a three-line shell
validator and ran it on two rules: 11 cases in 0.4 seconds, a clear report, exit 1. That first try is where finding
12 helps: the script was wrong, and the report now says where to look. The package has no README yet; that is the next step.
