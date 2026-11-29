import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type ReferenceAnalysisEntry, type SiteAnalysis } from '@studio/shared/agents';
import {
  SessionManifestSchema,
  SessionReportSchema,
  SessionScriptSchema,
  narrationLines,
  renderBuildPrompt,
  renderMissingItemsPrompt,
  sessionPackagePaths,
  unusedItems,
  unusedReasonOf,
  type OrderConflict,
  type SessionReport,
  type SessionScript,
} from '@studio/shared/orders';
import type { StageExecutionContext, StageExecutionResult, StageFailure, StagePlanningContext } from '@studio/shared/ports';
import { newSessionId, readRunFile, resolveInsideRun } from '@studio/shared/run-files';
import { type DeclaredOutput, type ModelUse, type StageEstimate } from '@studio/shared/run-format';
import { z } from 'zod';
import { MediaWriteResultSchema, NarrationAssembleResultSchema } from '../process/tool-runner.protocol';
import { BaseStageExecutor } from '../shared/base-stage.executor';
import { boundAssets } from '../shared/catalog-lookup';
import { readSiteAnalysisInput } from '../shared/site-analysis-input';
import { narrationCharacters, priceForEstimate } from '../shared/stage-estimates';
import { stageOutput, type StageOutputSink } from '../shared/stage-io';
import { commandTimeoutMs, needsPerson, reportedSuccess, stageFailed, toolFailure, type CheckEvidenceMap } from '../shared/stage-results';
import { buildSessionPackage, type PackageSource, type SessionPackage } from '../session/session-package';
import { runSessionTurn, type SessionTurnOutcome, type SessionUsage } from '../session/claude-session';
import { planVoice, speakLines, type ReadyVoice, type VoicePlan } from '../voice/narration-voice';
import { withScratchDir } from '../shared/scratch-dir';

const JSON_MIME = 'application/json';
/** Role and model id recorded for the session's tokens (cost.json, input manifest). */
const SESSION_ROLE = 'claude-code-session';
const SESSION_MODEL_ID = 'claude-code';
const DEFAULT_BINARY = 'claude';

const texts = {
  conflicts: (conflicts: readonly OrderConflict[]): string =>
    `O pedido tem itens que não cabem juntos num vídeo: ${conflicts.map((conflict) => `${conflict.refs.length} itens com o papel ${conflict.role} (${conflict.refs.join(', ')})`).join('; ')}.`,
  conflictsWhatToDo: 'Deixe um item de cada papel (uma voz, um template, um kit de marca, uma música) e crie a execução de novo.',
  wrongEngine: 'A etapa Sessão Claude Code precisa do motor Claude Code, e o Claude está configurado para a API.',
  wrongEngineWhatToDo: 'Defina ENGINEOS_VIDEO_CREATOR_CLAUDE_ENGINE=claude-code, reinicie o watcher e retome a execução.',
  notInstalled: 'O Claude Code não pôde ser iniciado neste Mac.',
  notInstalledWhatToDo: 'Instale o Claude Code e entre na sua conta, ou defina ENGINEOS_VIDEO_CREATOR_CLAUDE_BIN com o caminho dele, e retome a execução.',
  noScript: 'A sessão terminou sem um output/script.json válido, mesmo depois de uma segunda chance.',
  noVideo: 'A sessão terminou sem output/final.mp4 ou sem um output/report.json válido.',
  unused: (items: readonly { name: string; why: string | null }[]): string =>
    `O vídeo não usa todos os itens do pedido, mesmo depois de uma segunda chance: ${items.map((item) => (item.why === null ? `${item.name} (a sessão não disse por quê)` : `${item.name} (motivo da sessão: ${item.why})`)).join('; ')}.`,
  denied: (tool: string, attempt: string): string => `Claude Code: comando negado pela lista fechada (${tool})${attempt === '' ? '' : `: ${attempt}`}.`,
  unusedWhatToDo: 'Abra o pacote da sessão, veja o relatório e decida: retome para tentar de novo ou tire esses itens do pedido.',
  invalidOutput: 'Corrija o que a sessão deixou no pacote ou retome a execução para tentar de novo.',
};

/** What the session left in `output/` after the build turn. */
type Delivery = { status: 'ok'; report: SessionReport; videoPath: string } | { status: 'missing' };

/**
 * `session` (ADR 0013): one Claude Code session makes the whole video from every item of the
 * order. Turn 1 writes the script; the watcher voices it (the key and the clone never enter the
 * package); turn 2 builds the video; the use check gives one more turn for items left out, then
 * stops for the owner (D7). In mock mode no CLI starts: a slate video carries the mock narration.
 */
