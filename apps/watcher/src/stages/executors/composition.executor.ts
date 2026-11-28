import { copyFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { PriceNotAvailableError } from '@studio/core/costs';
import { ScenesOutputSchema, ScriptOutputSchema, type ScriptOutput } from '@studio/shared/agents';
import type { StageExecutionContext, StageExecutionResult, StageFailure, StagePlanningContext } from '@studio/shared/ports';
import { newSessionId, resolveInsideRun } from '@studio/shared/run-files';
import { type DeclaredOutput, type StageEstimate, type WaitingCause } from '@studio/shared/run-format';
import { HYPERFRAMES_BACKGROUND_FILE, type HyperframesRefusalReason } from '@studio/shared/hyperframes';
import { brandKitSummary } from '../agents/packet-sources';
import { backgroundPlan } from '../composition/hyperframes-background';
import { compositionLengthS } from '../composition/hyperframes-composition-length';
import { recordRenderFinished, recordRenderRefused } from '../composition/hyperframes-events';
import { resolveLook, writeGeneratedComposition, type GeneratedSceneText } from '../composition/generated-composition';
import { type StagedFile } from '../composition/render-plan.mapper';
import { MediaWriteResultSchema, RenderResultSchema, type HyperframesRenderRequest } from '../process/tool-runner.protocol';
import { BaseStageExecutor } from '../shared/base-stage.executor';
import { withScratchDir } from '../shared/scratch-dir';
import { CapturesIndexSchema, NarrationIndexSchema, type NarrationIndex } from '../shared/stage-artifacts';
import { priceForEstimate } from '../shared/stage-estimates';
import { readOptionalStageInput, stageOutput, type StageOutputSink } from '../shared/stage-io';
import { commandTimeoutMs, needsPerson, reportedSuccess, stageFailed, toolFailure, type CheckEvidenceMap } from '../shared/stage-results';
import { hyperframesRefusalText, stageTexts } from '../shared/stage-texts';

/** Names the composition in render events and texts where a template ref used to go. */
const STUDIO_COMPOSITION_REF = 'studio-composition';

type RenderOutcome = { status: 'ok'; renderSeconds: number } | { status: 'failed'; failure: StageFailure };

/**
 * `composition`: the studio's own HyperFrames composition, built from the director's look on the
 * recipe's canvas (render provider live), or a local ffmpeg slate carrying the narration (mock).
 * Renders read only copies staged in a private scratch folder, never the run directly.
 */
export class CompositionExecutor extends BaseStageExecutor {
  readonly stageId = 'composition';
  protected readonly faultProvider = 'render';

  async estimate(context: StagePlanningContext): Promise<StageEstimate> {
    const renderSec = context.brief.targetDurationSec;
    const usd = this.isLive('render') ? priceForEstimate(this.dependencies.ledger, { kind: 'render', renderSeconds: renderSec }) : 0;
    return { tokens: 0, ttsChars: 0, renderSec, usd };
  }

  declaredOutputs(context: StagePlanningContext): readonly DeclaredOutput[] {
    return [stageOutput(context.stage, 'composition', 'composition.mp4', 'video/mp4')];
  }

  protected async checkEvidence(): Promise<CheckEvidenceMap> {
    return new Map();
  }

  protected async run(context: StageExecutionContext, outputs: StageOutputSink): Promise<StageExecutionResult> {
    const narration = await readOptionalStageInput(context, 'narration-index', NarrationIndexSchema);
    if (narration === null) return this.ownerStop(context, stageTexts.missingInput('narration-index'), stageTexts.missingInputWhatToDo);
    const outcome = this.isLive('render') ? await this.renderComposed(context, outputs, narration) : await this.renderSlate(context, outputs, narration);
    if (outcome.status === 'failed') return stageFailed(outcome.failure);
    return reportedSuccess(`Composição de ${narration.durationS.toFixed(1)} s renderizada.`);
  }

  private async renderSlate(context: StageExecutionContext, outputs: StageOutputSink, narration: NarrationIndex): Promise<RenderOutcome> {
    context.report({ kind: 'tool', text: 'Gerando composição simulada local.' });
    const { canvas, fps } = context.recipe.format;
    return withScratchDir(this.dependencies.settings, async (directory): Promise<RenderOutcome> => {
      const output = join(directory, 'composition.mp4');
      const result = await this.dependencies.runner.run(
        {
          command: 'slate-render',
          width: canvas.width,
          height: canvas.height,
          fps,
          durationS: narration.durationS,
          audio: resolveInsideRun(context.runDir, narration.audioPath),
          output,
        },
        MediaWriteResultSchema,
        { signal: context.signal, timeoutMs: commandTimeoutMs(context), readRoots: [context.runDir] },
      );
      if (result.status === 'failed') return { status: 'failed', failure: toolFailure(result, context) };
      await outputs.adoptFile('composition', output);
      return { status: 'ok', renderSeconds: 0 };
    });
  }

  /**
   * The studio's own HyperFrames composition, built from the director's look on the recipe's canvas
   * and frame rate (no template): runtime gate, price, then one sandboxed `hyperframes-render`.
   */
  private async renderComposed(context: StageExecutionContext, outputs: StageOutputSink, narration: NarrationIndex): Promise<RenderOutcome> {
    const { settings, hyperframes, runner } = this.dependencies;
    const subject = { runId: context.runId, stepKey: context.stepKey, templateRef: STUDIO_COMPOSITION_REF };
    const refuse = (reason: HyperframesRefusalReason): RenderOutcome => {
      recordRenderRefused(subject, reason);
      const text = hyperframesRefusalText(reason, STUDIO_COMPOSITION_REF);
      return { status: 'failed', failure: this.ownerFailure(context, text.message, text.whatToDo) };
    };
    const runtime = await hyperframes.renderRuntime(settings);
    if (runtime.status === 'refused') return refuse(runtime.reason);
    const script = await readOptionalStageInput(context, 'script', ScriptOutputSchema);
    if (script === null) return { status: 'failed', failure: this.ownerFailure(context, stageTexts.missingInput('script'), stageTexts.missingInputWhatToDo) };
    const scenes = await readOptionalStageInput(context, 'scenes', ScenesOutputSchema);
    const brandKit = await brandKitSummary(context, this.dependencies.catalog);
    const look = resolveLook(scenes?.look, brandKit?.palette[0]?.hex ?? null);
    const pricing = this.renderPrice(context, narration.durationS);
    if (pricing.status === 'refused') return { status: 'failed', failure: pricing.failure };

    const { canvas, fps } = context.recipe.format;
    const rendered = await withScratchDir(settings, async (directory): Promise<RenderOutcome> => {
      const templateDir = join(directory, 'template');
      const lengthS = compositionLengthS(narration.durationS);
      const withBackground = look.background !== 'none';
      const issues = await writeGeneratedComposition(templateDir, {
        canvas,
        fps,
        lengthS,
        look,
        title: script.title,
        disclosure: disclosureLine(context),
        scenes: sceneTexts(script, narration),
        withBackground,
      });
      if (issues.length > 0) return refuse('template-not-self-contained');
      const background = withBackground ? await this.stageBackground(context, narration, lengthS, join(directory, 'media-src')) : null;
      context.report({ kind: 'tool', text: stageTexts.hyperframesRendering(STUDIO_COMPOSITION_REF) });
      const output = join(directory, 'composition.mp4');
      const result = await runner.run(
        {
          command: 'hyperframes-render',
          templateDir,
          variables: {},
          width: canvas.width,
          height: canvas.height,
          fps,
          durationS: narration.durationS,
          audio: resolveInsideRun(context.runDir, narration.audioPath),
          output,
          scratchDir: directory,
          ...(background === null ? {} : { background }),
          runtime: runtime.runtime,
        },
        RenderResultSchema,
        { signal: context.signal, timeoutMs: commandTimeoutMs(context), readRoots: [context.runDir] },
      );
      if (result.status === 'failed') {
        recordRenderFinished(subject, { ok: false, renderSeconds: null, variableCount: 0 });
        return { status: 'failed', failure: toolFailure(result, context) };
      }
      await outputs.adoptFile('composition', output);
      recordRenderFinished(subject, { ok: true, renderSeconds: result.result.renderSeconds, variableCount: 0 });
      return { status: 'ok', renderSeconds: result.result.renderSeconds };
    });
    if (rendered.status === 'ok') await this.recordRender(context, rendered.renderSeconds);
    return rendered;
  }

  /**
   * The picture behind the text: each directed scene's capture or bound image, copied into the
   * private scratch folder (the runner reads nothing else) and cut by the runner into one clip.
   */
  private async stageBackground(
    context: StageExecutionContext,
    narration: NarrationIndex,
    lengthS: number,
    mediaDir: string,
  ): Promise<HyperframesRenderRequest['background']> {
    const scenes = await readOptionalStageInput(context, 'scenes', ScenesOutputSchema);
    const captures = await readOptionalStageInput(context, 'captures-index', CapturesIndexSchema);
    const plan = backgroundPlan({ runDirPathOf: (path) => resolveInsideRun(context.runDir, path), scenes, captures, narration, assets: context.assets });
    await stageFiles(mediaDir, plan.files);
    const shown = plan.segments.filter((segment) => segment.name !== null).length;
    context.report({ kind: 'tool', text: stageTexts.hyperframesBackground(shown, plan.segments.length) });
    return {
      file: HYPERFRAMES_BACKGROUND_FILE,
      lengthS,
      segments: plan.segments.map((segment) => ({
        kind: segment.kind,
        source: segment.name === null ? null : join(mediaDir, segment.name),
        durationS: segment.durationS,
      })),
    };
  }

  /** The render is priced before it runs; a missing price stops before any work (R1-11). */
  private renderPrice(context: StageExecutionContext, durationS: number): { status: 'priced' } | { status: 'refused'; failure: StageFailure } {
    try {
      this.dependencies.ledger.priceUsd({ kind: 'render', renderSeconds: durationS });
      return { status: 'priced' };
    } catch (error) {
      if (!(error instanceof PriceNotAvailableError)) throw error;
      return { status: 'refused', failure: this.ownerFailure(context, stageTexts.pricingUnavailable('render'), stageTexts.pricingUnavailableWhatToDo) };
    }
  }

  private async recordRender(context: StageExecutionContext, renderSeconds: number): Promise<void> {
    await this.dependencies.ledger.record({
      runId: context.runId,
      runDir: context.runDir,
      session: {
        kind: 'render',
        sessionId: newSessionId(),
        stepKey: context.stepKey,
        provider: 'render',
        renderSeconds,
        usd: this.dependencies.ledger.priceUsd({ kind: 'render', renderSeconds }),
        at: this.dependencies.clock.now().toISOString(),
      },
    });
  }

  private ownerFailure(context: StageExecutionContext, message: string, whatToDo: string): StageFailure {
    const cause: WaitingCause = { kind: 'needs-person', stepKey: context.stepKey };
    return needsPerson(cause, message, whatToDo);
  }

  private ownerStop(context: StageExecutionContext, message: string, whatToDo: string): StageExecutionResult {
    return stageFailed(this.ownerFailure(context, message, whatToDo));
  }
}

/** Each narrated scene's on-screen text from its narration start to the next scene's; scenes with no text are left out. */
function sceneTexts(script: ScriptOutput, narration: NarrationIndex): GeneratedSceneText[] {
  const timings = narration.sceneTimings;
  return timings.flatMap((timing, index) => {
    const text = script.scenes.find((scene) => scene.sceneId === timing.sceneId)?.onScreenText ?? '';
    const endS = timings[index + 1]?.startS ?? narration.durationS;
    return text === '' ? [] : [{ text, startS: timing.startS, endS }];
  });
}

/** The AI-voice disclosure line shown in the composition header. */
function disclosureLine(context: StageExecutionContext): string {
  return context.brief.language === 'pt-BR' ? 'Voz gerada por IA.' : 'AI-generated voice.';
}

/** The renderer's static server sees only these copies (toolbox `startStaticServer` serves one folder). */
async function stageFiles(serveRoot: string, files: readonly StagedFile[]): Promise<void> {
  await mkdir(serveRoot, { recursive: true });
  for (const file of files) await copyFile(file.source, join(serveRoot, file.name));
}
