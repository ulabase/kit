import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  TOKEN_VAR,
  clearSession,
  maskToken,
  readSession,
  readTokens,
  resolveToken,
  sessionPath,
  tokensFor,
  withToken,
  writeSession,
  writeTokens,
  type TokenStore,
} from '../../session.js';

// Every test drives a throwaway XDG_CONFIG_HOME, so nothing here can read or
// write the session of whoever is running the suite.
let home: string;
let env: NodeJS.ProcessEnv;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ulabase-session-'));
  env = { XDG_CONFIG_HOME: home };
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

describe('sessionPath', () => {
  it('lives under XDG_CONFIG_HOME when it is set', () => {
    expect(sessionPath(env)).toBe(join(home, 'ulabase', 'session.json'));
  });

  it('falls back to ~/.config', () => {
    expect(sessionPath({})).toMatch(/[/\\]\.config[/\\]ulabase[/\\]session\.json$/);
  });
});

describe('writeSession', () => {
  it('round-trips', () => {
    writeSession({ token: 'ula_live_abc', api: 'https://api.ulabase.com' }, env);
    expect(readSession(env)).toEqual({
      token: 'ula_live_abc',
      api: 'https://api.ulabase.com',
    });
  });

  it('is readable only by its owner', () => {
    const path = writeSession({ token: 'ula_live_abc', api: 'https://x.ulabase.com' }, env);
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  it('tightens the mode of a file that already existed', () => {
    // writeFileSync's `mode` applies only when it creates the file, so a
    // session written before this rule existed would keep its old permissions.
    const path = sessionPath(env);
    mkdirSync(join(home, 'ulabase'), { recursive: true });
    writeFileSync(path, '{}', { mode: 0o644 });

    writeSession({ token: 't', api: 'https://x.ulabase.com' }, env);
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });
});

describe('readSession', () => {
  it('reads a missing file as absent', () => {
    expect(readSession(env)).toBeNull();
  });

  it('reads a corrupt file as absent rather than throwing', () => {
    // The cure is `ulabase login`; refusing to run until the user finds a file they
    // have never heard of helps nobody.
    mkdirSync(join(home, 'ulabase'), { recursive: true });
    writeFileSync(sessionPath(env), 'not json at all');
    expect(readSession(env)).toBeNull();
  });

  it('reads a file missing either field as absent', () => {
    mkdirSync(join(home, 'ulabase'), { recursive: true });
    writeFileSync(sessionPath(env), JSON.stringify({ token: 'ula_live_abc' }));
    expect(readSession(env)).toBeNull();
  });
});

describe('resolveToken', () => {
  it('is null when there is neither a variable nor a file', () => {
    expect(resolveToken(env)).toBeNull();
  });

  it('reads the stored session', () => {
    writeSession({ token: 'ula_live_stored', api: 'https://api.ulabase.com' }, env);
    expect(resolveToken(env)).toEqual({
      token: 'ula_live_stored',
      source: 'file',
      api: 'https://api.ulabase.com',
    });
  });

  it('lets the environment win over the stored session, always', () => {
    // The property that matters: a CI run must never silently fall back to a
    // session left on a shared runner, nor the reverse.
    writeSession({ token: 'ula_live_stored', api: 'https://api.ulabase.com' }, env);
    const resolved = resolveToken({ ...env, [TOKEN_VAR]: 'ula_live_from_ci' });

    expect(resolved).toEqual({ token: 'ula_live_from_ci', source: 'env' });
  });

  it('ignores an empty variable, which is how an unset CI secret arrives', () => {
    writeSession({ token: 'ula_live_stored', api: 'https://api.ulabase.com' }, env);
    expect(resolveToken({ ...env, [TOKEN_VAR]: '  ' })?.source).toBe('file');
  });

  it('trims the variable, because a secret store pastes a trailing newline', () => {
    expect(resolveToken({ ...env, [TOKEN_VAR]: 'ula_live_x\n' })?.token).toBe('ula_live_x');
  });
});

describe('clearSession', () => {
  it('removes the file and says it did', () => {
    const path = writeSession({ token: 't', api: 'https://x.ulabase.com' }, env);
    expect(clearSession(env)).toBe(true);
    expect(() => readFileSync(path)).toThrow();
    expect(readSession(env)).toBeNull();
  });

  it('says so when there was nothing to remove', () => {
    expect(clearSession(env)).toBe(false);
  });
});

describe('more stored tokens (ulabase#24)', () => {
  const api = 'https://api.ulabase.com';

  it('reads a session of an earlier version as one token with no scope', () => {
    mkdirSync(join(home, 'ulabase'), { recursive: true });
    writeFileSync(sessionPath(env), JSON.stringify({ token: 'ula_old', api }));
    expect(readTokens(env)).toEqual({ api, tokens: [{ token: 'ula_old' }] });
    expect(readSession(env)).toEqual({ token: 'ula_old', api });
  });

  it('round-trips the tokens with their scopes, readable only by their owner', () => {
    const store: TokenStore = { api, tokens: [{ token: 'a', scope: 'all' }, { token: 'b', scope: ['2000c9'] }] };
    const path = writeTokens(store, env);
    expect(readTokens(env)).toEqual(store);
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  it('adds a token, or updates the scope of one stored already; another admin node starts over', () => {
    const one = withToken(null, api, { token: 'a', scope: 'all' });
    const two = withToken(one, api, { token: 'b', scope: ['c0ffee'] });
    expect(two.tokens.map(t => t.token)).toEqual(['a', 'b']);
    expect(withToken(two, api, { token: 'a', scope: ['c0ffee'] }).tokens).toEqual([
      { token: 'b', scope: ['c0ffee'] },
      { token: 'a', scope: ['c0ffee'] },
    ]);
    expect(withToken(two, 'https://api.ulabase.dev', { token: 'c' })).toEqual({
      api: 'https://api.ulabase.dev',
      tokens: [{ token: 'c' }],
    });
  });

  it('offers the tokens for a service, the most specific first, never one limited to others', () => {
    const store: TokenStore = {
      api,
      tokens: [
        { token: 'all', scope: 'all' },
        { token: 'two', scope: ['c0ffee', '2000c9'] },
        { token: 'prod', scope: ['2000c9'] },
        { token: 'dev', scope: ['c0ffee'] },
        { token: 'old' },
      ],
    };
    expect(tokensFor(store, '2000c9').map(t => t.token)).toEqual(['prod', 'two', 'all', 'old']);
    expect(tokensFor(store, 'c0ffee').map(t => t.token)).toEqual(['dev', 'two', 'all', 'old']);
    expect(tokensFor(store, 'beef00').map(t => t.token)).toEqual(['all', 'old']);
  });

  it('a token limited to the only service and one with no limit: the limited one first', () => {
    const store: TokenStore = { api, tokens: [{ token: 'all', scope: 'all' }, { token: 'one', scope: ['c0ffee'] }] };
    expect(tokensFor(store, 'c0ffee').map(t => t.token)).toEqual(['one', 'all']);
  });

  it('shows a token masked', () => {
    expect(maskToken('ula_live_0123456789abcdef')).toBe('ula_li…cdef');
    expect(maskToken('short')).toBe('sh…');
  });
});