export class SessionExecutor extends BaseStageExecutor {
  readonly stageId = 'session';
  protected readonly faultProvider = 'claude';

  async estimate(context: StagePlanningContext): Promise<StageEstimate> {
    const ttsChars = narrationCharacters(context);
    const provider = this.dependencies.providerModes.isLive('elevenlabs') ? 'elevenlabs' : this.dependencies.providerModes.isLive('local-voice') ? 'local-voice' : null;
    // The session's own tokens ride the signed-in subscription and price at zero (ADR 0011 decision 6).
    const usd = provider === null ? 0 : priceForEstimate(this.dependencies.ledger, { kind: 'tts', provider, characters: ttsChars });
    return { tokens: 0, ttsChars, renderSec: 0, usd };
  }

  declaredOutputs(context: StagePlanningContext): readonly DeclaredOutput[] {
    return [
      stageOutput(context.stage, 'session-video', 'final.mp4', 'video/mp4'),
      stageOutput(context.stage, 'session-report', 'report.json', JSON_MIME),
      stageOutput(context.stage, 'session-script', 'script.json', JSON_MIME),
      stageOutput(context.stage, 'session-manifest', 'manifest.json', JSON_MIME),
      { ...stageOutput(context.stage, 'session-narration', 'narration.wav', 'audio/wav'), optional: true },
    ];
  }

  protected async checkEvidence(): Promise<CheckEvidenceMap> {
    return new Map();
  }

  protected async run(context: StageExecutionContext, outputs: StageOutputSink): Promise<StageExecutionResult> {
    const ownerStop = (message: string, whatToDo: string): StageExecutionResult =>
      stageFailed(needsPerson({ kind: 'needs-person', stepKey: context.stepKey }, message, whatToDo));
    const modes = this.dependencies.providerModes;
    const live = modes.isLive('claude');
    if (live && modes.usesClaudeCode?.() !== true) return ownerStop(texts.wrongEngine, texts.wrongEngineWhatToDo);

    context.report({ kind: 'text', text: 'Montando o pacote da sessão com todos os itens do pedido.' });
    const built = await buildSessionPackage({
      context,
      sources: await this.sources(context),
      referenceAnalyses: await this.referenceAnalyses(context),
      siteAnalysis: await this.siteAnalysis(context),
    });
    if (built.status === 'conflicts') return ownerStop(texts.conflicts(built.conflicts), texts.conflictsWhatToDo);
    const pkg = built.package;
    await outputs.writeJson('session-manifest', SessionManifestSchema, pkg.manifest);

    return live ? this.liveSession(context, outputs, pkg, ownerStop) : this.mockSession(context, outputs, pkg);
  }

  // --- live --------------------------------------------------------------------------------

