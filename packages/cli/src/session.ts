import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/**
 * The stored session: a personal access token and the admin node it was
 * verified against. The first of the stored tokens, for the callers that know one only.
 *
 * The admin node is stored with the token because they belong together. A token
 * issued by `api.ulabase.com` means nothing to any other node, so a
 * session that remembered only the token would happily send a production
 * credential at whatever `--api` came next.
 */
export interface Session {
  token: string;
  api: string;
}

/**
 * What a token may act on, as the admin node says it (`GET /srvs-mgmt/_token`): every service of
 * its account, or the services it is limited to. Absent when it could not be asked (a token
 * stored by an earlier version, or an admin node without the endpoint): such a token is tried.
 */
export type TokenScope = 'all' | string[];

/** A stored token, with its scope. */
export interface StoredToken {
  token: string;
  scope?: TokenScope;
}

/**
 * The stored tokens: more than one, since a token may be limited to some services and whoever
 * works on more services then has more tokens (ulabase#24). All for one admin node.
 */
export interface TokenStore {
  api: string;
  tokens: StoredToken[];
}

/** Where a token came from. The two are never mixed — see {@link resolveToken}. */
export type TokenSource = 'env' | 'file';

export interface ResolvedToken {
  token: string;
  source: TokenSource;
  /** The admin node the stored token was verified against; absent for `env`. */
  api?: string;
}

export const TOKEN_VAR = 'ULABASE_TOKEN';

/**
 * `~/.config/ulabase/session.json`, or under `XDG_CONFIG_HOME` when set.
 *
 * Not in the project directory, and deliberately: a credential in a working
 * tree is a credential one `git add -A` away from a public repository.
 */
export function sessionPath(env: NodeJS.ProcessEnv = process.env): string {
  const base = env['XDG_CONFIG_HOME'] ?? join(homedir(), '.config');
  return join(base, 'ulabase', 'session.json');
}

/**
 * The stored tokens, or `null` when there are none.
 *
 * A file that cannot be parsed reads as absent rather than as an error: the
 * cure for a corrupt session is `ulabase login`, and refusing to run until the
 * user finds and deletes a file they have never heard of helps nobody. A file of
 * an earlier version, one `token`, reads as a store of that token with no scope.
 */
export function readTokens(env: NodeJS.ProcessEnv = process.env): TokenStore | null {
  const path = sessionPath(env);
  if (!existsSync(path)) return null;

  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { api?: unknown; token?: unknown; tokens?: unknown };
    if (typeof parsed.api !== 'string') return null;
    if (Array.isArray(parsed.tokens)) {
      const tokens = parsed.tokens
        .filter((t): t is StoredToken => typeof t?.token === 'string')
        .map(t => (isScope(t.scope) ? { token: t.token, scope: t.scope } : { token: t.token }));
      return tokens.length ? { api: parsed.api, tokens } : null;
    }
    if (typeof parsed.token === 'string') return { api: parsed.api, tokens: [{ token: parsed.token }] };
    return null;
  } catch {
    return null;
  }
}

function isScope(v: unknown): v is TokenScope {
  return v === 'all' || (Array.isArray(v) && v.every(x => typeof x === 'string'));
}

/** The stored session, or `null` when there is none: the first of the stored tokens. */
export function readSession(env: NodeJS.ProcessEnv = process.env): Session | null {
  const store = readTokens(env);
  return store ? { token: store.tokens[0]!.token, api: store.api } : null;
}

/**
 * Store the session, readable only by its owner.
 *
 * The mode is set on the directory as well as on the file, and `chmod` runs
 * even when the file already existed — `writeFileSync`'s mode applies only when
 * it creates the file, so a session written before this rule existed would keep
 * whatever permissions it had.
 *
 * @returns the path written, for the message that says where it went
 */
export function writeSession(session: Session, env: NodeJS.ProcessEnv = process.env): string {
  return writeTokens({ api: session.api, tokens: [{ token: session.token }] }, env);
}

/** Store the tokens, readable only by their owner, as {@link writeSession} does. */
export function writeTokens(store: TokenStore, env: NodeJS.ProcessEnv = process.env): string {
  const path = sessionPath(env);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, `${JSON.stringify(store, null, 2)}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
  return path;
}

/**
 * A token added to the store, or its scope updated when it is there already. A store for
 * another admin node is replaced: its tokens mean nothing to this one.
 */
export function withToken(store: TokenStore | null, api: string, token: StoredToken): TokenStore {
  const kept = store && store.api === api ? store.tokens.filter(t => t.token !== token.token) : [];
  return { api, tokens: [...kept, token] };
}

/**
 * The tokens to try for a service, best first: those limited to it, the narrowest scope first;
 * then those with no limit; then those whose scope is unknown. A token limited to other
 * services is never offered.
 */
export function tokensFor(store: TokenStore, srvId: string): StoredToken[] {
  const limited = store.tokens
    .filter(t => Array.isArray(t.scope) && t.scope.includes(srvId))
    .sort((a, b) => (a.scope as string[]).length - (b.scope as string[]).length);
  const all = store.tokens.filter(t => t.scope === 'all');
  const unknown = store.tokens.filter(t => t.scope === undefined);
  return [...limited, ...all, ...unknown];
}

/**
 * A token as it may be shown: its first characters and its last four, enough to tell two stored
 * tokens apart and never enough to use one. A short string shows no end at all.
 */
export function maskToken(token: string): string {
  return token.length >= 20 ? `${token.slice(0, 6)}…${token.slice(-4)}` : `${token.slice(0, 2)}…`;
}

/** Remove the stored session. Returns whether there was one to remove. */
export function clearSession(env: NodeJS.ProcessEnv = process.env): boolean {
  const path = sessionPath(env);
  if (!existsSync(path)) return false;
  rmSync(path);
  return true;
}

/**
 * The token to authenticate with, and where it came from.
 *
 * **The environment wins over the stored file, always.** A pipeline has no
 * `ulabase login` step, so a CI run must never quietly fall back to a session left
 * behind on a shared runner; and on a developer's machine, an environment
 * variable set on purpose must not be shadowed by a login from last month.
 * Precedence in one direction, with no condition attached to it, is the only
 * version of this that is predictable.
 */
export function resolveToken(env: NodeJS.ProcessEnv = process.env): ResolvedToken | null {
  const fromEnv = env[TOKEN_VAR];
  if (fromEnv !== undefined && fromEnv.trim() !== '') {
    return { token: fromEnv.trim(), source: 'env' };
  }

  const stored = readSession(env);
  if (stored) {
    return { token: stored.token, source: 'file', api: stored.api };
  }

  return null;
}
