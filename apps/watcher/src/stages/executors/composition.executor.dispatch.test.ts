import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { HYPERFRAMES_PIN, hyperframesPaths } from '@studio/shared/hyperframes';
import { HyperframesRenderRequestSchema, ToolRunnerRequestSchema } from '../process/tool-runner.protocol';
import {
  COMPOSITION_REF,
  FAKE_BIN_PATH,
  FAKE_PROFILE,
  NARRATION_AUDIO_PATH,
  PRICE_PER_RENDER_SECOND,
  RENDER_SECONDS,
  STEP_KEY,
  FAKE_STUDIO_ROOT,
  FAKE_TOOLS_DIR,
  chromeExecutablePath,
  createCompositionHarness,
  eventRecords,
  failureOf,
  onlyRequest,
  type CompositionHarness,
} from './composition-stage.harness.test';

/*
 * Dispatch of the composition stage: live mode sends one `hyperframes-render` of the studio's own
 * generated composition, and mock mode renders the slate without touching the HyperFrames ports
 * (AC 74).
 */

describe('mock mode renders the slate (AC 74)', () => {
  let harness: CompositionHarness | null = null;

  afterEach(async () => {
    await harness?.close();
    harness = null;
  });

  async function assertSlateOnly(current: CompositionHarness): Promise<void> {
    const result = await current.execute();

    assert.equal(result.status, 'reported-success');
    const request = onlyRequest(current.runner, 'slate-render');
    assert.deepEqual(request, {
      command: 'slate-render',
      width: 1920,
      height: 1080,
      fps: 30,
      durationS: 50,
      audio: join(current.runDir, NARRATION_AUDIO_PATH),
      output: join(dirname(request.output), 'composition.mp4'),
    });
    assert.equal(existsSync(current.compositionOutputPath), true);
  }

  it('renders the slate and reads no HyperFrames file while the engine is enabled', async () => {
    const current = await createCompositionHarness({ renderLive: false });
    harness = current;

    await assertSlateOnly(current);
    assert.deepEqual(current.ports.calls, []);
  });

  it('renders the slate and reads no HyperFrames file while the engine is disabled', async () => {
    const current = await createCompositionHarness({ renderLive: false });
    harness = current;
    current.ports.refusal = 'engine-disabled';

    await assertSlateOnly(current);
    assert.deepEqual(current.ports.calls, []);
  });

  it('records no render cost and logs no HyperFrames event in mock mode', async () => {
    const current = await createCompositionHarness({ renderLive: false });
    harness = current;

    await current.execute();

    assert.deepEqual(current.ledger.records, []);
    assert.deepEqual(eventRecords(current.logs, 'hyperframes.render-finished'), []);
    assert.deepEqual(eventRecords(current.logs, 'hyperframes.render-refused'), []);
  });
});

