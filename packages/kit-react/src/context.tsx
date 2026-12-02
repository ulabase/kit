import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import * as kit from '@ulabase/kit';
import type {
  ApiError,
  AuthConfig,
  Invitation,
  RetryWait,
  LoginMode,
  PendingInvitation,
  TeamMember,
  TeamMembership,
  UserInfo,
} from '@ulabase/kit';

/**
 * The reactive auth surface, shared app-wide through {@link RhAuthProvider}.
 *
 * State fields are plain values that trigger a re-render when they change;
 * methods are thin wrappers over `@ulabase/kit` that update that state.
 * This is the React equivalent of `kit-ng`'s `RhAuthService` — the same contract,
 * returning Promises instead of Observables.
 */
export interface RhAuth {
  // ── Reactive state ─────────────────────────────────────────────────────────
  /** The authenticated user, or `null`. `user._id` is the email. */
  user: UserInfo | null;
  /** Teams the user belongs to. */
  teams: TeamMembership[];
  /** Derived from `user`. */
  isAuthenticated: boolean;
  /** `true` when the user belongs to more than one team. */
  hasMultipleTeams: boolean;
  /**
   * `true` until the initial {@link RhAuth.checkSession} started on mount has
   * settled. Guards render a fallback while this is `true` to avoid a flash of
   * unauthenticated content.
   */
  initializing: boolean;
  /**
   * The wait of the session check before its next attempt, after a 429, a 5xx or no response;
   * `null` when it is not waiting. `until` is a timestamp, for "Trying again in N s" (#23).
   */
  retrying: RetryWait | null;
  /**
   * The failure the session check gave up on, when it was temporary (429, 5xx, no response);
   * `null` otherwise. The token is kept: the user is signed in, the service did not answer.
   * {@link AuthGuard} stays on the page instead of going to the sign-in page.
   */
  unavailable: ApiError | null;
  /**
   * `true` after the session ended on its own while the user was signed in (the token expired,
   * found on a request or when the tab woke up). {@link AuthGuard} then sends to
   * `/auth/login?error=session_expired`. Back to `false` on the next sign-in.
   */
  sessionExpired: boolean;

  // ── Methods ────────────────────────────────────────────────────────────────
  checkSession(): Promise<UserInfo | null>;
  register(payload: {
    email: string;
    password: string;
    teamName: string;
    firstName: string;
    lastName: string;
    locale?: string;
    [key: string]: unknown;
  }): Promise<void>;
  verify(email: string, token: string, delivery?: 'cookie' | 'fragment'): Promise<string>;
  login(email: string, password: string, mode?: LoginMode): Promise<UserInfo>;
  logout(mode?: LoginMode): Promise<void>;
  forgotPassword(email: string, locale?: string): Promise<void>;
  resetPassword(
    payload: { email: string; token: string; password: string },
    mode?: LoginMode
  ): Promise<void>;
  updateProfile(updates: { firstName?: string; lastName?: string; locale?: string }): Promise<void>;
  updateUser(email: string, updates: Record<string, unknown>): Promise<void>;
  /**
   * A `fetch` against the service with the session already applied — the
   * React counterpart of Angular's `rhAuthInterceptor`.
   *
   * React has no interceptor slot, so an app querying its own collections
   * would otherwise attach the bearer token by hand at every call site. Pass a
   * path, not a URL; rejects with an `ApiError` on any non-2xx response.
   *
   * ```tsx
   * const res = await auth.api('/my-collection?pagesize=10');
   * const docs = await res.json();
   * ```
   */
  api(path: string, init?: RequestInit): Promise<Response>;
  /**
   * Reads a stream of Server-Sent Events, such as a change stream
   * (`/<collection>/_streams/<uri>`), with the session applied, and opens it again after it
   * drops. Returns the function that closes it: call it from the cleanup of an effect.
   *
   * ```tsx
   * useEffect(() => auth.stream('/orders/_streams/mine', { onEvent: () => reload() }), []);
   * ```
   */
  stream(path: string, handlers: kit.StreamHandlers, options?: kit.StreamOptions): () => void;
  /**
   * Record the signed-in user's acceptance of the application's consents,
   * renew the token so the guard sees it, and update `user` with the result.
   */
  acceptConsents(body?: Record<string, unknown>, mode?: LoginMode): Promise<UserInfo>;
  /** Force a new token, carrying the user document as it is now. */
  renewToken(mode?: LoginMode): Promise<string | null>;
  changePassword(currentPassword: string, newPassword: string): Promise<void>;
  invite(email: string, role: 'owner' | 'member', locale?: string, appRoles?: string[]): Promise<void>;
  getInvitation(email: string, token: string): Promise<Invitation>;
  activate(
    payload: { email: string; token: string; password: string },
    mode?: LoginMode
  ): Promise<void>;
  acceptInvite(token: string): Promise<void>;
  resendInvite(email: string, locale?: string): Promise<void>;
  listInvitations(): Promise<PendingInvitation[]>;
  loadTeams(): Promise<TeamMembership[]>;
  switchTeam(teamId: { $oid: string }, mode?: LoginMode): Promise<void>;
  listTeamMembers(): Promise<TeamMember[]>;
  removeMember(email: string): Promise<void>;
  updateMemberRole(email: string, role: 'owner' | 'member'): Promise<void>;
  updateMemberAppRoles(email: string, appRoles: string[]): Promise<void>;
  createTeam(teamName: string): Promise<TeamMembership>;
  updateTeam(updates: { name?: string; description?: string }): Promise<void>;
  deleteTeam(): Promise<void>;
  clearSession(): void;
}

