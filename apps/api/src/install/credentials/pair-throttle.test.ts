import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MAX_FAILED_PAIRS, PAIR_WINDOW_MS, PairThrottle } from './pair-throttle';

/* DI-AC-11, DI-AC-12: at most five failed pair attempts a minute are checked at all. */

const invalid = async (): Promise<string> => 'invalid';
const valid = async (): Promise<string> => 'valid';
const isValid = (result: string): boolean => result === 'valid';

describe('PairThrottle', () => {
  it('checks five failures in a minute, then refuses unchecked until the window slides', async () => {
    const throttle = new PairThrottle();
    for (let index = 0; index < MAX_FAILED_PAIRS; index += 1) {
      assert.deepEqual(await throttle.attempt(1000 + index, invalid, isValid), { outcome: 'checked', result: 'invalid' });
    }
    let checks = 0;
    const counted = async (): Promise<string> => {
      checks += 1;
      return 'valid';
    };
    assert.deepEqual(await throttle.attempt(2000, counted, isValid), { outcome: 'throttled' });
    assert.equal(checks, 0, 'a throttled attempt never reaches the code check');
    assert.deepEqual(await throttle.attempt(1000 + PAIR_WINDOW_MS, counted, isValid), { outcome: 'checked', result: 'valid' });
  });

  it('clears the count after a valid code', async () => {
    const throttle = new PairThrottle();
    for (let index = 0; index < MAX_FAILED_PAIRS - 1; index += 1) await throttle.attempt(index, invalid, isValid);
    await throttle.attempt(10, valid, isValid);
    for (let index = 0; index < MAX_FAILED_PAIRS; index += 1) {
      assert.equal((await throttle.attempt(20 + index, invalid, isValid)).outcome, 'checked');
    }
  });

  it('refuses an attempt while another is being checked', async () => {
    const throttle = new PairThrottle();
    let release: () => void = () => undefined;
    const slow = new Promise<string>((resolve) => {
      release = () => resolve('invalid');
    });
    const first = throttle.attempt(0, () => slow, isValid);
    assert.deepEqual(await throttle.attempt(1, valid, isValid), { outcome: 'throttled' });
    release();
    assert.deepEqual(await first, { outcome: 'checked', result: 'invalid' });
  });

  it('counts a check that throws as a failure', async () => {
    const throttle = new PairThrottle();
    for (let index = 0; index < MAX_FAILED_PAIRS; index += 1) {
      await assert.rejects(throttle.attempt(index, async () => Promise.reject(new Error('database down')), isValid));
    }
    assert.deepEqual(await throttle.attempt(10, valid, isValid), { outcome: 'throttled' });
  });
});
