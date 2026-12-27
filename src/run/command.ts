import { type ChildProcessWithoutNullStreams, spawn, spawnSync } from 'node:child_process';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import type { Answer } from '../core/types.ts';
import { decode } from '../text.ts';
import { type Ask, CannotRunError } from './ask.ts';

export const MAX_OUTPUT = 1_000_000;
export const TOO_MUCH = 'more than 1 MB of output';
/** How long a child of the validator may keep its output open after it has ended. */
const GRACE_MS = 1000;
const PLACE = 'INVOICE_FILE';

export interface CommandOptions {
  folder: string;
  read: (stdout: string, stderr: string) => Answer;
}

const running = new Set<ChildProcessWithoutNullStreams>();

/** Ends a validator and everything it started. */
function end({ pid }: ChildProcessWithoutNullStreams): void {
  if (pid === undefined) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true });
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // Already gone.
  }
}

export function endAll(): void {
  for (const child of running) end(child);
}

const REASONS: Record<string, string> = {
  ENOENT: 'not found',
  EMFILE: 'too many open files, lower --parallel',
};

function cannotStart(name: string, error: unknown): CannotRunError {
  const { code, message } = error as NodeJS.ErrnoException;
  const reason = code === undefined ? message : (REASONS[code] ?? code);
  return new CannotRunError(`Cannot start "${name}": ${reason}`);
}

function start(words: string[]): ChildProcessWithoutNullStreams {
  const [name = '', ...args] = words;
  try {
    return spawn(name, args, { detached: process.platform !== 'win32', windowsHide: true });
  } catch (error) {
    throw cannotStart(name, error);
  }
}

function collect(stream: Readable, tooMuch: () => void): () => string {
  const parts: Buffer[] = [];
  let size = 0;
  stream.on('data', (part: Buffer) => {
    size += part.length;
    if (size > MAX_OUTPUT) tooMuch();
    else parts.push(part);
  });
  return () => decode(Buffer.concat(parts));
}

interface Ended {
  code: number | null;
  killedBy: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  flooded: boolean;
}

function run(words: string[], input: string, signal: AbortSignal): Promise<Ended> {
  const child = start(words);
  running.add(child);
  return new Promise((done, fail) => {
    let flooded = false;
    let grace: NodeJS.Timeout | undefined;
    const stop = () => {
      end(child);
      // A grandchild outside the group could hold the pipes open for ever.
      child.stdout.destroy();
      child.stderr.destroy();
    };
    const tooMuch = () => {
      flooded = true;
      stop();
    };
    const over = () => {
      clearTimeout(grace);
      signal.removeEventListener('abort', stop);
      running.delete(child);
    };
    child.on('error', (error) => {
      over();
      fail(cannotStart(words[0] ?? '', error));
    });
    // Out of file descriptors: Node makes no pipes and only sends the error above.
    if (child.stdout === undefined) return;
    const stdout = collect(child.stdout, tooMuch);
    const stderr = collect(child.stderr, tooMuch);
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) stop();
    child.on('exit', () => {
      grace = setTimeout(stop, GRACE_MS);
    });
    child.on('close', (code, killedBy) => {
      over();
      done({ code, killedBy, stdout: stdout(), stderr: stderr(), flooded });
    });
    // A validator may close its input before it has read all of it.
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

function answerOf(ended: Ended, read: CommandOptions['read']): Answer {
  const { code, killedBy, stdout, stderr, flooded } = ended;
  if (flooded) return { failed: TOO_MUCH };
  if (killedBy) return { failed: `ended by ${killedBy}` };
  if (code !== 0 && stdout === '' && stderr === '') {
    return { failed: `exit code ${code} and no output` };
  }
  return read(stdout, stderr);
}

/** Asks a program, started without a shell. The words are given as they are. */
export function askCommand(words: string[], { folder, read }: CommandOptions): Ask {
  const inFile = words.some((word) => word.includes(PLACE));
  return async (text, id, signal) => {
    if (!inFile) return answerOf(await run(words, text, signal), read);
    const file = join(folder, `${id}.xml`);
    await writeFile(file, text);
    try {
      const filled = words.map((word) => word.replaceAll(PLACE, () => file));
      return answerOf(await run(filled, '', signal), read);
    } finally {
      await rm(file, { force: true });
    }
  };
}
