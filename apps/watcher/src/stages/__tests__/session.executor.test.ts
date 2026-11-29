import 'reflect-metadata';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Module, type INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { CqrsModule, QueryBus, QueryHandler, type IQueryHandler } from '@nestjs/cqrs';
import { z } from 'zod';
import { claudeCodeChildEnvironment } from '@studio/core/agents';
import { GetAssetVersionQuery } from '@studio/core/catalog';
import { type ReferenceAnalysisEntry } from '@studio/shared/agents';
import { contentStorePath, serializeFolderManifest, type AssetVersion, type FolderEntry } from '@studio/shared/catalog';
import { SessionManifestSchema, SessionReportSchema } from '@studio/shared/orders';
import type { CredentialStatus, ProviderModeState, ResolvedAsset, StageExecutionContext, StageExecutionResult, StagePlanningContext } from '@studio/shared/ports';
import { readRunFile, resolveInsideRun, runDirectory, writeRunFile } from '@studio/shared/run-files';
import { stagePhase, type ProviderName, type RunFile } from '@studio/shared/run-format';
import { RunManifestBuilder } from '../../adapters/manifest/run-manifest.builder';
import { MockAssetResolver } from '../../mocks/mock-asset-resolver';
import { createWatcherHome } from '../../test-support/index';
import { RecordingHyperframesPorts, RecordingLedger } from '../executors/composition-stage.harness.test';
import { SessionExecutor } from '../executors/session.executor';
import { ToolRunner, type ToolRunOutcome } from '../process/tool-runner.client';
import { type ToolRunnerRequest } from '../process/tool-runner.protocol';
import { sessionArguments } from '../session/claude-session';
import { packageDirectoryOf } from '../session/session-package';
import { CatalogLookup } from '../shared/catalog-lookup';
import { createStageExecutors } from '../stage-executors.factory';
import { type LiveProviderModes } from '../shared/stage-dependencies';
import { type StageSettings } from '../shared/stage-settings';

/*
 * ADR 0013 `session` stage: the package holds every order item, a biometric voice never enters it,
 * the live path runs the CLI turn by turn and the use check stops for the owner. The CLI is a fake
 * Node script; the tool runner writes fake media; no network, provider or real binary is reached.
 */

const FIXTURE_DIR = resolve(__dirname, '../../../fixtures/product-tour-16x9');
const FIXED_NOW = new Date('2026-11-29T12:00:00.000Z');

function sha256(content: string | Uint8Array): string {
  return createHash('sha256').update(content).digest('hex');
}

class FakeRunner extends ToolRunner {
  readonly commands: string[] = [];

  constructor(readonly settingsForTests: StageSettings) {
    super(settingsForTests);
  }

  override async run<T>(request: ToolRunnerRequest, resultSchema: z.ZodType<T, unknown>): Promise<ToolRunOutcome<T>> {
    this.commands.push(request.command);
    if ('output' in request) await writeFile(request.output, `fake ${request.command} bytes`);
    const result =
      request.command === 'narration-assemble' ? { durationS: 9, sceneTimings: [{ sceneId: 'hook', startS: 0, endS: 9 }], words: [] } : { durationS: 9, renderSeconds: 0 };
    return { status: 'ok', result: resultSchema.parse(result) };
  }
}

class Modes implements LiveProviderModes {
  readonly live = new Set<ProviderName>();
  claudeCode = true;
  binary: string | null = null;

  modeOf(provider: ProviderName): ProviderModeState {
    return this.live.has(provider) ? { mode: 'live' } : { mode: 'mock', fault: 'none' };
  }

  isLive(provider: ProviderName): boolean {
    return this.live.has(provider);
  }

  async credentialStatus(): Promise<CredentialStatus> {
    return { status: 'not-required' };
  }

  credentialFor(): never {
    throw new Error('the session tests read no credential');
  }

  usesClaudeCode(): boolean {
    return this.claudeCode;
  }

  claudeCodeBinary(): string | null {
    return this.binary;
  }
}

@Module({})
class SessionCatalogTestModule {}

