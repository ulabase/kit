// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { forgetReturnUrl, isReturnUrl, rememberReturnUrl, takeReturnUrl } from '../../index';

afterEach(() => {
  sessionStorage.clear();
  history.replaceState(null, '', '/');
});

describe('return URL', () => {
  it('R1 gives back the address a guard remembered, once', () => {
    rememberReturnUrl('/p/web/issues/12?tab=time#c3');
    expect(takeReturnUrl()).toBe('/p/web/issues/12?tab=time#c3');
    expect(takeReturnUrl()).toBeNull();
  });

  it('R2 never keeps an address outside the app', () => {
    for (const url of ['https://evil.example/x', '//evil.example/x', '/\\evil.example', 'p/12', '']) {
      rememberReturnUrl(url);
      expect(takeReturnUrl()).toBeNull();
    }
  });

  it('R3 never goes back to the sign-in pages', () => {
    rememberReturnUrl('/auth/login');
    expect(takeReturnUrl()).toBeNull();
    expect(isReturnUrl('/auth')).toBe(false);
    expect(isReturnUrl('/auth/signup?x=1')).toBe(false);
    expect(isReturnUrl('/authors')).toBe(true);
  });

  it('R4 reads ?returnUrl= when nothing was remembered (a server-side guard)', () => {
    history.replaceState(null, '', '/auth/login?returnUrl=%2Fp%2Fweb%2Fissues%2F12');
    expect(takeReturnUrl()).toBe('/p/web/issues/12');
    history.replaceState(null, '', '/auth/login?returnUrl=https%3A%2F%2Fevil.example');
    expect(takeReturnUrl()).toBeNull();
  });

  it('R5 forgets on request', () => {
    rememberReturnUrl('/projects');
    forgetReturnUrl();
    expect(takeReturnUrl()).toBeNull();
  });
});
