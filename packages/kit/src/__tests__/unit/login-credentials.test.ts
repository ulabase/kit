import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearToken, login } from '../../index';
import type { AuthConfig } from '../../types';

const apiBaseUrl = 'https://abc123.ulabase.app';
const inAnHour = Math.floor(Date.now() / 1000) + 3600;

/** A JWT with the given payload. Unsigned — nothing here verifies it. */
function jwt(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b64({ alg: 'none' })}.${b64(payload)}.sig`;
}

/** A service that accepts any login, and keeps the Basic header it was sent. */
function service(email: string) {
  const seen: string[] = [];
  const transport = vi.fn(async (_url: string, init?: RequestInit) => {
    const authorization = new Headers(init?.headers).get('Authorization') ?? '';
    if (authorization.startsWith('Basic ')) {
      seen.push(authorization.slice('Basic '.length));
      return new Response(null, { status: 200, headers: { 'Auth-Token': jwt({ sub: email, exp: inAnHour }) } });
    }
    return new Response(JSON.stringify({ _id: email, roles: ['user'] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  return { transport, seen };
}

/** What the service reads in the header: base64, then UTF-8. */
const decoded = (credentials: string) => Buffer.from(credentials, 'base64').toString('utf8');

afterEach(() => clearToken());

describe('login credentials (kit#32)', () => {
  for (const password of ['plain-Passw0rd', 'pass€word', 'пароль', 'κωδικός', 'correct 🐴 battery']) {
    for (const mode of ['bearer', 'cookie'] as const) {
      it(`sends "${password}" as UTF-8, ${mode}`, async () => {
        const email = 'someone@example.com';
        const { transport, seen } = service(email);
        const config: AuthConfig = { apiBaseUrl, transport };

        const user = await login(config, email, password, mode);

        expect(user._id).toBe(email);
        expect(seen).toHaveLength(1);
        expect(decoded(seen[0])).toBe(`${email}:${password}`);
      });
    }
  }

  it('keeps a Latin-1 password as it was sent before', async () => {
    const { transport, seen } = service('a@example.com');
    await login({ apiBaseUrl, transport }, 'a@example.com', 'abc123');
    expect(seen[0]).toBe(btoa('a@example.com:abc123'));
  });
});