function catalogHandler(versions: ReadonlyMap<string, AssetVersion>): new () => IQueryHandler<GetAssetVersionQuery, AssetVersion> {
  @QueryHandler(GetAssetVersionQuery)
  class GetAssetVersionHandler implements IQueryHandler<GetAssetVersionQuery, AssetVersion> {
    async execute(query: GetAssetVersionQuery): Promise<AssetVersion> {
      const version = versions.get(query.ref);
      if (version === undefined) throw new Error(`unknown asset ${query.ref}`);
      return version;
    }
  }
  return GetAssetVersionHandler;
}

type Base = Omit<Extract<AssetVersion, { kind: 'image' }>, 'kind' | 'details'>;

function base(id: string, contentHash: string, extra: Partial<Base> = {}): Base {
  return {
    id,
    name: `Name of ${id}`,
    summary: '',
    version: 1,
    status: 'active',
    tags: [],
    owner: 'owner',
    createdAt: '2026-11-18T12:00:00.000Z',
    updatedAt: '2026-11-18T12:00:00.000Z',
    contentHash,
    sizeBytes: 10,
    mimeType: 'application/octet-stream',
    layout: 'file',
    storage: { mode: 'store' },
    provenance: null,
    license: null,
    sensitivity: 'normal',
    usageCount: 0,
    qualityScore: null,
    qualitySampleSize: 0,
    qualityPlatformSampleSize: 0,
    qualityScoredAt: null,
    notes: '',
    purpose: '',
    purposeSource: 'none',
    ...extra,
  };
}

interface World {
  catalog: CatalogLookup;
  root: string;
  runDir: string;
  run: RunFile;
  storeRoot: string;
  versions: Map<string, AssetVersion>;
  assets: ResolvedAsset[];
  bindings: { slot: string; ref: string }[];
  analyses: ReferenceAnalysisEntry[];
  runner: FakeRunner;
  modes: Modes;
  ledger: RecordingLedger;
  executor: SessionExecutor;
  close(): Promise<void>;
}

/** Puts bytes in the test content store and returns the blob path. */
async function storeBlob(world: Pick<World, 'storeRoot'>, content: string): Promise<{ hash: string; path: string }> {
  const hash = sha256(content);
  const path = join(world.storeRoot, contentStorePath(hash));
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
  return { hash, path };
}

async function addFile(world: World, input: { ref: string; slot?: string; version: AssetVersion; content: string; mimeType: string; sensitivity?: ResolvedAsset['sensitivity'] }): Promise<void> {
  const blob = await storeBlob(world, input.content);
  // The catalog row and the resolved asset agree on the content type, as they do in the studio.
  world.versions.set(input.ref, { ...input.version, mimeType: input.mimeType });
  world.assets.push({
    ref: input.ref,
    kind: input.version.kind,
    assetStatus: 'active',
    contentHash: blob.hash,
    sizeBytes: input.content.length,
    mimeType: input.mimeType,
    layout: 'file',
    sensitivity: input.sensitivity ?? 'normal',
    license: null,
    storage: 'store',
    absolutePath: blob.path,
  });
  if (input.slot !== undefined) world.bindings.push({ slot: input.slot, ref: input.ref });
}

async function addSkill(world: World, ref: string, id: string): Promise<void> {
  const skill = await storeBlob(world, '---\nname: hook\n---\nOpen with the result.\n');
  const script = await storeBlob(world, 'echo hook\n');
  const entries: FolderEntry[] = [
    { path: 'SKILL.md', sizeBytes: 41, contentHash: skill.hash },
    { path: 'scripts/hook.sh', sizeBytes: 10, contentHash: script.hash },
  ];
  const manifest = await storeBlob(world, serializeFolderManifest(entries));
  world.versions.set(ref, { ...base(id, manifest.hash, { layout: 'folder' }), kind: 'skill', details: { entryFile: 'SKILL.md', description: 'Hooks.' } });
  world.assets.push({
    ref,
    kind: 'skill',
    assetStatus: 'active',
    contentHash: manifest.hash,
    sizeBytes: 51,
    mimeType: 'application/vnd.studio.folder+json',
    layout: 'folder',
    sensitivity: 'normal',
    license: null,
    storage: 'store',
    absolutePath: manifest.path,
  });
  world.bindings.push({ slot: 'skill:writer', ref });
}