/** A failure that says nothing about the session: rate limited, the service down, no response. */
export function isTemporaryFailure(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  return status === 429 || status === 0 || (status ?? 0) >= 500;
}

const RhAuthContext = createContext<RhAuth | null>(null);

export interface RhAuthProviderProps {
  config: AuthConfig;
  children: ReactNode;
}

/**
 * Provides the shared auth state to the tree. Register it once, near the root:
 *
 * ```tsx
 * <RhAuthProvider config={{ apiBaseUrl: import.meta.env.VITE_API_URL }}>
 *   <App />
 * </RhAuthProvider>
 * ```
 *
 * On mount it runs {@link RhAuth.checkSession} once, so a page reload restores
 * the session before the first guard evaluates.
 */
export function RhAuthProvider({ config, children }: RhAuthProviderProps): ReactNode {
  const [user, setUser] = useState<UserInfo | null>(null);
  const [teams, setTeams] = useState<TeamMembership[]>([]);
  const [initializing, setInitializing] = useState(true);
  const [retrying, setRetrying] = useState<RetryWait | null>(null);
  const [unavailable, setUnavailable] = useState<ApiError | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);

  // Keep the latest config in a ref so the memoised methods stay stable even if
  // the caller passes a fresh config object on every render. Its onRetry feeds `retrying`, then
  // the application's own callback if it passed one.
  const configRef = useRef(config);
  configRef.current = {
    ...config,
    onRetry: wait => {
      setRetrying(wait);
      config.onRetry?.(wait);
    },
  };

  // Same reason, for the methods that need the signed-in user's id: reading it
  // from a ref keeps them out of the dependency arrays, so their identity does
  // not change on every sign-in.
  const userRef = useRef<UserInfo | null>(null);
  userRef.current = user;

  const loadTeams = useCallback(async (): Promise<TeamMembership[]> => {
    const ts = await kit.getTeams(configRef.current);
    setTeams(ts);
    return ts;
  }, []);

  const checkSession = useCallback(async (): Promise<UserInfo | null> => {
    // No valid token → logged out, no HTTP call needed.
    if (!kit.getToken()) {
      setUser(null);
      setTeams([]);
      return null;
    }
    let u: UserInfo | null;
    try {
      u = await kit.checkSession(configRef.current);
      setUnavailable(null);
    } catch (err) {
      setUnavailable(isTemporaryFailure(err) ? (err as ApiError) : null);
      throw err;
    }
    setUser(u);
    if (u === null) {
      setTeams([]);
      return null;
    }
    // checkSession also loads teams; swallow team-load failures.
    const ts = await kit.getTeams(configRef.current).catch(() => [] as TeamMembership[]);
    setTeams(ts);
    return u;
  }, []);

  const login = useCallback(
    async (email: string, password: string, mode: LoginMode = 'bearer'): Promise<UserInfo> => {
      const u = await kit.login(configRef.current, email, password, mode);
      setUser(u);
      setSessionExpired(false);
      // login also loads teams in the same round trip.
      const ts = await kit.getTeams(configRef.current).catch(() => [] as TeamMembership[]);
      setTeams(ts);
      return u;
    },
    []
  );

  const logout = useCallback(async (mode: LoginMode = 'bearer'): Promise<void> => {
    await kit.logout(configRef.current, mode);
    setUser(null);
    setTeams([]);
  }, []);

  const clearSession = useCallback((): void => {
    kit.clearToken();
    kit.cancelRefresh();
    setUser(null);
    setTeams([]);
  }, []);

  const acceptInvite = useCallback(async (token: string): Promise<void> => {
    await kit.acceptInvite(configRef.current, token);
    const ts = await kit.getTeams(configRef.current).catch(() => [] as TeamMembership[]);
    setTeams(ts);
  }, []);

  const switchTeam = useCallback(
    async (teamId: { $oid: string }, mode: LoginMode = 'bearer'): Promise<void> => {
      await kit.switchTeam(configRef.current, teamId, mode);
      await checkSession();
    },
    [checkSession]
  );

  const updateProfile = useCallback(
    async (updates: { firstName?: string; lastName?: string; locale?: string }): Promise<void> => {
      await kit.updateProfile(configRef.current, updates);
      await checkSession();
    },
    [checkSession]
  );

  // Thin passthroughs that don't touch shared state.
  const register = useCallback(
    (payload: Parameters<typeof kit.register>[1]) => kit.register(configRef.current, payload),
    []
  );
  const verify = useCallback(
    (email: string, token: string, delivery: 'cookie' | 'fragment' = 'fragment') =>
      kit.verify(configRef.current, email, token, delivery),
    []
  );
  const forgotPassword = useCallback(
    (email: string, locale?: string) => kit.forgotPassword(configRef.current, email, locale),
    []
  );
  const resetPassword = useCallback(
    async (
      payload: { email: string; token: string; password: string },
      mode: LoginMode = 'bearer'
    ): Promise<void> => {
      await kit.resetPassword(configRef.current, payload, mode);
      // the reset signs the user in: load them, or the guards see no session and send to the login
      await checkSession().catch(() => null);
    },
    [checkSession]
  );
  const changePassword = useCallback(
    (currentPassword: string, newPassword: string) =>
      kit.changePassword(configRef.current, currentPassword, newPassword),
    []
  );
  const updateUser = useCallback(
    (email: string, updates: Record<string, unknown>) =>
      kit.updateUser(configRef.current, email, updates),
    []
  );
  const api = useCallback(
    (path: string, init?: RequestInit) => kit.apiFetch(configRef.current, path, init),
    []
  );
  const stream = useCallback(
    (path: string, handlers: kit.StreamHandlers, options?: kit.StreamOptions) => kit.stream(configRef.current, path, handlers, options),
    []
  );
  const acceptConsents = useCallback(
    async (body?: Record<string, unknown>, mode: LoginMode = 'bearer'): Promise<UserInfo> => {
      // The user document may be missing precisely because the rule is blocking
      // `/users/me` — the case this call exists to get out of. The token still
      // says who they are.
      const userId = userRef.current?._id ?? (kit.getTokenClaims()?.['sub'] as string | undefined);
      if (!userId) throw { status: 0, message: 'acceptConsents requires a signed-in user' };
      const u = await kit.acceptConsents(configRef.current, userId, body, mode);
      setUser(u);
      return u;
    },
    []
  );
  const renewToken = useCallback(
    (mode: LoginMode = 'bearer') => kit.renewToken(configRef.current, mode),
    []
  );
  const invite = useCallback(
    (email: string, role: 'owner' | 'member', locale?: string, appRoles?: string[]) =>
      kit.invite(configRef.current, email, role, locale, appRoles),
    []
  );
  const getInvitation = useCallback(
    (email: string, token: string) => kit.getInvitation(configRef.current, email, token),
    []
  );
  const activate = useCallback(
    async (
      payload: { email: string; token: string; password: string },
      mode: LoginMode = 'bearer'
    ): Promise<void> => {
      await kit.activate(configRef.current, payload, mode);
      // activating signs the invited user in: load them, as after a login
      await checkSession().catch(() => null);
    },
    [checkSession]
  );
  const resendInvite = useCallback(
    (email: string, locale?: string) => kit.resendInvite(configRef.current, email, locale),
    []
  );
  const listInvitations = useCallback(() => kit.listInvitations(configRef.current), []);
  const listTeamMembers = useCallback(() => kit.listTeamMembers(configRef.current), []);
  const removeMember = useCallback(
    (email: string) => kit.removeMember(configRef.current, email),
    []
  );
  const updateMemberRole = useCallback(
    (email: string, role: 'owner' | 'member') =>
      kit.updateMemberRole(configRef.current, email, role),
    []
  );
  const updateMemberAppRoles = useCallback(
    (email: string, appRoles: string[]) =>
      kit.updateMemberAppRoles(configRef.current, email, appRoles),
    []
  );
  const createTeam = useCallback((teamName: string) => kit.createTeam(configRef.current, teamName), []);
  const updateTeam = useCallback(
    (updates: { name?: string; description?: string }) => kit.updateTeam(configRef.current, updates),
    []
  );
  const deleteTeam = useCallback(() => kit.deleteTeam(configRef.current), []);

  // The session ended on its own: the user goes, and if they were signed in the guard sends them
  // to the sign-in page with error=session_expired.
  useEffect(
    () =>
      kit.onSessionExpired(() => {
        if (userRef.current !== null) setSessionExpired(true);
        setUser(null);
        setTeams([]);
      }),
    []
  );

  // Restore the session once on mount.
  useEffect(() => {
    let cancelled = false;
    checkSession()
      .catch(() => null)
      .finally(() => {
        if (!cancelled) setInitializing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [checkSession]);

  const value = useMemo<RhAuth>(
    () => ({
      user,
      teams,
      isAuthenticated: user !== null,
      hasMultipleTeams: teams.length > 1,
      initializing,
      retrying,
      unavailable,
      sessionExpired,
      checkSession,
      register,
      verify,
      login,
      logout,
      forgotPassword,
      resetPassword,
      updateProfile,
      updateUser,
      api,
      stream,
      acceptConsents,
      renewToken,
      changePassword,
      invite,
      getInvitation,
      activate,
      acceptInvite,
      resendInvite,
      listInvitations,
      loadTeams,
      switchTeam,
      listTeamMembers,
      removeMember,
      updateMemberRole,
      updateMemberAppRoles,
      createTeam,
      updateTeam,
      deleteTeam,
      clearSession,
    }),
    [
      user,
      teams,
      initializing,
      retrying,
      unavailable,
      sessionExpired,
      checkSession,
      register,
      verify,
      login,
      logout,
      forgotPassword,
      resetPassword,
      updateProfile,
      updateUser,
      api,
      stream,
      acceptConsents,
      renewToken,
      changePassword,
      invite,
      getInvitation,
      activate,
      acceptInvite,
      resendInvite,
      listInvitations,
      loadTeams,
      switchTeam,
      listTeamMembers,
      removeMember,
      updateMemberRole,
      updateMemberAppRoles,
      createTeam,
      updateTeam,
      deleteTeam,
      clearSession,
    ]
  );

  return <RhAuthContext.Provider value={value}>{children}</RhAuthContext.Provider>;
}

/**
 * Read the shared auth state and methods. Must be called under a
 * {@link RhAuthProvider}.
 *
 * ```tsx
 * const auth = useAuth();
 * if (auth.isAuthenticated) return <span>{auth.user?.profile?.name}</span>;
 * ```
 */
export function useAuth(): RhAuth {
  const ctx = useContext(RhAuthContext);
  if (ctx === null) {
    throw new Error('useAuth must be used within a <RhAuthProvider>');
  }
  return ctx;
}
