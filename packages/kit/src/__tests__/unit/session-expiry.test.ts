// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiFetch, checkSession, clearToken, getToken, onSessionExpired, scheduleRefresh, setToken } from '../../index';
import type { AuthConfig, RetryWait } from '../../types';

const apiBaseUrl = 'https://abc123.ulabase.app';

/** A JWT with the given payload. Unsigned — nothing here verifies it. */
function jwt(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b64({ alg: 'none' })}.${b64(payload)}.sig`;
}

const now = () => Math.floor(Date.now() / 1000);
const me = { _id: 'a@example.com', roles: ['user'] };
const json = (body: unknown, status: number, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

afterEach(() => {
  vi.useRealTimers();
  clearToken();
});

describe('a 401 to an expired token ends the session', () => {
  it('clears the token and tells the listeners', async () => {
    setToken(jwt({ sub: me._id, exp: now() - 60 }));
    const expired = vi.fn();
    const stop = onSessionExpired(expired);
    const config: AuthConfig = { apiBaseUrl, onError: () => {}, transport: async () => json({ message: 'Unauthorized' }, 401) };

    await expect(apiFetch(config, '/things')).rejects.toMatchObject({ status: 401 });

    expect(getToken()).toBeNull();
    expect(expired).toHaveBeenCalledTimes(1);
    stop();
  });

  it('leaves a token still valid alone: that 401 is the caller\'s (a wrong current password)', async () => {
    setToken(jwt({ sub: me._id, exp: now() + 3600 }));
    const expired = vi.fn();
    const stop = onSessionExpired(expired);
    const config: AuthConfig = { apiBaseUrl, onError: () => {}, transport: async () => json({ message: 'Unauthorized' }, 401) };

    await expect(apiFetch(config, '/auth/change-password', { method: 'PATCH' })).rejects.toMatchObject({ status: 401 });

    expect(getToken()).not.toBeNull();
    expect(expired).not.toHaveBeenCalled();
    stop();
  });

  it('leaves a server runtime\'s session alone, whose token comes from its own source', async () => {
    const expired = vi.fn();
    const stop = onSessionExpired(expired);
    const token = jwt({ sub: me._id, exp: now() - 60 });
    const config: AuthConfig = { apiBaseUrl, onError: () => {}, getToken: () => token, transport: async () => json({}, 401) };

    await expect(apiFetch(config, '/things')).rejects.toMatchObject({ status: 401 });

    expect(expired).not.toHaveBeenCalled();
    stop();
  });
});

describe('a page that wakes up', () => {
  it('ends the session when the token expired while it slept', async () => {
    vi.useFakeTimers();
    setToken(jwt({ sub: me._id, exp: now() + 900 }));
    scheduleRefresh({ apiBaseUrl, transport: async () => json({}, 500) });
    const expired = vi.fn();
    const stop = onSessionExpired(expired);

    // the laptop sleeps: the clock moves, the timer does not run
    vi.setSystemTime(Date.now() + 3600_000);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);

    expect(getToken()).toBeNull();
    expect(expired).toHaveBeenCalledTimes(1);
    stop();
  });

  it('renews at once a token past the time of its refresh', async () => {
    vi.useFakeTimers();
    setToken(jwt({ sub: me._id, exp: now() + 900 }));
    const renewed = jwt({ sub: me._id, exp: now() + 2700 });
    const transport = vi.fn(async () => new Response('{}', { status: 200, headers: { 'Auth-Token': renewed } }));
    scheduleRefresh({ apiBaseUrl, transport });

    // past 80% of the lifetime, not yet expired; the timer has not fired
    vi.setSystemTime(Date.now() + 800_000);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);

    expect(transport).toHaveBeenCalledTimes(1);
    expect(getToken()).toBe(renewed);
  });
});

describe('a page loaded with a token already stored', () => {
  it('schedules the refresh when checkSession restores the session, so waking up after expiry ends it', async () => {
    vi.useFakeTimers();
    setToken(jwt({ sub: me._id, exp: now() + 900 }));
    const expired = vi.fn();
    const stop = onSessionExpired(expired);

    await expect(checkSession({ apiBaseUrl, transport: async () => json(me, 200) })).resolves.toMatchObject({ _id: me._id });

    vi.setSystemTime(Date.now() + 3600_000);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);

    expect(expired).toHaveBeenCalledTimes(1);
    expect(getToken()).toBeNull();
    stop();
  });
});

describe('checkSession tells when it waits', () => {
  it('calls onRetry before each wait, and with null at the end', async () => {
    vi.useFakeTimers();
    setToken(jwt({ sub: me._id, exp: now() + 3600 }));
    let calls = 0;
    const transport = vi.fn(async () => (++calls <= 2 ? json({ error: 'Rate limit exceeded' }, 429, { 'Retry-After': '5' }) : json(me, 200)));
    const waits: (RetryWait | null)[] = [];
    const config: AuthConfig = { apiBaseUrl, transport, onError: () => {}, onRetry: w => waits.push(w) };

    const pending = checkSession(config);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(pending).resolves.toMatchObject({ _id: me._id });

    expect(waits).toHaveLength(3);
    expect(waits[0]).toMatchObject({ status: 429, attempt: 1, attempts: 4, seconds: 5 });
    expect(waits[1]).toMatchObject({ status: 429, attempt: 2, attempts: 4, seconds: 5 });
    expect(waits[2]).toBeNull();
  });

  it('does not call onRetry when the first attempt answers', async () => {
    setToken(jwt({ sub: me._id, exp: now() + 3600 }));
    const onRetry = vi.fn();
    await checkSession({ apiBaseUrl, transport: async () => json(me, 200), onRetry });
    expect(onRetry).not.toHaveBeenCalled();
  });
});
