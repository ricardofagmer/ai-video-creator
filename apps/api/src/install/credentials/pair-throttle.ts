import { Injectable } from '@nestjs/common';
import { PAIR_CODE_MAX_FAILED_ATTEMPTS } from '@studio/shared/api';

/** Failed pair attempts checked per window; past it every attempt is refused unchecked (plan C1: 5 per minute). */
export const MAX_FAILED_PAIRS = PAIR_CODE_MAX_FAILED_ATTEMPTS;
export const PAIR_WINDOW_MS = 60 * 1000;

export type PairAttempt<T> = { outcome: 'throttled' } | { outcome: 'checked'; result: T };

/**
 * Pair-code rate limit (DI-AC-11, DI-AC-12), modelled on `auth/login-throttle.ts`. Global rather
 * than per client: every caller reaches the api on 127.0.0.1, so a per-address count would limit
 * nothing. One check runs at a time; a concurrent attempt is refused, so a burst cannot test codes
 * in parallel. A valid code clears the count. The code itself is also deleted on its fifth failure
 * by `InstallPairingService`; this throttle bounds how fast codes are tried at all.
 */
@Injectable()
export class PairThrottle {
  private failures: number[] = [];
  private checking = false;

  async attempt<T>(nowMs: number, check: () => Promise<T>, accepted: (result: T) => boolean): Promise<PairAttempt<T>> {
    this.failures = this.failures.filter((at) => nowMs - at < PAIR_WINDOW_MS);
    if (this.failures.length >= MAX_FAILED_PAIRS || this.checking) return { outcome: 'throttled' };
    this.checking = true;
    try {
      const result = await check();
      if (accepted(result)) this.failures = [];
      else this.failures.push(nowMs);
      return { outcome: 'checked', result };
    } catch (error) {
      // A check that broke counts as a failure: an error must not become a free retry.
      this.failures.push(nowMs);
      throw error;
    } finally {
      this.checking = false;
    }
  }
}