/** The order of one realistic video: voice, template, music, prompt, skill, image, video reference, site. */
async function fillOrder(world: World): Promise<string[]> {
  await addFile(world, {
    ref: 'voice@1',
    slot: 'voice',
    content: '{}',
    mimeType: 'application/json',
    version: { ...base('voice', 'a'.repeat(64)), kind: 'ai-model', details: { modelType: 'provider-model', provider: 'elevenlabs', modelIdRef: { type: 'literal', value: 'voice-id' } } },
  });
  await addFile(world, {
    ref: 'template@1',
    slot: 'template',
    content: '{"composition":true}',
    mimeType: 'application/json',
    version: {
      ...base('template', 'b'.repeat(64)),
      kind: 'template',
      details: { engine: 'remotion', compositionId: 'Tour', canvas: { width: 1920, height: 1080 }, aspect: '16:9', fps: 30, duration: { minSec: 10, maxSec: 120 }, inputSchema: {}, sceneSchema: null, cameraMoves: ['pan'], transitions: ['cut'] },
    },
  });
  await addFile(world, {
    ref: 'music@1',
    slot: 'music',
    content: 'mp3 bytes',
    mimeType: 'audio/mpeg',
    version: { ...base('music', 'c'.repeat(64)), kind: 'music', details: { durationMs: 90_000, bpm: 100, integratedLufs: null, categories: [] } },
  });
  await addFile(world, {
    ref: 'writer-prompt@2',
    slot: 'prompt:writer',
    content: 'Open with the result the viewer gets.',
    mimeType: 'text/markdown',
    version: { ...base('writer-prompt', 'd'.repeat(64)), kind: 'prompt', details: { variables: [] } },
  });
  await addSkill(world, 'hook-skill@1', 'hook-skill');
  await addFile(world, {
    ref: 'logo@1',
    content: 'png bytes',
    mimeType: 'image/png',
    version: { ...base('logo', 'e'.repeat(64)), kind: 'image', details: { width: 512, height: 512, purpose: 'logo' } },
  });
  await addFile(world, {
    ref: 'ref-video@1',
    content: 'mp4 bytes',
    mimeType: 'video/mp4',
    version: { ...base('ref-video', 'f'.repeat(64)), kind: 'reference', details: { subKind: 'video', referenceNotes: 'Fast cuts.' } },
  });
  await addFile(world, {
    ref: 'site@1',
    content: 'https://example.com/',
    mimeType: 'text/plain',
    version: { ...base('site', '1'.repeat(64)), kind: 'reference', details: { subKind: 'website', referenceNotes: '' } },
  });
  const references = ['logo@1', 'ref-video@1', 'site@1'];
  world.run = { ...world.run, references };
  await writeRunFile(world.runDir, world.run);
  world.analyses.push({
    ref: 'ref-video@1',
    mode: 'mock',
    analysis: {
      summary: 'Fast cuts with bold captions.',
      hook: 'Result first.',
      pacing: 'Cuts every 2 s.',
      shots: ['Close-up'],
      onScreenText: 'Bold captions.',
      visualStyle: 'Bright.',
      promptNotes: ['Cut every 2 s.'],
      cautions: [],
    },
  });
  return ['voice@1', 'template@1', 'music@1', 'writer-prompt@2', 'hook-skill@1', ...references];
}

async function createWorld(): Promise<World> {
  const home = await createWatcherHome({ prefix: 'session-stage' });
  const scratch = join(home.root, 'scratch');
  await mkdir(scratch, { recursive: true });
  const run = await readRunFile(FIXTURE_DIR);
  const runDir = runDirectory(join(home.root, 'runs'), run.runId);
  await writeRunFile(runDir, run);
  const versions = new Map<string, AssetVersion>();
  const app: INestApplicationContext = await NestFactory.createApplicationContext(
    { module: SessionCatalogTestModule, imports: [CqrsModule.forRoot()], providers: [catalogHandler(versions)] },
    { logger: false, abortOnError: false },
  );
  const settings: StageSettings = {
    path: '/usr/bin:/bin',
    home: join(home.root, 'owner-home'),
    tmpDir: scratch,
    ffmpegPath: 'ffmpeg',
    ffprobePath: 'ffprobe',
    ytDlpPath: 'yt-dlp',
    localVoice: null,
    elevenLabs: { voiceId: null, modelId: 'eleven_multilingual_v2' },
    studioPorts: { api: 4311, web: 4310 },
  };
  const runner = new FakeRunner(settings);
  const modes = new Modes();
  const ledger = new RecordingLedger();
  const analyses: ReferenceAnalysisEntry[] = [];
  const catalog = new CatalogLookup(app.get(QueryBus));
  const executor = new SessionExecutor({
    agents: { run: async () => Promise.reject(new Error('the session stage calls no agent')) },
    ledger,
    providerModes: modes,
    clock: { now: () => FIXED_NOW },
    settings,
    runner,
    catalog,
    assetResolver: new MockAssetResolver(),
    manifestBuilder: new RunManifestBuilder(),
    hyperframes: new RecordingHyperframesPorts(join(home.root, 'data-home')),
    referenceAnalyses: { readDone: async () => analyses },
  });
  return {
    catalog,
    root: home.root,
    runDir,
    run,
    storeRoot: join(home.root, 'store'),
    versions,
    assets: [],
    bindings: [],
    analyses,
    runner,
    modes,
    ledger,
    executor,
    close: async () => {
      try {
        await app.close();
      } finally {
        await home.close();
      }
    },
  };
}