  private async liveSession(
    context: StageExecutionContext,
    outputs: StageOutputSink,
    pkg: SessionPackage,
    ownerStop: (message: string, whatToDo: string) => StageExecutionResult,
  ): Promise<StageExecutionResult> {
    // Wall-clock time: the CLI runner compares the deadline with `Date.now()`, not the engine clock.
    const deadlineMs = Date.now() + commandTimeoutMs(context);
    const binary = this.dependencies.providerModes.claudeCodeBinary?.() ?? DEFAULT_BINARY;
    const models: ModelUse[] = [{ role: SESSION_ROLE, modelId: SESSION_MODEL_ID }];
    let sessionId: string | null = null;

    const turn = async (prompt: string, label: string): Promise<StageExecutionResult | null> => {
      context.report({ kind: 'tool', text: `Claude Code: ${label}.` });
      const startedAt = this.dependencies.clock.now();
      const outcome: SessionTurnOutcome = await runSessionTurn({ binary, packageDirectory: pkg.directory, prompt, resumeSessionId: sessionId, signal: context.signal, deadlineMs });
      if (outcome.status === 'not-installed') return ownerStop(texts.notInstalled, texts.notInstalledWhatToDo);
      if (outcome.status === 'failed') return stageFailed(outcome.failure, models);
      sessionId = outcome.sessionId;
      await this.recordTokens(context, outcome.usage, startedAt);
      // D2: a call outside the closed list was refused by the CLI; the owner sees each one on the timeline.
      for (const denial of outcome.denials) context.report({ kind: 'tool', text: texts.denied(denial.tool, denial.attempt) });
      return null;
    };

    const first = await turn(await readFile(join(pkg.directory, sessionPackagePaths.prompt), 'utf8'), 'lendo o pedido e escrevendo o roteiro');
    if (first !== null) return first;
    let script = await readScript(pkg.directory);
    if (script.status === 'invalid') {
      const retry = await turn(`\`${sessionPackagePaths.script}\` is missing or does not match the shape in PROMPT.md: ${script.problem}. Write it again, then stop.`, 'corrigindo o roteiro');
      if (retry !== null) return retry;
      script = await readScript(pkg.directory);
    }
    if (script.status === 'invalid') return stageFailed({ class: 'retryable', kind: 'invalid-output', message: texts.noScript }, models);
    await outputs.writeJson('session-script', SessionScriptSchema, script.script);

    const narration = await this.voiceScript(context, outputs, pkg, script.script);
    if (narration.status === 'failed') return stageFailed(narration.failure, models);

    const build = await turn(renderBuildPrompt(narration.status === 'voiced' ? { audio: narration.audio, timings: narration.timings } : null), 'montando e renderizando o vídeo');
    if (build !== null) return build;
    let delivery = await readDelivery(pkg.directory);
    let missing = delivery.status === 'ok' ? unusedItems(pkg.manifest, delivery.report) : [];
    if (delivery.status === 'missing' || missing.length > 0) {
      const prompt =
        delivery.status === 'missing'
          ? `\`${sessionPackagePaths.video}\` or a valid \`${sessionPackagePaths.report}\` is missing. Finish the video and the report as CLAUDE.md says.`
          : renderMissingItemsPrompt(missing);
      const again = await turn(prompt, 'completando os itens que faltaram');
      if (again !== null) return again;
      delivery = await readDelivery(pkg.directory);
      missing = delivery.status === 'ok' ? unusedItems(pkg.manifest, delivery.report) : [];
    }
    if (delivery.status === 'missing') return stageFailed({ class: 'retryable', kind: 'invalid-output', message: texts.noVideo }, models);
    if (missing.length > 0) {
      // The report still goes in the run, so the review shows what the session said about each item.
      await outputs.writeJson('session-report', SessionReportSchema, delivery.report);
      const { report } = delivery;
      return ownerStop(texts.unused(missing.map((item) => ({ name: item.name, why: unusedReasonOf(report, item.ref) }))), texts.unusedWhatToDo);
    }

    await outputs.adoptFile('session-video', delivery.videoPath);
    await outputs.writeJson('session-report', SessionReportSchema, delivery.report);
    return reportedSuccess(`Vídeo feito pela sessão Claude Code com ${pkg.manifest.items.length} item(ns) do pedido, todos usados (${delivery.report.renderEngine}).`, models);
  }

  /**
   * Voices the script between turn 1 and turn 2 with the planner of the `narration` stage, so the
   * ElevenLabs key and the clone's recording stay in the watcher (D3).
   */
  private async voiceScript(
    context: StageExecutionContext,
    outputs: StageOutputSink,
    pkg: SessionPackage,
    script: SessionScript,
  ): Promise<{ status: 'voiced'; audio: string; timings: string; durationS: number } | { status: 'silent' } | { status: 'failed'; failure: StageFailure }> {
    const lines = narrationLines(script);
    if (pkg.voice === null || lines.length === 0) return { status: 'silent' };
    const voiceContext = withVoiceBinding(context, pkg.voice);
    const voice = await planVoice(voiceContext, this.dependencies);
    if (voice.status === 'refused') return { status: 'failed', failure: voice.failure };
    return this.speak(voiceContext, outputs, pkg, voice, lines);
  }

