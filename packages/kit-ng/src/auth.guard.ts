import { inject } from '@angular/core';
import { Router, type CanActivateFn } from '@angular/router';
import { catchError, map, of, tap } from 'rxjs';
import { RhAuthService, isTemporaryFailure } from './auth.service.js';

export const authGuard: CanActivateFn = () => {
  const auth = inject(RhAuthService);
  const router = inject(Router);

  if (auth.isAuthenticated()) return true;

  return auth.checkSession().pipe(
    map((user): SessionState => (user !== null ? 'in' : 'out')),
    // A check that fails is never a failed navigation: uncaught, the router reported it as an
    // unhandled rejection. A failure that says nothing about the session — a 429, a 5xx, no
    // response after the kit's retries — keeps the user where they are, still signed in, and
    // `auth.unavailable()` lets the page say so (#23). Any other, such as the 451 of a consents
    // gate, is no session, as in the Vue adapter's guards.
    catchError(err => of<SessionState>(isTemporaryFailure(err) ? 'unavailable' : 'out')),
    tap(state => { if (state === 'out') router.navigate(['/auth/login']); }),
    map(state => state === 'in')
  );
};

type SessionState = 'in' | 'out' | 'unavailable';

export const publicGuard: CanActivateFn = () => {
  const auth = inject(RhAuthService);
  const router = inject(Router);

  if (!auth.isAuthenticated()) return true;

  return auth.checkSession().pipe(
    catchError(() => of(null)),
    map(user => user === null),
    tap(isPublic => { if (!isPublic) router.navigate(['/']); })
  );
};