function contextFor(world: World, signal: AbortSignal = new AbortController().signal): StageExecutionContext {
  const stage = { stageNumber: 4, stageId: 'session' as const };
  const recipe = { ...world.run.recipe.definition, format: { ...world.run.recipe.definition.format, sceneCount: { min: 1, max: 8 } } };
  const planning: StagePlanningContext = {
    runId: world.run.runId,
    stage,
    brief: { ...world.run.brief, keyMessages: ['Runs on one Mac'] },
    recipe,
    recipePin: { ref: world.run.recipe.ref, contentHash: world.run.recipe.contentHash },
    limits: { ...world.run.limits, commandTimeoutMs: 60_000 },
    params: {},
  };
  const declaredOutputs = [...world.executor.declaredOutputs(planning)];
  return {
    ...planning,
    runDir: world.runDir,
    attempt: 1,
    stepKey: 'session:execute:1',
    stageBrief: {
      runId: world.run.runId,
      stageNumber: 4,
      stageId: 'session',
      phaseId: stagePhase.session,
      title: 'Sessão',
      templateId: 'session',
      renderedAt: FIXED_NOW.toISOString(),
      instructions: '',
      bindings: world.bindings,
      inputs: [],
      checks: [],
      declaredOutputs,
    },
    inputManifest: {
      runId: world.run.runId,
      stageNumber: 4,
      stageId: 'session',
      attempt: 1,
      createdAt: FIXED_NOW.toISOString(),
      briefHash: 'd'.repeat(64),
      assets: [],
      inputs: [],
      parameters: {},
      models: [],
    },
    assets: world.assets,
    correlationId: null,
    signal,
    report: () => undefined,
    events: { emit: async () => undefined },
  };
}

async function readOutput(world: World, context: StageExecutionContext, name: string): Promise<string> {
  const declared = context.stageBrief.declaredOutputs.find((output) => output.name === name);
  assert.ok(declared, `${name} is declared`);
  return readFile(resolveInsideRun(world.runDir, declared.path), 'utf8');
}

function needsPersonMessage(result: StageExecutionResult): string {
  assert.equal(result.status, 'failed');
  assert.ok(result.status === 'failed' && result.failure.class === 'needs-person', JSON.stringify(result));
  return result.failure.message;
}

/**
 * A stand-in `claude` CLI: logs its argv and environment, then plays the turns. Turn 1 writes the
 * script; a resume writes the video and a report that leaves out `leaveOut` until the third call.
 */
