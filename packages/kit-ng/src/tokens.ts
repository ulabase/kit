import { InjectionToken, signal, type WritableSignal } from '@angular/core';
import type { RetryWait } from '@ulabase/kit';
import { HttpContextToken } from '@angular/common/http';
import type { AuthConfig } from '@ulabase/kit';

export const RH_AUTH_CONFIG = new InjectionToken<AuthConfig>('RH_AUTH_CONFIG');


/**
 * Marks a request as originating from the kit rather than from application
 * code. Set by `httpClientTransport`, read by `rhAuthInterceptor`.
 *
 * The kit owns the meaning of a 401 on its own endpoints, and that meaning is
 * not always "the session is dead": `PATCH /auth/change-password` answers 401
 * when the *current password* is wrong, and `GET /token` when the credentials
 * are. Letting the interceptor clear the session on those would sign a user
 * out for mistyping their old password.
 */
export const RH_KIT_REQUEST = new HttpContextToken<boolean>(() => false);

/**
 * The wait of the session check, written by the `onRetry` that {@link provideRhAuth} wires into the
 * config and read by {@link RhAuthService.retrying}. A token of its own because the config is built
 * before the service, which injects it.
 */
export const RH_RETRY = new InjectionToken<WritableSignal<RetryWait | null>>('RH_RETRY', {
  providedIn: 'root',
  factory: () => signal<RetryWait | null>(null),
});
