/** The calls to a service, and their failures as sentences. */
import { apiFetch } from '@ulabase/kit';
import type { ApiError, AuthConfig } from '@ulabase/kit';

/** A failure with what the service said besides the message. */
export interface Failure extends ApiError {
  body?: Record<string, unknown>;
  /** Without an answer: whether the request was a write that may have been made all the same. */
  maybe?: boolean;
  /** Without an answer: the reason, such as `ENOTFOUND`. */
  reason?: string;
}

export function isApiError(err: unknown): err is Failure {
  return typeof err === 'object' && err !== null && 'status' in err && 'message' in err;
}

/** How long to wait for an answer. */
const TIMEOUT = 30_000;
/** The waits before sending again a write that met another one. */
const AGAIN = [100, 300, 900];
/** No connection was made, so nothing was sent. */
const NOT_SENT = ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT'];

function reasonOf(err: unknown): string {
  const { name, code, cause } = (err ?? {}) as { name?: string; code?: unknown; cause?: unknown };
  if (name === 'TimeoutError') return 'TIMEOUT';
  // `fetch` says only "fetch failed", and why in its cause
  return typeof code === 'string' ? code : cause ? reasonOf(cause) : '';
}

async function callOnce(config: AuthConfig, path: string, init: RequestInit): Promise<Response> {
  const about: Partial<Failure> = {};
  const transport = config.transport ?? ((url: string, options?: RequestInit) => fetch(url, options));
  const watched: AuthConfig = {
    ...config,
    async transport(url, options) {
      let res: Response;
      try {
        res = await transport(url, { ...options, signal: AbortSignal.timeout(TIMEOUT) });
      } catch (err) {
        about.reason = reasonOf(err);
        about.maybe = (init.method ?? 'GET') !== 'GET' && !NOT_SENT.includes(about.reason);
        throw err;
      }
      if (!res.ok) {
        // the Kit keeps the message only
        const body: unknown = await res.clone().json().catch(() => null);
        if (typeof body === 'object' && body !== null) about.body = body as Record<string, unknown>;
      }
      return res;
    },
  };
  try {
    return await apiFetch(watched, path, init);
  } catch (err) {
    throw isApiError(err) ? Object.assign(err, about) : err;
  }
}

/**
 * Calls a service. A collection with constraints is written in a transaction, and of two writes at the
 * same moment one is refused and not made: that one is sent again.
 */
export async function call(config: AuthConfig, path: string, init: RequestInit = {}): Promise<Response> {
  for (const wait of AGAIN) {
    try {
      return await callOnce(config, path, init);
    } catch (err) {
      if (!isApiError(err) || err.status !== 409 || err.body?.['retryable'] !== true) throw err;
      await new Promise(resolve => setTimeout(resolve, wait));
    }
  }
  return callOnce(config, path, init);
}

/** What a document has against its schema, one for each line. */
function violationsOf(message: string): string | null {
  const [, schema, list] = /^Request content violates schema (.+?): (#.*)$/s.exec(message) ?? [];
  if (!list) return null;
  const each = list.split(/, (?=#)/).map(v => {
    const [, path = '', what = v] = /^#\/?(.*?): (.*)$/s.exec(v) ?? [];
    return `• ${path ? `${path.replaceAll('/', '.')}: ` : ''}${what}`;
  });
  return [`The document does not match the schema ${schema}:`, ...each].join('\n');
}

function constraintOf(err: Failure): string | null {
  const { constraint, violations } = err.body ?? {};
  if (typeof constraint !== 'string') return null;
  const ids = (Array.isArray(violations) ? (violations as unknown[]) : [])
    .map(v => (typeof v === 'object' && v !== null && '_id' in v ? v._id : undefined))
    .filter(id => id !== undefined)
    .map(id => (typeof id === 'object' && id !== null && '$oid' in id ? String(id.$oid) : JSON.stringify(id)));
  const shown = ids.slice(0, 5).join(', ') + (ids.length > 5 ? `, and ${ids.length - 5} more` : '');
  return [err.message, `The constraint ${constraint} refused it.${ids.length > 0 ? ` Documents that break it: ${shown}` : ''}`].join('\n');
}

/** A failure as a sentence, or more than one line when there is a list to read. */
export function explain(err: Failure): string {
  const { status, message } = err;
  // RESTHeart answers it with a 417: what tells is the message
  if (/^duplicate key/i.test(message)) {
    const [, index, key] = /index (\S+), key (\{.*\}):/.exec(message) ?? [];
    if (index === '_id_') return `There is already a document with this _id: ${key}`;
    if (index) return `There is already a document with the same value, and it must be unique: ${key}\nThe index is ${index}.`;
    return 'There is already a document with the same _id, or with the same value in a field that must be unique.';
  }
  switch (status) {
    case 0: {
      const why = err.reason === 'TIMEOUT' ? 'no answer in 30 seconds' : err.reason || message;
      return err.maybe
        ? `The connection was lost: ${why}. The write may have been made all the same: look at the document before you send it again.`
        : `The service cannot be reached: ${why}. Nothing was changed.`;
    }
    case 400:
      return violationsOf(message) ?? `The service refused it: ${message}`;
    case 401:
      return 'The service does not accept the token. Try again, or run: ulabase login --new-token';
    case 403:
      return `You are not allowed to do this: ${message}`;
    case 409:
      if (err.body?.['retryable'] === true) return 'Somebody else is writing the same data. Nothing was changed: try again.';
      return constraintOf(err) ?? `The service refused it: ${message}`;
    case 413:
      return `This is too big: ${message}`;
    case 429:
      return `Too many requests.${err.retryAfter ? ` Try again in ${err.retryAfter} seconds.` : ' Try again in a minute.'}`;
    case 507:
      return message;
    default:
      return status >= 500
        ? `The service failed, with ${status}: ${message}`
        : `The service answered ${status}: ${message}`;
  }
}