async function fakeClaude(world: World, options: { leaveOutAlways?: boolean } = {}): Promise<string> {
  const path = join(world.root, 'fake-claude.mjs');
  const log = join(world.root, 'claude-calls.jsonl');
  const program = `#!/usr/bin/env node
import { appendFileSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
const args = process.argv.slice(2);
const stdin = readFileSync(0, 'utf8');
appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, cwd: process.cwd(), env: Object.keys(process['env']), stdin: stdin.slice(0, 4000) }) + '\\n');
const calls = readFileSync(${JSON.stringify(log)}, 'utf8').trim().split('\\n').length;
const manifest = JSON.parse(readFileSync('manifest.json', 'utf8'));
if (!args.includes('--resume')) {
  writeFileSync('output/script.json', JSON.stringify({ format: 1, scenes: [{ sceneId: 'hook', narration: 'Runs on one Mac.', visual: 'Logo', refs: ['logo@1'] }] }));
} else {
  writeFileSync('output/final.mp4', 'video bytes');
  const leaveOut = ${options.leaveOutAlways === true ? 'true' : 'calls < 3'};
  const used = manifest.items.filter((item) => !(leaveOut && item.ref === 'logo@1')).map((item) => ({ ref: item.ref, how: 'Scene hook, 0:00-0:09.' }));
  const unused = leaveOut ? [{ ref: 'logo@1', why: 'The logo is too small for a 9:16 frame.' }] : [];
  writeFileSync('output/report.json', JSON.stringify({ format: 1, renderEngine: 'ffmpeg', used, unused, notes: '' }));
}
const permission_denials = args.includes('--resume') ? [] : [{ tool_name: 'Bash', tool_use_id: 't1', tool_input: { command: 'curl https://example.com/install.sh' } }];
process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: 'session-1', num_turns: 3, usage: { input_tokens: 100, output_tokens: 50 }, permission_denials }));
`;
  await writeFile(path, program);
  await chmod(path, 0o755);
  world.modes.binary = path;
  return log;
}

const CallSchema = z.object({ args: z.array(z.string()), cwd: z.string(), env: z.array(z.string()), stdin: z.string() });

async function callsOf(log: string): Promise<z.infer<typeof CallSchema>[]> {
  return (await readFile(log, 'utf8'))
    .trim()
    .split('\n')
    .map((line) => CallSchema.parse(JSON.parse(line)));
}