  private async speak(
    context: StageExecutionContext,
    outputs: StageOutputSink,
    pkg: SessionPackage,
    voice: ReadyVoice,
    lines: readonly { sceneId: string; text: string }[],
  ): Promise<{ status: 'voiced'; audio: string; timings: string; durationS: number } | { status: 'failed'; failure: StageFailure }> {
    const characters = lines.reduce((total, line) => total + line.text.length, 0);
    let usd = 0;
    if (voice.engine !== 'mock') {
      try {
        usd = this.dependencies.ledger.priceUsd({ kind: 'tts', provider: voice.provider, characters });
      } catch {
        return { status: 'failed', failure: needsPerson({ kind: 'needs-person', stepKey: context.stepKey }, 'A voz escolhida não tem preço na tabela de custos.', 'Atualize a tabela de preços e retome a execução.') };
      }
    }
    context.report({ kind: 'tool', text: `Narrando ${lines.length} cena(s) (${voice.engine}).` });
    return withScratchDir(this.dependencies.settings, async (directory) => {
      const spoken = await speakLines({ context, dependencies: this.dependencies, voice, lines }, directory);
      if (spoken.status === 'failed') return { status: 'failed' as const, failure: spoken.failure };
      await this.dependencies.ledger.record({
        runId: context.runId,
        runDir: context.runDir,
        session: { kind: 'tts', sessionId: newSessionId(), stepKey: context.stepKey, provider: voice.provider, characters, usd, at: this.dependencies.clock.now().toISOString() },
      });
      const output = join(directory, 'narration.wav');
      const assembled = await this.dependencies.runner.run({ command: 'narration-assemble', clips: spoken.clips, output }, NarrationAssembleResultSchema, {
        signal: context.signal,
        timeoutMs: commandTimeoutMs(context),
        readRoots: [context.runDir],
      });
      if (assembled.status === 'failed') return { status: 'failed' as const, failure: toolFailure(assembled, context) };
      await outputs.adoptFile('session-narration', output);
      const audio = `${sessionPackagePaths.voice}/narration.wav`;
      const timings = `${sessionPackagePaths.voice}/timings.json`;
      await mkdir(join(pkg.directory, sessionPackagePaths.voice), { recursive: true });
      await copyFile(output, join(pkg.directory, audio));
      const { durationS, sceneTimings } = assembled.result;
      await writeFile(join(pkg.directory, timings), `${JSON.stringify({ durationS, scenes: sceneTimings }, null, 2)}\n`);
      return { status: 'voiced' as const, audio, timings, durationS };
    });
  }

  // --- mock --------------------------------------------------------------------------------

  /** No CLI, no network: a script from the brief, the mock voice, a slate video, every item marked used. */
  private async mockSession(context: StageExecutionContext, outputs: StageOutputSink, pkg: SessionPackage): Promise<StageExecutionResult> {
    const refs = pkg.manifest.items.map((item) => item.ref);
    const messages = context.brief.keyMessages.length > 0 ? context.brief.keyMessages : [context.brief.topic];
    const script: SessionScript = {
      format: 1,
      scenes: messages.slice(0, 40).map((message, index) => ({ sceneId: `scene-${index + 1}`, narration: message, visual: 'Simulado: slate do estúdio.', refs })),
    };
    await writeFile(join(pkg.directory, sessionPackagePaths.script), `${JSON.stringify(script, null, 2)}\n`);
    await outputs.writeJson('session-script', SessionScriptSchema, script);

    // An order with no voice still gets the mock voice here, so the slate has a sound track.
    const voiceContext = pkg.voice === null ? context : withVoiceBinding(context, pkg.voice);
    const voice: VoicePlan = pkg.voice === null ? { status: 'ready', engine: 'mock', provider: 'local-voice' } : await planVoice(voiceContext, this.dependencies);
    if (voice.status === 'refused') return stageFailed(voice.failure);
    const spoken = await this.speak(voiceContext, outputs, pkg, voice, narrationLines(script));
    if (spoken.status === 'failed') return stageFailed(spoken.failure);

    const { canvas, fps, duration } = context.recipe.format;
    // The slate lasts the brief's target inside the recipe range, so the technical QA measures a real length.
    const durationS = Math.min(duration.maxSec, Math.max(duration.minSec, context.brief.targetDurationSec, spoken.durationS));
    const video = join(pkg.directory, sessionPackagePaths.video);
    const rendered = await withScratchDir(this.dependencies.settings, async (directory) => {
      const output = join(directory, 'final.mp4');
      const result = await this.dependencies.runner.run(
        { command: 'slate-render', width: canvas.width, height: canvas.height, fps, durationS, audio: resolveInsideRun(context.runDir, outputs.pathOf('session-narration')), output },
        MediaWriteResultSchema,
        { signal: context.signal, timeoutMs: commandTimeoutMs(context), readRoots: [context.runDir] },
      );
      if (result.status === 'ok') await copyFile(output, video);
      return result;
    });
    if (rendered.status === 'failed') return stageFailed(toolFailure(rendered, context));
    const report: SessionReport = { format: 1, renderEngine: 'mock-slate', used: refs.map((ref) => ({ ref, how: 'Simulado: o modo mock não chama o Claude Code.' })), unused: [], notes: 'Simulado.' };
    await writeFile(join(pkg.directory, sessionPackagePaths.report), `${JSON.stringify(report, null, 2)}\n`);
    await outputs.adoptFile('session-video', video);
    await outputs.writeJson('session-report', SessionReportSchema, report);
    return reportedSuccess(`Simulado: pacote da sessão com ${refs.length} item(ns) montado; vídeo de slate com a narração simulada.`);
  }

