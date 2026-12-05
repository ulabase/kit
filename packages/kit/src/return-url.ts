/**
 * Where to go after signing in. A link into the app opened without a session (a deep link to a
 * page) goes through the sign-in; the guards remember the address they turn away, and the two
 * ends of a sign-in take it: the login form, and the return from an OAuth provider, which comes
 * back on the app's landing page with the token in the fragment.
 *
 * Kept in `sessionStorage`: it survives the round trip to the provider in the same tab and dies
 * with the tab. A server-side guard, which has no storage (the Next.js middleware), puts it in the
 * login URL as `?returnUrl=`, which `takeReturnUrl` reads too. Only a path of the app is ever kept
 * or returned: one leading slash, not a protocol-relative `//host`, not a `/\` that browsers read
 * as one, and not the sign-in pages themselves.
 */

const KEY = 'rh.returnUrl';
/** The query parameter a server-side guard puts the address in. */
export const RETURN_URL_PARAM = 'returnUrl';

/** True for a path of this app that a sign-in may go on to. */
export function isReturnUrl(url: string | null | undefined, loginPrefix = '/auth'): url is string {
  return (
    typeof url === 'string' &&
    url.startsWith('/') &&
    !url.startsWith('//') &&
    !url.startsWith('/\\') &&
    url !== loginPrefix &&
    !url.startsWith(`${loginPrefix}/`) &&
    !url.startsWith(`${loginPrefix}?`)
  );
}

function storage(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    // storage refused (a sandboxed frame, some private modes)
    return null;
  }
}

/** Remember the address a guard turned away. Anything but a path of the app is ignored. */
export function rememberReturnUrl(url: string): void {
  if (!isReturnUrl(url)) return;
  try {
    storage()?.setItem(KEY, url);
  } catch {
    // nothing kept: the sign-in lands on the app's home, as without this
  }
}

/** Forget it, for a sign-in that should not go on to it (a sign-out, another account). */
export function forgetReturnUrl(): void {
  try {
    storage()?.removeItem(KEY);
  } catch {
    // nothing kept
  }
}

/**
 * The address to go on to after a sign-in, once: it is removed as it is read. The one a guard
 * remembered, else the `?returnUrl=` of the current page; `null` when there is none, and the
 * caller goes to the app's home.
 */
export function takeReturnUrl(): string | null {
  let url: string | null = null;
  try {
    url = storage()?.getItem(KEY) ?? null;
  } catch {
    url = null;
  }
  forgetReturnUrl();
  if (isReturnUrl(url)) return url;
  if (typeof location !== 'undefined') {
    const fromQuery = new URLSearchParams(location.search).get(RETURN_URL_PARAM);
    if (isReturnUrl(fromQuery)) return fromQuery;
  }
  return null;
}
