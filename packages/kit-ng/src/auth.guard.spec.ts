import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, type CanActivateFn } from '@angular/router';
import { firstValueFrom, isObservable, type Observable } from 'rxjs';
import * as kit from '@ulabase/kit';
import { RhAuthService } from './auth.service';
import { authGuard, publicGuard } from './auth.guard';
import { RH_AUTH_CONFIG } from './tokens';

vi.mock('@ulabase/kit');

const config = { apiBaseUrl: 'https://abc123.ulabase.app' };
const user = { _id: 'a@b.com', roles: ['user'] } as kit.UserInfo;

function setup() {
  TestBed.configureTestingModule({
    providers: [RhAuthService, { provide: RH_AUTH_CONFIG, useValue: config }, provideRouter([])],
  });
}

/** Run a guard in an injection context and normalise its boolean/observable result. */
async function run(guard: CanActivateFn, url = '/app'): Promise<boolean> {
  const result = TestBed.runInInjectionContext(() => guard({} as never, { url } as never));
  return isObservable(result) ? firstValueFrom(result as Observable<boolean>) : (result as boolean);
}

function signedIn() {
  vi.mocked(kit.getToken).mockReturnValue('tok');
  vi.mocked(kit.checkSession).mockResolvedValue(user);
  vi.mocked(kit.getTeams).mockResolvedValue([]);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(kit.getToken).mockReturnValue(null);
  vi.mocked(kit.checkSession).mockResolvedValue(null);
});
afterEach(() => TestBed.resetTestingModule());

describe('authGuard', () => {
  it('B1 redirects to /auth/login when unauthenticated', async () => {
    setup();
    const nav = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    expect(await run(authGuard)).toBe(false);
    expect(nav).toHaveBeenCalledWith(['/auth/login']);
  });

  it('B1b remembers the address it turned away, before navigating to the login', async () => {
    setup();
    const nav = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    await run(authGuard, '/p/web/issues/12');
    expect(kit.rememberReturnUrl).toHaveBeenCalledWith('/p/web/issues/12');
    expect(vi.mocked(kit.rememberReturnUrl).mock.invocationCallOrder[0]).toBeLessThan(nav.mock.invocationCallOrder[0]);
  });

  it('B2 allows when already authenticated', async () => {
    signedIn();
    setup();
    await firstValueFrom(TestBed.inject(RhAuthService).checkSession()); // populate state
    expect(await run(authGuard)).toBe(true);
  });
});

describe('publicGuard', () => {
  it('B3 redirects an authenticated user into the app', async () => {
    signedIn();
    setup();
    await firstValueFrom(TestBed.inject(RhAuthService).checkSession());
    const nav = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    expect(await run(publicGuard)).toBe(false);
    expect(nav).toHaveBeenCalledWith(['/']);
  });

  it('B4 allows when unauthenticated', async () => {
    setup();
    expect(await run(publicGuard)).toBe(true);
  });
});

describe('a session check that fails', () => {
  // the consents gate answers 451 to /users/me, and the kit throws anything but 401 and 403
  function refused() {
    vi.mocked(kit.getToken).mockReturnValue('tok');
    vi.mocked(kit.checkSession).mockRejectedValue({ status: 451, message: 'You must accept the current Terms' });
  }

  it('B5 authGuard reads it as no session and redirects to /auth/login, without failing', async () => {
    refused();
    setup();
    const nav = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    expect(await run(authGuard)).toBe(false);
    expect(nav).toHaveBeenCalledWith(['/auth/login']);
  });

  it('B6 publicGuard reads it as no session and lets the public page open', async () => {
    refused();
    setup();
    // only a signed-in state reaches the session check in publicGuard
    vi.spyOn(TestBed.inject(RhAuthService), 'isAuthenticated').mockReturnValue(true);
    expect(await run(publicGuard)).toBe(true);
  });
});

describe('a service that does not answer (#23)', () => {
  it('B7 authGuard keeps the user off the sign-in page after a final 429, and says unavailable', async () => {
    vi.mocked(kit.getToken).mockReturnValue('tok');
    vi.mocked(kit.checkSession).mockRejectedValue({ status: 429, message: 'Rate limit exceeded', retryAfter: 60 });
    setup();
    const nav = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    expect(await run(authGuard)).toBe(false);
    expect(nav).not.toHaveBeenCalled();
    const auth = TestBed.inject(RhAuthService);
    expect(auth.unavailable()).toMatchObject({ status: 429 });
    expect(auth.checking()).toBe(false);
  });

  it('B8 a later check that answers clears unavailable', async () => {
    vi.mocked(kit.getToken).mockReturnValue('tok');
    vi.mocked(kit.checkSession).mockRejectedValueOnce({ status: 503, message: 'down' });
    setup();
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    await run(authGuard);
    expect(TestBed.inject(RhAuthService).unavailable()).toMatchObject({ status: 503 });

    vi.mocked(kit.checkSession).mockResolvedValue(user);
    vi.mocked(kit.getTeams).mockResolvedValue([]);
    expect(await run(authGuard)).toBe(true);
    expect(TestBed.inject(RhAuthService).unavailable()).toBeNull();
  });
});

describe('a session that expires on its own', () => {
  it('B9 clears the user and goes to the sign-in page with error=session_expired', async () => {
    let expire: () => void = () => {};
    vi.mocked(kit.onSessionExpired).mockImplementation(listener => {
      expire = listener;
      return () => {};
    });
    signedIn();
    setup();
    const auth = TestBed.inject(RhAuthService);
    await firstValueFrom(auth.checkSession());
    const nav = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    expire();

    expect(auth.isAuthenticated()).toBe(false);
    expect(nav).toHaveBeenCalledWith(['/auth/login'], { queryParams: { error: 'session_expired' } });
  });

  it('B10 does not navigate when nobody was signed in (a public page with an old token)', async () => {
    let expire: () => void = () => {};
    vi.mocked(kit.onSessionExpired).mockImplementation(listener => {
      expire = listener;
      return () => {};
    });
    setup();
    TestBed.inject(RhAuthService);
    const nav = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    expire();

    expect(nav).not.toHaveBeenCalled();
  });
});
