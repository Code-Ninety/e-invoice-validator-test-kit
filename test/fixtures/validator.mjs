// A stand-in for a validator. The first word says how it behaves.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const [mode, ...rest] = process.argv.slice(2);
const file = rest.at(-1);
const input = () => readFileSync(file === '-' || file === undefined ? 0 : file, 'utf8');

/** What CEN's own rules answered to this document, found by its content. */
function recorded(text) {
  const root = new URL('../../', import.meta.url);
  const json = (path) => JSON.parse(readFileSync(new URL(path, root), 'utf8'));
  const hash = (xml) => createHash('sha256').update(xml).digest('hex');
  const line = '<?xml version="1.0" encoding="UTF-8"?>\n';
  const { cases } = json('data/cases.json');
  const wanted = hash(text);
  const id = cases.find(({ xml }) => hash(line + xml) === wanted)?.id;
  return id === undefined ? [] : json('test/key/official-rules-answers.json')[id];
}

const modes = {
  recorded: () =>
    console.log(
      recorded(input())
        .map((rule) => `[${rule}]-text`)
        .join('\n'),
    ),
  json: () => console.log(JSON.stringify({ errors: recorded(input()).map((id) => ({ id })) })),
  words: () => console.log(JSON.stringify(process.argv.slice(2))),
  echo: () => process.stdout.write(input()),
  silent: () => {},
  crash: () => {
    process.exitCode = 3;
  },
  'exit-1': () => {
    console.error('BR-01');
    process.exitCode = 1;
  },
  killed: () => {
    console.log('BR-01');
    process.kill(process.pid, 'SIGKILL');
  },
  hang: () => setInterval(() => {}, 1000),
  // Starts a child that keeps the output open, and writes its process id into the file named first.
  child: () => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      stdio: ['ignore', 'inherit', 'inherit'],
    });
    writeFileSync(rest[0], String(child.pid));
    setInterval(() => {}, 1000);
  },
  flood: () => {
    const part = 'x'.repeat(65_536);
    const more = () => process.stdout.write(part, more);
    more();
  },
  'closed-input': () => {
    process.stdin.destroy();
    console.log('BR-01');
  },
};
modes[mode]();
