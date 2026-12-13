import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearToken, setToken, stream } from '../../index';
import type { ApiError, AuthConfig, StreamEvent } from '../../index';

const config: AuthConfig = { apiBaseUrl: 'https://abc123.ulabase.app' };

/** A response whose body yields the given chunks, then stays open until aborted. */
function sse(chunks: string[], { end = false } = {}): (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> {
  return async (_input, init) => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const c of chunks) controller.enqueue(new TextEncoder().encode(c));
        if (end) controller.close();
        init?.signal?.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')));
      },
    });
    return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  };
}

const settle = () => new Promise(r => setTimeout(r, 20));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  clearToken();
});

describe('stream', () => {
  it('S1 parses events, JSON data, ids and names, and skips the keep-alive comments', async () => {
    vi.stubGlobal('fetch', vi.fn(sse([
      ': ping\n\n',
      'id: 1\nevent: change\ndata: {"fullDocument":{"n":1}}\n\n',
      'data: line one\ndata: line two\n\n',
    ])));
    const events: StreamEvent[] = [];
    const close = stream(config, '/coll/_streams/all', { onEvent: e => events.push(e) });
    await settle();
    close();
    expect(events).toEqual([
      { id: '1', event: 'change', data: { fullDocument: { n: 1 } } },
      { id: '1', data: 'line one\nline two' },
    ]);
  });

  it('S2 joins an event split across chunks, and a \\r\\n split in two', async () => {
    vi.stubGlobal('fetch', vi.fn(sse(['data: {"a"', ':1}\r', '\n\r\n'])));
    const events: StreamEvent[] = [];
    const close = stream(config, '/coll/_streams/all', { onEvent: e => events.push(e) });
    await settle();
    close();
    expect(events).toEqual([{ data: { a: 1 } }]);
  });

  it('S3 sends the session and asks for an event stream, with fetch and never the transport', async () => {
    setToken('tok');
    const fetchMock = vi.fn(sse([]));
    vi.stubGlobal('fetch', fetchMock);
    const transport = vi.fn();
    const close = stream({ ...config, transport }, '/coll/_streams/all', { onEvent: () => undefined });
    await settle();
    close();
    expect(transport).not.toHaveBeenCalled();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://abc123.ulabase.app/coll/_streams/all');
    const headers = new Headers(init.headers);
    expect(headers.get('Authorization')).toBe('Bearer tok');
    expect(headers.get('Accept')).toBe('text/event-stream');
  });

  it('S4 stops on a 403, which waiting does not cure, and reports it', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ message: 'Cannot open change stream: not allowed' }), { status: 403 }));
    vi.stubGlobal('fetch', fetchMock);
    const errors: [ApiError, boolean][] = [];
    stream(config, '/coll/_streams/live', { onEvent: () => undefined, onError: (e, r) => errors.push([e, r]) });
    await settle();
    expect(errors).toEqual([[{ status: 403, message: 'Cannot open change stream: not allowed' }, false]]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('S5 opens again after the connection drops, and says so with onOpen', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(sse(['data: 1\n\n'], { end: true }));
    vi.stubGlobal('fetch', fetchMock);
    const onOpen = vi.fn();
    const retrying: boolean[] = [];
    const close = stream(config, '/coll/_streams/all', { onEvent: () => undefined, onOpen, onError: (_e, r) => retrying.push(r) });
    await vi.advanceTimersByTimeAsync(10);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(retrying).toEqual([true]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(onOpen).toHaveBeenCalledTimes(2);
    close();
  });

  it('S6 closes: no event and no attempt after close()', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(sse([], { end: true }));
    vi.stubGlobal('fetch', fetchMock);
    const close = stream(config, '/coll/_streams/all', { onEvent: () => undefined });
    await vi.advanceTimersByTimeAsync(10);
    close();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
