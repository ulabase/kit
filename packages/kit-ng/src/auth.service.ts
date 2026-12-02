import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Observable, catchError, finalize, from, map, of, switchMap, tap, throwError } from 'rxjs';
import type { UserInfo, TeamMembership, TeamMember, PendingInvitation, AuthConfig, LoginMode, StreamEvent, StreamOptions, ApiError } from '@ulabase/kit';
import * as kit from '@ulabase/kit';
import { RH_AUTH_CONFIG, RH_RETRY } from './tokens.js';

/** A failure that says nothing about the session: rate limited, the service down, no response. */
export function isTemporaryFailure(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  return status === 429 || status === 0 || (status ?? 0) >= 500;
}

@Injectable({ providedIn: 'root' })
export class RhAuthService {
  private readonly config: AuthConfig = inject(RH_AUTH_CONFIG);

  private readonly _user = signal<UserInfo | null>(null);
  private readonly _teams = signal<TeamMembership[]>([]);

  readonly user = this._user.asReadonly();
  readonly teams = this._teams.asReadonly();
  readonly isAuthenticated = computed(() => this._user() !== null);
  readonly hasMultipleTeams = computed(() => this._teams().length > 1);

  /**
   * The wait of the session check before its next attempt, after a 429, a 5xx or no response;
   * `null` when it is not waiting. `until` is a timestamp, for "Trying again in N s".
   */
  readonly retrying = inject(RH_RETRY).asReadonly();

  private readonly _checking = signal(false);
  /** True while {@link checkSession} runs: a page can show a quiet loading line. */
  readonly checking = this._checking.asReadonly();

  private readonly _unavailable = signal<ApiError | null>(null);
  /**
   * The last failure of the session check when it gave up on a temporary failure (429, 5xx, no
   * response); `null` otherwise. The token is kept: the user is still signed in, the service did
   * not answer. A page shows "try again" instead of the sign-in page.
   */
  readonly unavailable = this._unavailable.asReadonly();

  private readonly router = inject(Router, { optional: true });

  constructor() {
    // The session ended on its own (the token expired, found on a request or when the tab woke
    // up): the user goes, and a page that was showing their data goes to the sign-in page, which
    // reads ?error=session_expired. A session that was never restored has nothing to leave.
    const stop = kit.onSessionExpired(() => {
      const wasSignedIn = this.isAuthenticated();
      this._user.set(null);
      this._teams.set([]);
      if (wasSignedIn) void this.router?.navigate(['/auth/login'], { queryParams: { error: 'session_expired' } });
    });
    inject(DestroyRef).onDestroy(() => stop?.());
  }

  /**
   * Check the current session state.
   *
   * Reads the token from localStorage — if present and not expired,
   * returns user info from the server. Otherwise returns null.
   */
  checkSession(): Observable<UserInfo | null> {
    // If no valid token in localStorage, we're logged out — no HTTP call needed
    if (!kit.getToken()) {
      this._user.set(null);
      this._teams.set([]);
      return of(null);
    }

    this._checking.set(true);
    return from(kit.checkSession(this.config)).pipe(
      tap({
        next: () => this._unavailable.set(null),
        error: err => this._unavailable.set(isTemporaryFailure(err) ? (err as ApiError) : null),
      }),
      finalize(() => this._checking.set(false)),
      tap(u => {
        this._user.set(u);
        if (!u) {
          this._teams.set([]);
        }
      }),
      switchMap(u =>
        u === null
          ? of([])
          : from(kit.getTeams(this.config)).pipe(catchError(() => of([])))
      ),
      tap(ts => this._teams.set(ts)),
      map(() => this._user())
    );
  }

  register(payload: {
    email: string;
    password: string;
    teamName: string;
    firstName: string;
    lastName: string;
    locale?: string;
    [key: string]: unknown;
  }): Observable<void> {
    return from(kit.register(this.config, payload));
  }

  verify(email: string, token: string, delivery: 'cookie' | 'fragment' = 'fragment'): Observable<string> {
    return from(kit.verify(this.config, email, token, delivery));
  }

  login(email: string, password: string, mode: LoginMode = 'bearer'): Observable<UserInfo> {
    return from(kit.login(this.config, email, password, mode)).pipe(
      tap(u => this._user.set(u)),
      switchMap(u =>
        from(kit.getTeams(this.config)).pipe(
          catchError(() => of([])),
          tap(ts => this._teams.set(ts)),
          map(() => u)
        )
      )
    );
  }

  logout(mode: LoginMode = 'bearer'): Observable<void> {
    return from(kit.logout(this.config, mode)).pipe(
      tap(() => {
        this._user.set(null);
        this._teams.set([]);
      })
    );
  }

  invite(email: string, role: 'owner' | 'member', locale?: string, appRoles?: string[]): Observable<void> {
    return from(kit.invite(this.config, email, role, locale, appRoles));
  }

  getInvitation(email: string, token: string) {
    return from(kit.getInvitation(this.config, email, token));
  }

  activate(payload: { email: string; token: string; password: string }, mode: LoginMode = 'bearer'): Observable<void> {
    return from(kit.activate(this.config, payload, mode)).pipe(map(() => undefined));
  }

  acceptInvite(token: string): Observable<void> {
    return from(kit.acceptInvite(this.config, token)).pipe(
      switchMap(() =>
        from(kit.getTeams(this.config)).pipe(
          catchError(() => of([])),
          tap(ts => this._teams.set(ts))
        )
      ),
      map(() => undefined)
    );
  }

  resendInvite(email: string, locale?: string): Observable<void> {
    return from(kit.resendInvite(this.config, email, locale));
  }

  listInvitations(): Observable<PendingInvitation[]> {
    return from(kit.listInvitations(this.config));
  }