describe('a ready HyperFrames render (SPEC 0008 section 5.2)', () => {
  let harness: CompositionHarness | null = null;

  afterEach(async () => {
    await harness?.close();
    harness = null;
  });

  it('stages the generated composition in scratch and sends the ready runtime in one hyperframes-render request the runner protocol accepts', async () => {
    const current = await createCompositionHarness();
    harness = current;

    await current.execute();

    const request = onlyRequest(current.runner, 'hyperframes-render');
    const scratch = request.scratchDir;
    const paths = hyperframesPaths(current.dataHomeRoot);
    assert.equal(dirname(scratch), current.scratchRoot);
    assert.match(basename(scratch), /^studio-stage-/);
    assert.deepEqual(request, {
      command: 'hyperframes-render',
      templateDir: join(scratch, 'template'),
      variables: {},
      width: 1920,
      height: 1080,
      fps: 30,
      durationS: 50,
      audio: join(current.runDir, NARRATION_AUDIO_PATH),
      output: join(scratch, 'composition.mp4'),
      scratchDir: scratch,
      runtime: {
        binPath: FAKE_BIN_PATH,
        browserPath: chromeExecutablePath(current.dataHomeRoot),
        configDir: paths.configDir,
        cacheDir: paths.cacheDir,
        homeDir: paths.homeDir,
        sandboxProfilePath: FAKE_PROFILE.path,
        ownerConfigDir: join(current.ownerHome, '.hyperframes'),
        // SPEC 0008 section 17.5 (rev 2): the nine sandbox inputs, as the scripted ready gate answers them.
        ownerHomeDir: current.ownerHome,
        studioRoot: FAKE_STUDIO_ROOT,
        dataHomeRoot: current.dataHomeRoot,
        hyperframesRoot: paths.root,
        chromeDir: join(paths.cacheDir, 'chrome'),
        ffmpegBin: join(FAKE_TOOLS_DIR, 'ffmpeg'),
        ffprobeBin: join(FAKE_TOOLS_DIR, 'ffprobe'),
        apiPort: 4311,
        webPort: 4310,
      },
    });
    assert.equal(HyperframesRenderRequestSchema.safeParse(request).success, true);
    assert.equal(ToolRunnerRequestSchema.safeParse(request).success, true);
  });

  it('adopts composition.mp4 into the run and reports success', async () => {
    const current = await createCompositionHarness();
    harness = current;

    const result = await current.execute();

    assert.deepEqual(result, { status: 'reported-success', summary: 'Composição de 50.0 s renderizada.', models: [] });
    assert.equal(await readFile(current.compositionOutputPath, 'utf8'), 'fake composition bytes');
  });

  it('records the render cost', async () => {
    const current = await createCompositionHarness();
    harness = current;

    await current.execute();

    assert.equal(current.ledger.records.length, 1);
    const recorded = current.ledger.records[0];
    if (recorded === undefined || recorded.session.kind !== 'render') return assert.fail('expected one render cost session');
    assert.equal(recorded.runId, current.context.runId);
    assert.equal(recorded.runDir, current.runDir);
    assert.equal(recorded.session.provider, 'render');
    assert.equal(recorded.session.stepKey, STEP_KEY);
    assert.equal(recorded.session.renderSeconds, RENDER_SECONDS);
    assert.equal(recorded.session.usd, RENDER_SECONDS * PRICE_PER_RENDER_SECOND);
  });

  it('reports the HyperFrames render activity', async () => {
    const current = await createCompositionHarness();
    harness = current;

    await current.execute();

    assert.deepEqual(current.activities, [{ kind: 'tool', text: `Renderizando o modelo ${COMPOSITION_REF} (HyperFrames).` }]);
  });

  it('removes the scratch copy once the render is adopted', async () => {
    const current = await createCompositionHarness();
    harness = current;

    await current.execute();

    const request = onlyRequest(current.runner, 'hyperframes-render');
    assert.equal(existsSync(request.scratchDir), false);
  });

  it('logs render-finished with the pin, ok, renderSeconds and variableCount', async () => {
    const current = await createCompositionHarness();
    harness = current;

    await current.execute();

    assert.deepEqual(eventRecords(current.logs, 'hyperframes.render-finished'), [
      {
        event: 'hyperframes.render-finished',
        runId: current.context.runId,
        stepKey: STEP_KEY,
        templateRef: COMPOSITION_REF,
        pin: HYPERFRAMES_PIN,
        ok: true,
        renderSeconds: RENDER_SECONDS,
        variableCount: 0,
      },
    ]);
  });

  it('turns a runner failure into a retryable tool failure that adopts nothing and records no cost', async () => {
    const current = await createCompositionHarness();
    harness = current;
    current.runner.reply = { status: 'failed', kind: 'tool', message: 'hyperframes-render failed (tool)' };

    const result = await current.execute();

    assert.deepEqual(failureOf(result), { class: 'retryable', kind: 'tool', message: 'A ferramenta local falhou: hyperframes-render failed (tool).' });
    assert.equal(existsSync(current.compositionOutputPath), false);
    assert.deepEqual(current.ledger.records, []);
    assert.deepEqual(
      eventRecords(current.logs, 'hyperframes.render-finished').map((event) => [event.ok, event.renderSeconds]),
      [[false, null]],
    );
  });
});
