#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { run } from './command.ts';
import { answerLines } from './mcp/lines.ts';
import { createServer } from './mcp/server.ts';
import { tools } from './mcp/tools.ts';

const { name, version } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
);

async function serve(): Promise<void> {
  const answer = createServer({ name, version, tools });
  for await (const line of answerLines(process.stdin, answer)) process.stdout.write(line);
}

// Leaving through `exit` ends the validators and removes the temporary folder.
for (const [signal, code] of [
  ['SIGINT', 130],
  ['SIGTERM', 143],
  ['SIGHUP', 129],
] as const) {
  process.on(signal, () => process.exit(code));
}
// The reader, such as `head`, has seen enough.
process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code !== 'EPIPE') throw error;
  process.exit(0);
});

process.exitCode = await run(process.argv.slice(2), {
  version,
  terminal: process.stderr.isTTY === true,
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
  serve,
});