  // --- inputs ------------------------------------------------------------------------------

  /** Every item of the order: the recipe's bindings, then the run's references (ADR 0013 decision 1). */
  private async sources(context: StageExecutionContext): Promise<PackageSource[]> {
    const sources: PackageSource[] = [];
    for (const bound of boundAssets(context)) {
      sources.push({ ref: bound.asset.ref, slot: bound.slot, asset: bound.asset, version: await this.dependencies.catalog.version(bound.asset.ref), chosenRole: null });
    }
    const run = await readRunFile(context.runDir);
    for (const ref of run.references) {
      const asset = context.assets.find((candidate) => candidate.ref === ref);
      if (asset === undefined || sources.some((source) => source.ref === ref)) continue;
      sources.push({ ref, slot: null, asset, version: await this.dependencies.catalog.version(ref), chosenRole: run.roles?.[ref] ?? null });
    }
    return sources;
  }

  /** Every kept analysis of the run's references, with no cap: the package is not a packet. */
  private async referenceAnalyses(context: StageExecutionContext): Promise<ReferenceAnalysisEntry[]> {
    const run = await readRunFile(context.runDir);
    return run.references.length === 0 ? [] : this.dependencies.referenceAnalyses.readDone(run.references);
  }

  private async siteAnalysis(context: StageExecutionContext): Promise<SiteAnalysis | null> {
    const input = await readSiteAnalysisInput(context);
    return input.status === 'present' ? input.analysis : null;
  }

  private async recordTokens(context: StageExecutionContext, usage: SessionUsage, startedAt: Date): Promise<void> {
    await this.dependencies.ledger.record({
      runId: context.runId,
      runDir: context.runDir,
      session: {
        kind: 'model',
        sessionId: newSessionId(),
        callIndex: 1,
        stepKey: context.stepKey,
        role: SESSION_ROLE,
        provider: 'claude',
        modelId: SESSION_MODEL_ID,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cacheReadTokens: usage.cacheReadTokens,
        cacheWriteTokens: usage.cacheWriteTokens,
        // The signed-in subscription is not billed per call (ADR 0011 decision 6).
        usd: 0,
        outcome: 'ok',
        startedAt: startedAt.toISOString(),
        endedAt: this.dependencies.clock.now().toISOString(),
      },
    });
  }
}

/** The stage context with the order's voice as the `voice` binding, so `planVoice` finds it. */
function withVoiceBinding(context: StageExecutionContext, voice: { ref: string; slot: string | null }): StageExecutionContext {
  if (voice.slot !== null) return context;
  const bindings = context.stageBrief.bindings.filter((binding) => binding.slot !== 'voice');
  return { ...context, stageBrief: { ...context.stageBrief, bindings: [...bindings, { slot: 'voice', ref: voice.ref }] } };
}

async function readJson<T>(path: string, schema: z.ZodType<T, unknown>): Promise<{ status: 'ok'; value: T } | { status: 'invalid'; problem: string }> {
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch {
    return { status: 'invalid', problem: 'the file does not exist' };
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { status: 'invalid', problem: 'the file is not JSON' };
  }
  const parsed = schema.safeParse(json);
  if (parsed.success) return { status: 'ok', value: parsed.data };
  return { status: 'invalid', problem: parsed.error.issues.slice(0, 5).map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`).join('; ') };
}

async function readScript(directory: string): Promise<{ status: 'ok'; script: SessionScript } | { status: 'invalid'; problem: string }> {
  const read = await readJson(join(directory, sessionPackagePaths.script), SessionScriptSchema);
  return read.status === 'ok' ? { status: 'ok', script: read.value } : read;
}

async function readDelivery(directory: string): Promise<Delivery> {
  const report = await readJson(join(directory, sessionPackagePaths.report), SessionReportSchema);
  const videoPath = join(directory, sessionPackagePaths.video);
  const video = await stat(videoPath).catch(() => null);
  if (report.status !== 'ok' || video === null || !video.isFile() || video.size === 0) return { status: 'missing' };
  return { status: 'ok', report: report.value, videoPath };
}

