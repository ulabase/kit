/**
 * The services of the user, and the connection to one.
 *
 * It uses the tokens that `ulabase login` stored on this machine,
 * or the one in `ULABASE_TOKEN`. A token may reach every service of the user or only some, so there
 * may be several, and more than one for the same service. All are asked, and a service is opened with
 * the narrowest one that reaches it.
 */
import { createAdminClient, type AdminClient } from '../admin.js';
import { sortServices, type ListedService } from '../services.js';
import { TOKEN_VAR, readTokens } from '../session.js';
import { getTokenExpiry } from '@ulabase/kit';
import type { AuthConfig } from '@ulabase/kit';
import { CliError } from './app.js';
import { isApiError } from './api.js';

/** What is used here of a token: the services it reaches, and the way into one. */
export type Access = Pick<AdminClient, 'listServices' | 'serviceToken' | 'fetch'>;

export interface Service extends ListedService {
  /** The tokens that reach it, the one that reaches the fewest services first. */
  access: Access[];
}

const LOGIN = 'Run: ulabase login --new-token';

/** One for each token of the user, on an admin node. Says how to log in when there is none. */
export function storedAccess(api: string): Access[] {
  const store = readTokens();
  const fromEnv = process.env[TOKEN_VAR]?.trim();
  // as the other commands do: the token of the environment is used alone
  const tokens = fromEnv ? [fromEnv] : (store?.tokens.map(t => t.token) ?? []);
  if (tokens.length === 0) throw new CliError(`You are not logged in to Ulabase. ${LOGIN}`);
  // a token sent to another admin node would be a credential given away
  if (!fromEnv && store && store.api !== api) {
    throw new CliError(`Your stored tokens are for ${store.api}, not ${api}.\nRun \`ulabase login --api ${api}\`, or set ${TOKEN_VAR}.`);
  }
  return tokens.map(token => {
    const admin = createAdminClient({ apiBaseUrl: api });
    admin.useToken(token);
    return admin;
  });
}

const isRefusal = (err: unknown) => isApiError(err) && (err.status === 401 || err.status === 403);

/**
 * Every service the tokens reach, once each. A token that no longer works is left out, and counted;
 * it is a failure only when none works.
 */
export async function listServices(tokens: Access[]): Promise<{ services: Service[]; refused: number }> {
  const answers = await Promise.all(
    tokens.map(async access => {
      try {
        return { access, services: await access.listServices() };
      } catch (err) {
        if (isRefusal(err)) return null;
        throw err;
      }
    })
  );
  const working = answers.filter(answer => answer !== null).sort((a, b) => a.services.length - b.services.length);
  if (working.length === 0) throw new CliError(`Ulabase does not accept your tokens: they expired or were revoked. ${LOGIN}`);

  const found = new Map<string, Service>();
  for (const { access, services } of working) {
    for (const service of services) {
      const known = found.get(service._id);
      if (known) known.access.push(access);
      else found.set(service._id, { ...service, access: [access] });
    }
  }
  return { services: sortServices([...found.values()]) as Service[], refused: answers.length - working.length };
}

/** How long before its end a token of a service is replaced. */
const MARGIN = 60_000;

/**
 * Opens a service. Returns the Kit's configuration for it: pass it to `apiFetch` or to any function
 * of `@ulabase/kit`.
 *
 * Ulabase gives a token of administrator for the service, which lasts minutes: it is kept in memory
 * only, and asked again before it ends. Nothing is installed or changed on the service.
 */
export async function connect(service: Service): Promise<AuthConfig> {
  if (service.plan === 'dedicated') {
    throw new CliError('An Enterprise service has more than one database: ulabase data does not open it.');
  }

  async function open() {
    for (const access of service.access) {
      try {
        const { token, url } = await access.serviceToken(service._id);
        return { token, url, until: getTokenExpiry(token) ?? Date.now() + 10 * 60_000 };
      } catch (err) {
        // another token may still reach it
        if (!isRefusal(err)) throw err;
      }
    }
    throw new CliError(`None of your tokens opens the service ${service._id} any more. ${LOGIN}`);
  }

  let current = await open();
  let renewing: Promise<void> | null = null;
  const config: AuthConfig = {
    apiBaseUrl: current.url.replace(/\/+$/, ''),
    async getToken() {
      if (Date.now() > current.until - MARGIN) {
        // two requests at once wait for the same token
        renewing ??= open()
          .then(next => void (current = next))
          .finally(() => (renewing = null));
        await renewing;
      }
      return current.token;
    },
    // without a listener the Kit logs each failure to the console; here the app reports it
    onError: () => {},
  };
  accessOf.set(config, service.access);
  return config;
}

/** The tokens behind the configuration of a service, to ask Ulabase something about it. */
const accessOf = new WeakMap<AuthConfig, Access[]>();

/**
 * What is wrong with the predicate of a permission, `null` when it is right, and `undefined` when it
 * cannot be known. Ulabase reads it as the service will: the service itself stores a wrong one, and
 * then no request matches it.
 */
export async function checkPredicate(config: AuthConfig, predicate: string): Promise<string | null | undefined> {
  for (const access of accessOf.get(config) ?? []) {
    try {
      const res = await access.fetch('/validate-predicate', { method: 'POST', body: JSON.stringify({ predicate }) });
      const { valid, error } = (await res.json()) as { valid?: boolean; error?: string };
      if (valid === true) return null;
      if (valid === false) return error || 'it cannot be read';
    } catch {
      // another token may be accepted; without any, the app says what it can see
    }
  }
  return undefined;
}

/** The service with an id; without one, the only service of the user. */
export function pick(services: Service[], id: string | undefined): Service {
  if (id) {
    const service = services.find(s => s._id === id);
    if (!service) throw new CliError(`None of your tokens reaches a service ${id}. See the ones they reach with: ulabase srv ls`);
    return service;
  }
  if (services.length === 1) return services[0]!;
  throw new CliError(
    services.length === 0
      ? 'You have no service yet. Create one at https://ulabase.com'
      : `Say which service with --srv: ${services.map(s => (s.name ? `${s._id} (${s.name})` : s._id)).join(', ')}.`
  );
}
