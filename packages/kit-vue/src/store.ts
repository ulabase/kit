import { computed, ref, type ComputedRef, type Ref } from 'vue';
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
 * The reactive auth store shared app-wide. This is the Vue equivalent of
 * `kit-ng`'s `RhAuthService` and `kit-react`'s `useAuth` — the same contract,
 * exposed as Vue refs and `async` methods.
 *
 * Create it with {@link createRhAuth} and read it with `useAuth()`.
 */
export interface RhAuthStore {
  /** The authenticated user, or `null`. `user._id` is the email. */
  readonly user: Readonly<Ref<UserInfo | null>>;
  /** Teams the user belongs to. */
  readonly teams: Readonly<Ref<TeamMembership[]>>;
  /** Derived from `user`. */
  readonly isAuthenticated: ComputedRef<boolean>;
  /** `true` when the user belongs to more than one team. */
  readonly hasMultipleTeams: ComputedRef<boolean>;
  /** `true` until the initial session check settles. */
  readonly initializing: Readonly<Ref<boolean>>;
  /**
   * The wait of the session check before its next attempt, after a 429, a 5xx or no response;
   * `null` when it is not waiting. `until` is a timestamp, for "Trying again in N s" (#23).
   */
  readonly retrying: Readonly<Ref<RetryWait | null>>;
  /**
   * The failure the session check gave up on, when it was temporary (429, 5xx, no response);
   * `null` otherwise. The token is kept: the user is signed in, the service did not answer.
   */
  readonly unavailable: Readonly<Ref<ApiError | null>>;
  /**
   * `true` after the session ended on its own while the user was signed in (the token expired).
   * The plugin then goes to the sign-in page with `?error=session_expired`.
   */
  readonly sessionExpired: Readonly<Ref<boolean>>;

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
   * A `fetch` against the service with the session already applied — the Vue
   * counterpart of Angular's `rhAuthInterceptor`.
   *
   * Vue has no interceptor slot, so an app querying its own collections would
   * otherwise attach the bearer token by hand at every call site. Pass a path,
   * not a URL; rejects with an `ApiError` on any non-2xx response.
   *
   * ```ts
   * const res = await auth.api('/my-collection?pagesize=10');
   * const docs = await res.json();
   * ```
   */
  api(path: string, init?: RequestInit): Promise<Response>;
  /**
   * Reads a stream of Server-Sent Events, such as a change stream
   * (`/<collection>/_streams/<uri>`), with the session applied, and opens it again after it
   * drops. Returns the function that closes it: call it in `onUnmounted`.
   *
   * ```ts
   * const close = auth.stream('/orders/_streams/mine', { onEvent: () => reload() });
   * onUnmounted(close);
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

/**
 * Build the reactive store. Called once by {@link createRhAuth}; on creation it
 * kicks off a session check so a page reload restores the session.
 */
/** A failure that says nothing about the session: rate limited, the service down, no response. */
export function isTemporaryFailure(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  return status === 429 || status === 0 || (status ?? 0) >= 500;
}

export function createRhAuthStore(appConfig: AuthConfig): RhAuthStore {
  const user = ref<UserInfo | null>(null);
  const teams = ref<TeamMembership[]>([]);
  const initializing = ref(true);
  const retrying = ref<RetryWait | null>(null);
  const unavailable = ref<ApiError | null>(null);
  const sessionExpired = ref(false);

  // the session check's waits feed `retrying`, then the application's own callback if any
  const config: AuthConfig = {
    ...appConfig,
    onRetry: wait => {
      retrying.value = wait;
      appConfig.onRetry?.(wait);
    },
  };

  // the session ended on its own: the user goes, and `sessionExpired` says whether one was in
  kit.onSessionExpired(() => {
    if (user.value !== null) sessionExpired.value = true;
    user.value = null;
    teams.value = [];
  });

  const isAuthenticated = computed(() => user.value !== null);
  const hasMultipleTeams = computed(() => teams.value.length > 1);

  async function loadTeams(): Promise<TeamMembership[]> {
    const ts = await kit.getTeams(config);
    teams.value = ts;
    return ts;
  }

  // One check at a time: the store's own check at creation and the first guard used to send two
  // GET /users/me together, and under a rate limit both were refused and both counted (#23).
  let inFlight: Promise<UserInfo | null> | null = null;

  function checkSession(): Promise<UserInfo | null> {
    if (!inFlight) {
      inFlight = runCheckSession().finally(() => {
        inFlight = null;
      });
    }
    return inFlight;
  }

  async function runCheckSession(): Promise<UserInfo | null> {
    if (!kit.getToken()) {
      user.value = null;
      teams.value = [];
      return null;
    }
    let u: UserInfo | null;
    try {
      u = await kit.checkSession(config);
      unavailable.value = null;
    } catch (err) {
      unavailable.value = isTemporaryFailure(err) ? (err as ApiError) : null;
      throw err;
    }
    user.value = u;
    if (u === null) {
      teams.value = [];
      return null;
    }
    teams.value = await kit.getTeams(config).catch(() => [] as TeamMembership[]);
    return u;
  }

  async function login(
    email: string,
    password: string,
    mode: LoginMode = 'bearer'
  ): Promise<UserInfo> {
    const u = await kit.login(config, email, password, mode);
    user.value = u;
    sessionExpired.value = false;
    teams.value = await kit.getTeams(config).catch(() => [] as TeamMembership[]);
    return u;
  }

  async function logout(mode: LoginMode = 'bearer'): Promise<void> {
    await kit.logout(config, mode);
    user.value = null;
    teams.value = [];
  }

  function clearSession(): void {
    kit.clearToken();
    kit.cancelRefresh();
    user.value = null;
    teams.value = [];
  }

  async function acceptInvite(token: string): Promise<void> {
    await kit.acceptInvite(config, token);
    teams.value = await kit.getTeams(config).catch(() => [] as TeamMembership[]);
  }

  async function switchTeam(teamId: { $oid: string }, mode: LoginMode = 'bearer'): Promise<void> {
    await kit.switchTeam(config, teamId, mode);
    await checkSession();
  }

  async function updateProfile(updates: { firstName?: string; lastName?: string; locale?: string }): Promise<void> {
    await kit.updateProfile(config, updates);
    await checkSession();
  }

  async function acceptConsents(
    body?: Record<string, unknown>,
    mode: LoginMode = 'bearer'
  ): Promise<UserInfo> {
    // The user document may be missing precisely because the rule is blocking
    // `/users/me` — the case this call exists to get out of. The token still
    // says who they are.
    const userId = user.value?._id ?? (kit.getTokenClaims()?.['sub'] as string | undefined);
    if (!userId) throw { status: 0, message: 'acceptConsents requires a signed-in user' };
    const u = await kit.acceptConsents(config, userId, body, mode);
    user.value = u;
    return u;
  }

  const store: RhAuthStore = {
    user,
    teams,
    isAuthenticated,
    hasMultipleTeams,
    initializing,
    retrying,
    unavailable,
    sessionExpired,

    checkSession,
    register: (payload) => kit.register(config, payload),
    verify: (email, token, delivery = 'fragment') => kit.verify(config, email, token, delivery),
    login,
    logout,
    forgotPassword: (email, locale) => kit.forgotPassword(config, email, locale),
    resetPassword: async (payload, mode = 'bearer') => {
      await kit.resetPassword(config, payload, mode);
    },
    updateProfile,
    changePassword: (current, next) => kit.changePassword(config, current, next),
    updateUser: (email, updates) => kit.updateUser(config, email, updates),
    api: (path, init) => kit.apiFetch(config, path, init),
    stream: (path, handlers, options) => kit.stream(config, path, handlers, options),
    acceptConsents,
    renewToken: (mode = 'bearer') => kit.renewToken(config, mode),
    invite: (email, role, locale, appRoles) => kit.invite(config, email, role, locale, appRoles),
    getInvitation: (email, token) => kit.getInvitation(config, email, token),
    activate: async (payload, mode = 'bearer') => {
      await kit.activate(config, payload, mode);
    },
    acceptInvite,
    resendInvite: (email, locale) => kit.resendInvite(config, email, locale),
    listInvitations: () => kit.listInvitations(config),
    loadTeams,
    switchTeam,
    listTeamMembers: () => kit.listTeamMembers(config),
    removeMember: (email) => kit.removeMember(config, email),
    updateMemberRole: (email, role) => kit.updateMemberRole(config, email, role),
    updateMemberAppRoles: (email, appRoles) => kit.updateMemberAppRoles(config, email, appRoles),
    createTeam: (teamName) => kit.createTeam(config, teamName),
    updateTeam: (updates) => kit.updateTeam(config, updates),
    deleteTeam: () => kit.deleteTeam(config),
    clearSession,
  };

  // Restore the session once, at store creation.
  void checkSession()
    .catch(() => null)
    .finally(() => {
      initializing.value = false;
    });

  return store;
}