  loadTeams(): Observable<TeamMembership[]> {
    return from(kit.getTeams(this.config)).pipe(
      tap(ts => this._teams.set(ts))
    );
  }

  switchTeam(teamId: { $oid: string }, mode: LoginMode = 'bearer'): Observable<void> {
    return from(kit.switchTeam(this.config, teamId, mode)).pipe(
      switchMap(() => this.checkSession()),
      map(() => undefined)
    );
  }

  clearSession(): void {
    kit.clearToken();
    kit.cancelRefresh();
    this._user.set(null);
    this._teams.set([]);
  }

  forgotPassword(email: string, locale?: string): Observable<void> {
    return from(kit.forgotPassword(this.config, email, locale));
  }

  resetPassword(payload: { email: string; token: string; password: string }, mode: LoginMode = 'bearer'): Observable<void> {
    return from(kit.resetPassword(this.config, payload, mode)).pipe(map(() => undefined));
  }

  // ── Team members ─────────────────────────────────────────────────────────

  listTeamMembers(): Observable<TeamMember[]> {
    return from(kit.listTeamMembers(this.config));
  }

  removeMember(email: string): Observable<void> {
    return from(kit.removeMember(this.config, email));
  }

  updateMemberRole(email: string, role: 'owner' | 'member'): Observable<void> {
    return from(kit.updateMemberRole(this.config, email, role));
  }

  updateMemberAppRoles(email: string, appRoles: string[]): Observable<void> {
    return from(kit.updateMemberAppRoles(this.config, email, appRoles));
  }

  // ── Team lifecycle ───────────────────────────────────────────────────────

  createTeam(teamName: string): Observable<TeamMembership> {
    return from(kit.createTeam(this.config, teamName));
  }

  updateTeam(updates: { name?: string; description?: string }): Observable<void> {
    return from(kit.updateTeam(this.config, updates));
  }

  deleteTeam(): Observable<void> {
    return from(kit.deleteTeam(this.config));
  }

  // ── Profile & password ──────────────────────────────────────────────────

  updateProfile(updates: { firstName?: string; lastName?: string; locale?: string }): Observable<void> {
    return from(kit.updateProfile(this.config, updates)).pipe(
      switchMap(() => this.checkSession()),
      map(() => undefined)
    );
  }

  changePassword(currentPassword: string, newPassword: string): Observable<void> {
    return from(kit.changePassword(this.config, currentPassword, newPassword));
  }

  updateUser(email: string, updates: Record<string, unknown>): Observable<void> {
    return from(kit.updateUser(this.config, email, updates));
  }

  // ── Consents ────────────────────────────────────────────────────────────

  /**
   * Record the signed-in user's acceptance of the application's consents,
   * renew the token so the guard sees it, and update the `user` signal.
   */
  acceptConsents(body?: Record<string, unknown>, mode: LoginMode = 'bearer'): Observable<UserInfo> {
    // The user document may be missing precisely because the rule is blocking
    // `/users/me` — the case this call exists to get out of. The token still
    // says who they are.
    const userId = this._user()?._id ?? (kit.getTokenClaims()?.['sub'] as string | undefined);
    if (!userId) {
      return throwError(() => ({ status: 0, message: 'acceptConsents requires a signed-in user' }));
    }
    return from(kit.acceptConsents(this.config, userId, body, mode)).pipe(
      tap(u => this._user.set(u))
    );
  }

  /** Force a new token, carrying the user document as it is now. */
  renewToken(mode: LoginMode = 'bearer'): Observable<string | null> {
    return from(kit.renewToken(this.config, mode));
  }

  /**
   * An authenticated `fetch` against the service, returned as an Observable.
   *
   * The Angular counterpart of React's `auth.api()` — the bearer token is
   * attached automatically, and the request goes through the Angular
   * interceptor chain (when `httpClientTransport` is configured).
   *
   * ```ts
   * this.auth.api('/demo').pipe(
   *   switchMap(res => res.json()),
   * ).subscribe(data => console.log(data));
   * ```
   *
   * For a POST:
   * ```ts
   * this.auth.api('/demo', {
   *   method: 'POST',
   *   body: JSON.stringify({ name: 'hello' }),
   * }).pipe(switchMap(res => res.json()));
   * ```
   *
   * Rejects with an `ApiError` (`{ status, message }`) on any non-2xx response.
   *
   * Not for a stream of Server-Sent Events: through `HttpClient` the response is handed over
   * only once it has ended, and a stream never ends. Use {@link stream}.
   */
  api(path: string, init?: RequestInit): Observable<Response> {
    return from(kit.apiFetch(this.config, path, init));
  }

  /**
   * The events of a Server-Sent Events stream, such as a change stream
   * (`/<collection>/_streams/<uri>`), with the session applied. It reads with `fetch`, never
   * through `HttpClient`, and opens the stream again after it drops; unsubscribing closes it.
   *
   * The Observable errors only when the stream stops for good, on a `4xx` such as an expired
   * session or a refused permission. `onOpen` is called at the start and after each reopening,
   * the moment to read again what may have changed while the stream was down.
   *
   * ```ts
   * this.auth.stream('/orders/_streams/mine').subscribe(e => this.reload());
   * ```
   */
  stream(path: string, options?: StreamOptions & { onOpen?: () => void }): Observable<StreamEvent> {
    return new Observable<StreamEvent>(subscriber =>
      kit.stream(
        this.config,
        path,
        {
          onEvent: e => subscriber.next(e),
          onOpen: options?.onOpen,
          onError: (err, retrying) => {
            if (!retrying) subscriber.error(err);
          },
        },
        options,
      ),
    );
  }
}