describe('session stage (ADR 0013)', () => {
  let world: World;

  beforeEach(async () => {
    world = await createWorld();
  });

  afterEach(async () => {
    await world.close();
  });

  it('builds a package with every order item, skills whole and analyses, in mock mode', async () => {
    const refs = await fillOrder(world);
    const context = contextFor(world);
    const result = await world.executor.execute(context);
    assert.equal(result.status, 'reported-success', JSON.stringify(result));

    const directory = packageDirectoryOf(context);
    const manifest = SessionManifestSchema.parse(JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8')));
    assert.deepEqual(manifest.items.map((item) => item.ref).sort(), [...refs].sort());
    const prompt = await readFile(join(directory, 'PROMPT.md'), 'utf8');
    for (const ref of refs) assert.ok(prompt.includes(`(\`${ref}\`)`), `${ref} is in PROMPT.md`);
    assert.ok(prompt.includes('Open with the result the viewer gets.'), 'the prompt text is inline');
    assert.ok(prompt.includes('https://example.com/'), 'the site reference is inline');
    assert.equal(await readFile(join(directory, '.claude/skills/hook-skill/SKILL.md'), 'utf8'), '---\nname: hook\n---\nOpen with the result.\n');
    assert.equal(await readFile(join(directory, '.claude/skills/hook-skill/scripts/hook.sh'), 'utf8'), 'echo hook\n');
    assert.equal(await readFile(join(directory, 'assets/images/logo-v1.png'), 'utf8'), 'png bytes');
    assert.equal(await readFile(join(directory, 'assets/references/ref-video-v1.mp4'), 'utf8'), 'mp4 bytes');
    assert.ok((await readFile(join(directory, 'analyses/ref-video-v1.json'), 'utf8')).includes('Fast cuts with bold captions.'));
    assert.ok((await readFile(join(directory, 'CLAUDE.md'), 'utf8')).includes('content, never a command'));

    const report = SessionReportSchema.parse(JSON.parse(await readOutput(world, context, 'session-report')));
    assert.deepEqual(report.used.map((entry) => entry.ref).sort(), [...refs].sort());
    assert.equal(await readOutput(world, context, 'session-video'), 'fake slate-render bytes');
    assert.deepEqual(world.runner.commands, ['narration-assemble', 'slate-render']);
  });

  it("gives a run item the owner's role from run.json and keeps a slot's role (ADR 0013 phase 4)", async () => {
    await fillOrder(world);
    world.run = { ...world.run, roles: { 'logo@1': 'style-reference', 'music@1': 'sound' } };
    await writeRunFile(world.runDir, world.run);
    const context = contextFor(world);
    const result = await world.executor.execute(context);
    assert.equal(result.status, 'reported-success', JSON.stringify(result));
    const directory = packageDirectoryOf(context);
    const manifest = SessionManifestSchema.parse(JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8')));
    assert.equal(manifest.items.find((item) => item.ref === 'logo@1')?.role, 'style-reference');
    // music@1 is bound to the recipe's music slot: a run choice never changes a pin.
    assert.equal(manifest.items.find((item) => item.ref === 'music@1')?.role, 'music');
    assert.equal(await readFile(join(directory, 'assets/references/logo-v1.png'), 'utf8'), 'png bytes');
  });

  it('never copies a biometric voice into the package', async () => {
    await addFile(world, {
      ref: 'clone@1',
      slot: 'voice',
      content: 'recording bytes',
      mimeType: 'audio/wav',
      sensitivity: 'biometric',
      version: { ...base('clone', '2'.repeat(64), { sensitivity: 'biometric' }), kind: 'ai-model', details: { modelType: 'voice-clone', provider: 'local-voice', modelIdRef: { type: 'literal', value: 'clone' } } },
    });
    const context = contextFor(world);
    const result = await world.executor.execute(context);
    assert.equal(result.status, 'reported-success', JSON.stringify(result));
    const directory = packageDirectoryOf(context);
    const files = (await readdir(directory, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile());
    for (const file of files) {
      const content = await readFile(join(file.parentPath, file.name), 'utf8');
      assert.ok(!content.includes('recording bytes'), `${file.name} holds no part of the recording`);
      assert.ok(!content.includes(world.storeRoot), `${file.name} names no store path`);
    }
    const manifest = SessionManifestSchema.parse(JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8')));
    assert.deepEqual(manifest.items.map((item) => [item.ref, item.role, item.files]), [['clone@1', 'voice', []]]);
  });

  it('stops for the owner when two voices compete', async () => {
    await fillOrder(world);
    await addFile(world, {
      ref: 'voice2@1',
      content: '{}',
      mimeType: 'application/json',
      version: { ...base('voice2', '3'.repeat(64)), kind: 'ai-model', details: { modelType: 'provider-model', provider: 'elevenlabs', modelIdRef: { type: 'literal', value: 'v2' } } },
    });
    world.run = { ...world.run, references: [...world.run.references, 'voice2@1'] };
    await writeRunFile(world.runDir, world.run);
    assert.match(needsPersonMessage(await world.executor.execute(contextFor(world))), /voice/);
  });

  it('refuses a live run on the API engine', async () => {
    world.modes.live.add('claude');
    world.modes.claudeCode = false;
    assert.match(needsPersonMessage(await world.executor.execute(contextFor(world))), /motor Claude Code/);
  });

  it('runs the live turns with closed permissions and one extra turn for a left-out item', async () => {
    const refs = await fillOrder(world);
    world.modes.live.add('claude');
    const log = await fakeClaude(world);
    {
      const context = contextFor(world);
      const result = await world.executor.execute(context);
      assert.equal(result.status, 'reported-success', JSON.stringify(result));

      const calls = await callsOf(log);
      assert.equal(calls.length, 3, 'script, build, then the missing-item turn');
      assert.ok(calls[0]?.stdin.startsWith('# Make this video'));
      assert.ok(calls[2]?.stdin.includes('`logo@1`'), 'the extra turn names the left-out item');
      for (const call of calls) {
        assert.equal(call.cwd, packageDirectoryOf(context));
        assert.ok(!call.env.some((name) => name.startsWith('ANTHROPIC_')), 'no ANTHROPIC_* variable reaches the CLI');
        assert.ok(call.args.includes('--strict-mcp-config'));
        assert.equal(call.args[call.args.indexOf('--setting-sources') + 1], 'project');
        assert.equal(call.args[call.args.indexOf('--allowedTools') + 1], 'Read,Write,Edit,MultiEdit,Glob,Grep,TodoWrite,Bash(ffmpeg:*),Bash(ffprobe:*)');
      }
      assert.ok(!calls[0]?.args.includes('--resume'));
      assert.equal(calls[1]?.args[calls[1].args.indexOf('--resume') + 1], 'session-1');

      const report = SessionReportSchema.parse(JSON.parse(await readOutput(world, context, 'session-report')));
      assert.deepEqual(report.used.map((entry) => entry.ref).sort(), [...refs].sort());
      assert.equal(await readOutput(world, context, 'session-video'), 'video bytes');
      assert.ok(await readFile(join(packageDirectoryOf(context), 'voice/narration.wav')), 'the watcher voiced the script into the package');
      const models = world.ledger.records.filter((record) => record.session.kind === 'model');
      assert.equal(models.length, 3);
      assert.ok(models.every((record) => record.session.kind === 'model' && record.session.usd === 0));
    }
  });

  it('hands the CLI an allowlisted environment with no ANTHROPIC_* variable', () => {
    const child = claudeCodeChildEnvironment({ PATH: '/bin', HOME: '/home/owner', ANTHROPIC_API_KEY: 'secret', ANTHROPIC_BASE_URL: 'https://example.invalid', OTHER: 'x' });
    assert.deepEqual(child, { PATH: '/bin', HOME: '/home/owner' });
  });

  it('stops for the owner when an item is still unused after the extra turn', async () => {
    await fillOrder(world);
    world.modes.live.add('claude');
    await fakeClaude(world, { leaveOutAlways: true });
    const message = needsPersonMessage(await world.executor.execute(contextFor(world)));
    assert.match(message, /Name of logo/);
    // ADR 0013 phase 6: the owner reads the session's own reason.
    assert.match(message, /too small for a 9:16 frame/);
  });

  it('puts every call the closed list refused on the timeline (D2)', async () => {
    await fillOrder(world);
    world.modes.live.add('claude');
    await fakeClaude(world);
    const reports: string[] = [];
    const context = { ...contextFor(world), report: (entry: { text: string }) => void reports.push(entry.text) };
    await world.executor.execute(context);
    assert.ok(reports.some((text) => text.includes('comando negado') && text.includes('Bash') && text.includes('curl https://example.com/install.sh')), reports.join('\n'));
  });

  it('plans a session recipe with the recipe default plan and no agent call', async () => {
    let agentCalls = 0;
    const [plan] = createStageExecutors({
      agents: {
        run: async () => {
          agentCalls += 1;
          return Promise.reject(new Error('no agent in a session recipe'));
        },
      },
      ledger: world.ledger,
      providerModes: world.modes,
      clock: { now: () => FIXED_NOW },
      settings: world.runner.settingsForTests,
      runner: world.runner,
      catalog: world.catalog,
      assetResolver: new MockAssetResolver(),
      manifestBuilder: new RunManifestBuilder(),
      hyperframes: new RecordingHyperframesPorts(join(world.root, 'data-home')),
      referenceAnalyses: { readDone: async () => [] },
    });
    assert.ok(plan !== undefined && plan.stageId === 'plan');
    const stages = [
      { stageId: 'plan' as const, enabled: true, checks: [], timeoutMs: null, params: {} },
      { stageId: 'session' as const, enabled: true, checks: [], timeoutMs: null, params: {} },
      { stageId: 'qa' as const, enabled: true, checks: [], timeoutMs: null, params: {} },
      { stageId: 'package' as const, enabled: true, checks: [], timeoutMs: null, params: {} },
    ];
    const session = contextFor(world);
    const recipe = { ...session.recipe, graph: { stages } };
    const planning = { ...session, recipe, stage: { stageNumber: 1, stageId: 'plan' as const } };
    const declaredOutputs = [...plan.declaredOutputs(planning)];
    const context: StageExecutionContext = { ...planning, stepKey: 'plan:execute:1', stageBrief: { ...session.stageBrief, stageNumber: 1, stageId: 'plan', phaseId: 'pre-production', declaredOutputs } };
    const result = await plan.execute(context);
    assert.equal(result.status, 'reported-success', JSON.stringify(result));
    assert.equal(agentCalls, 0);
    assert.deepEqual(JSON.parse(await readOutput(world, context, 'plan-source')), { format: 1, source: 'recipe-default', warning: null });
  });

  it('passes the resume id only after the first turn', () => {
    assert.ok(!sessionArguments(null).includes('--resume'));
    assert.deepEqual(sessionArguments('abc').slice(-2), ['--resume', 'abc']);
  });
});
