import type { Answer } from '../core/types.ts';
import { decode } from '../text.ts';
import { type Ask, CannotRunError } from './ask.ts';
import { MAX_OUTPUT, TOO_MUCH } from './command.ts';

export interface WebOptions {
  read: (body: string) => Answer;
  headers?: [string, string][];
  field?: string;
  myServer?: boolean;
}

const LOOPBACK = /^127(?:\.\d{1,3}){3}$/;
const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

const isLocal = (host: string) =>
  host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' || LOOPBACK.test(host);

function checked(address: string, myServer: boolean): URL {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    // Not shown, because it may hold a password.
    throw new CannotRunError('This is not an address, it looks like http://localhost:8080/check');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new CannotRunError('The address must begin with http:// or https://');
  }
  if (url.username || url.password) {
    throw new CannotRunError('Give a user name and password with --header, not in the address');
  }
  if (!(myServer || isLocal(url.hostname))) {
    throw new CannotRunError(
      `${url.hostname} is not this computer. Add --my-server if it is yours to send up to 1,202 requests to.`,
    );
  }
  return url;
}

/** The headers to send. An error names the header, never its value. */
function headersOf(given: [string, string][], field: string | undefined): Headers {
  const headers = new Headers();
  for (const [name, value] of given) {
    try {
      headers.append(name, value);
    } catch {
      const which = TOKEN.test(name) ? `The header "${name}"` : 'A header';
      throw new CannotRunError(`${which} cannot be sent`);
    }
  }
  if (field === undefined && !headers.has('content-type')) {
    headers.set('content-type', 'application/xml; charset=utf-8');
  }
  return headers;
}

function bodyOf(text: string, id: string, field: string | undefined): string | FormData {
  if (field === undefined) return text;
  const form = new FormData();
  form.set(field, new Blob([text], { type: 'application/xml' }), `${id}.xml`);
  return form;
}

/** The body as text, or nothing if it is too long. */
async function readBody(response: Response): Promise<string | undefined> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of response.body ?? []) {
    size += part.length;
    // Leaving the loop cancels the rest of the body.
    if (size > MAX_OUTPUT) return undefined;
    parts.push(part);
  }
  return decode(Buffer.concat(parts));
}

async function answerOf(response: Response, read: WebOptions['read']): Promise<Answer> {
  const { status } = response;
  const failed: Answer = { failed: `status ${status}` };
  const kind = Math.floor(status / 100);
  if (kind !== 2 && kind !== 4) {
    await response.body?.cancel();
    return kind === 3 ? { failed: `status ${status}, a redirect is not followed` } : failed;
  }
  const body = await readBody(response);
  if (body === undefined) return { failed: TOO_MUCH };
  const answer = read(body);
  // A 4xx counts only if it names a rule.
  if (kind === 4 && !('rules' in answer && answer.rules.length > 0)) return failed;
  return answer;
}

/** Asks an address with one POST per document. Address and headers are checked here. */
export function askWeb(
  address: string,
  { read, headers = [], field, myServer = false }: WebOptions,
): Ask {
  const url = checked(address, myServer);
  const sent = headersOf(headers, field);
  return async (text, id, signal) => {
    try {
      const body = bodyOf(text, id, field);
      const init = { method: 'POST', body, headers: sent, redirect: 'manual', signal } as const;
      return await answerOf(await fetch(url, init), read);
    } catch (error) {
      const { cause, message } = error as Error & { cause?: NodeJS.ErrnoException };
      return { failed: cause?.code ?? cause?.message ?? message };
    }
  };
}
