import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The environments of an app: each a name tied to a service, kept in `ulabase.json` at the root
 * of the app and committed with it (ulabase#24).
 *
 * ```json
 * { "environments": { "development": "c0ffee", "production": "2000c9" } }
 * ```
 *
 * The id of a service is not a secret: whoever clones the project knows which service is
 * production, and `ulabase setup --env production` finds it with no `--srv`. The file is written
 * by the command, the first time an environment is used with `--srv`; other keys a person adds
 * to it are kept.
 */

/** The file, at the root of the app. */
export const ENVIRONMENTS_FILE = 'ulabase.json';

/** The environments of an app: name to service id. */
export type Environments = Record<string, string>;

/** The environments in the app's folder; none when the file is missing or cannot be read. */
export function readEnvironments(dir: string): Environments {
  const file = join(dir, ENVIRONMENTS_FILE);
  if (!existsSync(file)) return {};
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as { environments?: unknown };
    const envs = parsed.environments;
    if (!envs || typeof envs !== 'object' || Array.isArray(envs)) return {};
    return Object.fromEntries(Object.entries(envs).filter((e): e is [string, string] => typeof e[1] === 'string'));
  } catch {
    return {};
  }
}

/** An environment written into the app's file, the rest of the file kept. */
export function writeEnvironment(dir: string, env: string, srvId: string): void {
  const file = join(dir, ENVIRONMENTS_FILE);
  let doc: Record<string, unknown> = {};
  if (existsSync(file)) {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) doc = parsed as Record<string, unknown>;
    } catch {
      // unreadable: written again from scratch, with the environment
    }
  }
  const current = doc['environments'];
  const envs = current && typeof current === 'object' && !Array.isArray(current) ? (current as Record<string, unknown>) : {};
  doc['environments'] = { ...envs, [env]: srvId };
  writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`);
}

/** What `setup` does with the service and the environment it was given. */
export type Resolution =
  /** set up this service; `write` when the file is to record the environment */
  | { kind: 'run'; srvId: string; write: boolean; note?: string }
  /** stop: nothing is changed */
  | { kind: 'stop'; message: string }
  /** ask on a terminal, before moving an environment to another service; stop without one */
  | { kind: 'ask'; srvId: string; question: string; stopMessage: string };

/**
 * The service a run is for, from `--srv`, `--env` and the app's environments.
 *
 * - No `--srv`: the environment's service, from the file; none there, the command stops.
 * - `--srv` with `--env`: that service, and the environment points at it from now on (said when
 *   it moves).
 * - `--srv` without `--env` (the environment is `development`): recorded when development has no
 *   service yet, or is that one; stopped when the service is another environment's; asked when
 *   development is another service. An environment is never moved silently.
 */
export function resolveService(
  srv: string | undefined,
  env: string,
  envGiven: boolean,
  envs: Environments
): Resolution {
  const current = envs[env];

  if (srv === undefined) {
    if (current) return { kind: 'run', srvId: current, write: false };
    return {
      kind: 'stop',
      message:
        `The environment ${env} has no service in ${ENVIRONMENTS_FILE} yet.\n` +
        `Name it once: ulabase setup --srv <id>${envGiven ? ` --env ${env}` : ''}`,
    };
  }

  if (current === srv) return { kind: 'run', srvId: srv, write: false };

  if (envGiven) {
    return current
      ? { kind: 'run', srvId: srv, write: true, note: `${env} now points at ${srv}, was ${current}.` }
      : { kind: 'run', srvId: srv, write: true };
  }

  const other = Object.entries(envs).find(([name, id]) => id === srv && name !== env)?.[0];
  if (other) {
    return {
      kind: 'stop',
      message: `${srv} is ${other} in ${ENVIRONMENTS_FILE}. Did you mean: ulabase setup --env ${other}\nNothing was changed.`,
    };
  }

  if (current) {
    return {
      kind: 'ask',
      srvId: srv,
      question: `${env} is ${current}. Point it at ${srv}? (y/N) `,
      stopMessage:
        `${env} is ${current} in ${ENVIRONMENTS_FILE}, not ${srv}. To move it: ulabase setup --srv ${srv} --env ${env}\n` +
        'Nothing was changed.',
    };
  }

  return { kind: 'run', srvId: srv, write: true };
}
