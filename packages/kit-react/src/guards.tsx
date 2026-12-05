import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { rememberReturnUrl } from '@ulabase/kit';
import { useAuth } from './context.js';

export interface GuardProps {
  children: ReactNode;
  /** Rendered while the initial session check is in flight. Defaults to `null`. */
  fallback?: ReactNode;
}

/**
 * Wraps a protected route. Renders `children` when authenticated, otherwise
 * redirects to `/auth/login`, remembering the address for `takeReturnUrl()` after the sign-in. While the initial session check is still running
 * it renders `fallback` (default `null`) rather than redirecting, so a reload
 * on a protected page doesn't flash the login screen.
 *
 * ```tsx
 * <Route element={<AuthGuard><Shell /></AuthGuard>}>
 *   <Route path="/app" element={<Dashboard />} />
 * </Route>
 * ```
 */
export function AuthGuard({ children, fallback = null }: GuardProps): ReactNode {
  const { isAuthenticated, initializing, unavailable, sessionExpired } = useAuth();
  const location = useLocation();
  if (initializing) return fallback;
  // the service did not answer (429, 5xx, no response): the user is still signed in, so they
  // stay here, and the page says so from `unavailable` (#23)
  if (!isAuthenticated && unavailable) return fallback;
  if (!isAuthenticated) {
    // the address for `takeReturnUrl()` after the sign-in
    rememberReturnUrl(location.pathname + location.search + location.hash);
    return <Navigate to={sessionExpired ? '/auth/login?error=session_expired' : '/auth/login'} replace />;
  }
  return children;
}

/**
 * Wraps a public-only route (login, signup). Redirects an already-authenticated
 * user into the app (`/`); otherwise renders `children`.
 *
 * The invitation page must stay outside both guards, on both of its paths:
 * `/auth/activate` (where the service's invitation email links a new user) and
 * `/invitations/accept` (an existing one). It has to work for signed-out
 * invitees, signed-in users, and people without an account.
 */
export function PublicGuard({ children, fallback = null }: GuardProps): ReactNode {
  const { isAuthenticated, initializing } = useAuth();
  if (initializing) return fallback;
  if (isAuthenticated) return <Navigate to="/" replace />;
  return children;
}
