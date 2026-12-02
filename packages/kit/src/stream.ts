import { getToken, isTokenExpired, expireSession } from './client.js';
import type { ApiError, AuthConfig } from './types.js';

/** One Server-Sent Event: its `data`, parsed as JSON when it is JSON, and its `id` and `event`. */
export interface StreamEvent {
  data: unknown;
  id?: string;
  event?: string;
}

export interface StreamHandlers {
  /** Every event, in order. */
  onEvent(event: StreamEvent): void;
  /**
   * The stream is open: at the start, and again after each reconnection. An app reads again
   * through the REST API on a reopening, since events sent while the stream was down are lost.
   */
  onOpen?(): void;
  /**
   * A failure. `retrying` says whether the stream opens again by itself: it does after a dropped
   * connection, a network error or a `5xx`; it stops on any other `4xx`, which waiting does not
   * cure (an expired session, a permission that refuses, a stream that does not exist).
   */
  onError?(err: ApiError, retrying: boolean): void;
}

export interface StreamOptions {
  /** Open the stream again after it drops. Default `true`. */
  reconnect?: boolean;
  /** The longest pause between two attempts, in milliseconds. Default 60 000. */
  maxDelayMs?: number;
}

/** A status that reconnecting will not change. */
const stops = (status: number) => status >= 400 && status < 500 && status !== 408 && status !== 429;

/**
 * Reads a stream of Server-Sent Events from the service, such as a change stream
 * (`GET /<collection>/_streams/<uri>`), with the session applied as `apiFetch` applies it.
 *
 * It always uses `fetch`, never `config.transport`: a transport such as Angular's `HttpClient`
 * hands over a response only once it has ended, and a stream never ends.
 *
 * Returns the function that closes the stream.
 *
 * ```ts
 * const close = stream(config, '/orders/_streams/mine', {
 *   onEvent: e => console.log(e.data),
 *   onError: (err, retrying) => { if (!retrying) console.warn(err.status) },
 * });
 * ```
 */
export function stream(config: AuthConfig, path: string, handlers: StreamHandlers, options: StreamOptions = {}): () => void {
  const reconnect = options.reconnect ?? true;
  const maxDelay = options.maxDelayMs ?? 60_000;
  let closed = false;
  let abort: AbortController | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;

  const fail = (err: ApiError) => {
    const retrying = reconnect && !closed && !stops(err.status);
    handlers.onError?.(err, retrying);
    if (!retrying) return;
    failures++;
    const wait = err.retryAfter ? err.retryAfter * 1000 : Math.min(maxDelay, 1000 * 2 ** (failures - 1));
    retry = setTimeout(open, wait);
  };

  async function open(): Promise<void> {
    if (closed) return;
    abort = new AbortController();
    const headers = new Headers({ Accept: 'text/event-stream', 'No-Auth-Challenge': 'true' });
    const token = config.getToken ? await config.getToken() : getToken();
    if (token) headers.set('Authorization', `Bearer ${token}`);

    let res: Response;
    try {
      res = await fetch(`${config.apiBaseUrl}${path}`, { headers, credentials: 'include', signal: abort.signal });
    } catch (cause) {
      if (!closed) fail({ status: 0, message: cause instanceof Error ? cause.message : 'Network request failed' });
      return;
    }
    if (!res.ok || !res.body) {
      let message = res.statusText;
      try {
        const b = (await res.json()) as Record<string, unknown>;
        message = (b['message'] ?? b['error'] ?? message) as string;
      } catch {
        // not JSON
      }
      const err: ApiError = { status: res.status, message };
      const retryAfter = Number(res.headers.get('Retry-After'));
      if (retryAfter > 0) err.retryAfter = retryAfter;
      config.onError?.(err);
      // as in apiFetch: a 401 to the browser's own token, once expired, ends the session
      if (res.status === 401 && token && !config.getToken && isTokenExpired(token)) expireSession();
      fail(err);
      return;
    }

    failures = 0;
    handlers.onOpen?.();
    try {
      await read(res.body, handlers.onEvent);
    } catch {
      // the connection dropped, or close() aborted it
    }
    if (!closed) fail({ status: 0, message: 'The stream closed' });
  }

  void open();
  return () => {
    closed = true;
    clearTimeout(retry);
    abort?.abort();
  };
}

/** Parses the event stream (https://html.spec.whatwg.org/multipage/server-sent-events.html). */
async function read(body: ReadableStream<Uint8Array>, onEvent: (e: StreamEvent) => void): Promise<void> {
  // a TextDecoder by hand: TextDecoderStream's types do not pipe from a ReadableStream<Uint8Array>
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let data: string[] = [];
  let id: string | undefined;
  let event: string | undefined;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buffer.search(/\r\n|\r|\n/)) >= 0) {
      // a \r at the end may be the first half of a \r\n split across two chunks
      if (nl === buffer.length - 1 && buffer[nl] === '\r') break;
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + (buffer.startsWith('\r\n', nl) ? 2 : 1));
      if (line === '') {
        if (data.length) {
          const text = data.join('\n');
          let parsed: unknown = text;
          try {
            parsed = JSON.parse(text);
          } catch {
            // plain text
          }
          onEvent({ data: parsed, ...(id !== undefined ? { id } : {}), ...(event !== undefined ? { event } : {}) });
        }
        data = [];
        event = undefined;
        continue;
      }
      if (line.startsWith(':')) continue; // a comment: the server's keep-alive
      const colon = line.indexOf(':');
      const field = colon < 0 ? line : line.slice(0, colon);
      const v = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
      if (field === 'data') data.push(v);
      else if (field === 'id') id = v;
      else if (field === 'event') event = v;
    }
  }
}
