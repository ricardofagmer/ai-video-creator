import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { HYPERFRAMES_FOLDER_NAME, type HyperframesRefusalReason } from '@studio/shared/hyperframes';
import { hyperframesRefusalText } from '../shared/stage-texts';
import {
  COMPOSITION_REF,
  STEP_KEY,
  createCompositionHarness,
  eventRecords,
  needsPersonOf,
  type CompositionHarness,
} from './composition-stage.harness.test';

/*
 * The pre-start checks of SPEC 0008 section 5.2, through the real composition executor in live
 * mode. Each first failure stops the stage as `needs-person`
 * with its section 5.7 text, sends no tool-runner request (nothing is spawned), records no cost and
 * logs one `hyperframes.render-refused` event naming the reason (AC 70). Check 1, the render
 * runtime gate, is scripted here by its answer: which files or tools give which reason, and in
 * what order, is tested once at the gate in `@studio/hyperframes`
 * (docs/specs/2026-11-25-render-runtime-gate-design.md decision 9).
 */

interface RefusalCase {
  name: string;
  reason: HyperframesRefusalReason;
  arrange?: (harness: CompositionHarness) => void;
}

/** Every reason the render runtime gate can answer (SPEC 0008 section 4.5 and 5.2 check 1). */
const GATE_REASONS: readonly HyperframesRefusalReason[] = [
  'engine-disabled',
  'trace-missing',
  'trace-stale',
  'pin-mismatch',
  'chrome-missing',
  'runtime-not-prepared',
  'sandbox-unavailable',
];

const refusals: readonly RefusalCase[] = [
  ...GATE_REASONS.map(
    (reason): RefusalCase => ({
      name: `turns the render runtime gate's ${reason} into its needs-person stop`,
      reason,
      arrange: (harness) => {
        harness.ports.refusal = reason;
      },
    }),
  ),
];

async function assertRefused(harness: CompositionHarness, reason: HyperframesRefusalReason): Promise<void> {
  const failure = needsPersonOf(await harness.execute());
  const expected = hyperframesRefusalText(reason, COMPOSITION_REF);

  assert.equal(failure.message, expected.message);
  assert.equal(failure.whatToDo, expected.whatToDo);
  assert.deepEqual(failure.cause, { kind: 'needs-person', stepKey: STEP_KEY });
  assert.deepEqual(harness.runner.requests, []);
  assert.deepEqual(harness.ledger.records, []);
  assert.equal(existsSync(harness.compositionOutputPath), false);
  assert.deepEqual(
    eventRecords(harness.logs, 'hyperframes.render-refused').map((event) => event.reasonId),
    [reason],
  );
  assert.deepEqual(eventRecords(harness.logs, 'hyperframes.render-finished'), []);
}

describe('composition HyperFrames refusals stop as needs-person with zero runner requests (SPEC 0008 section 5.2)', () => {
  let harness: CompositionHarness | null = null;

  afterEach(async () => {
    await harness?.close();
    harness = null;
  });

  for (const refusal of refusals) {
    it(refusal.name, async () => {
      const current = await createCompositionHarness();
      harness = current;
      refusal.arrange?.(current);

      await assertRefused(current, refusal.reason);
    });
  }

  it('stops a live run at composition with the engine-disabled text and writes nothing under the hyperframes folder (AC 70)', async () => {
    const current = await createCompositionHarness();
    harness = current;
    current.ports.refusal = 'engine-disabled';

    const failure = needsPersonOf(await current.execute());

    assert.equal(failure.message, 'O motor HyperFrames está desligado.');
    assert.equal(failure.whatToDo, 'Rode `studio hyperframes status` e siga os passos.');
    assert.deepEqual(failure.cause, { kind: 'needs-person', stepKey: STEP_KEY });
    assert.deepEqual(current.runner.requests, []);
    assert.equal(existsSync(join(current.dataHomeRoot, HYPERFRAMES_FOLDER_NAME)), false, 'the watcher writes nothing under <data home>/hyperframes/');
  });
});
