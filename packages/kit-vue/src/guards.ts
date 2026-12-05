import { rememberReturnUrl } from '@ulabase/kit';
import { isTemporaryFailure } from './store.js';
import type { NavigationGuard } from 'vue-router';
import type { RhAuthStore } from './store.js';

export interface GuardOptions {
  /** Where `authGuard` redirects an unauthenticated user. Default `/auth/login`. */
  loginPath?: string;
  /** Where `publicGuard` redirects an authenticated user. Default `/`. */
  appPath?: string;
}

export interface RhGuards {
  authGuard: NavigationGuard;
  publicGuard: NavigationGuard;
}

/**
 * Build `vue-router` navigation guards bound to `store`. `createRhAuth` calls
 * this for you and exposes the guards on its return value; use it directly only
 * if you manage the store yourself.
 *
 * `authGuard` redirects to `loginPath` when unauthenticated, remembering the address for
 * `takeReturnUrl()` after the sign-in; `publicGuard`
 * redirects to `appPath` when already authenticated. Both check the in-memory
 * session first and fall back to a `checkSession()` round trip.
 *
 * Leave the invitation page outside both guards, on both of its paths:
 * `/auth/activate` (where the service's invitation email links a new user) and
 * `/invitations/accept` (an existing one). It must work for signed-out invitees,
 * signed-in users, and people without an account.
 */
export function buildGuards(store: RhAuthStore, options: GuardOptions = {}): RhGuards {
  const loginPath = options.loginPath ?? '/auth/login';
  const appPath = options.appPath ?? '/';

  // to the login, remembering the address for `takeReturnUrl()` after the sign-in
  const toLogin = (fullPath: string): string => {
    rememberReturnUrl(fullPath);
    return loginPath;
  };

  const authGuard: NavigationGuard = async to => {
    if (store.isAuthenticated.value) return true;
    try {
      const user = await store.checkSession();
      return user !== null ? true : toLogin(to.fullPath);
    } catch (err) {
      // a service that does not answer (429, 5xx, no response) says nothing about the session:
      // the navigation waits, the user stays signed in, and `store.unavailable` lets the page say
      // so (#23). Any other failure, such as the 451 of a consents gate, is no session.
      return isTemporaryFailure(err) ? false : toLogin(to.fullPath);
    }
  };

  const publicGuard: NavigationGuard = async () => {
    if (!store.isAuthenticated.value) return true;
    const user = await store.checkSession().catch(() => null);
    return user === null ? true : appPath;
  };

  return { authGuard, publicGuard };
}
