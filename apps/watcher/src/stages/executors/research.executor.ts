import { isReadableSourceUrl } from '@ace/toolbox/dist/providers/media/capture-url';
import { EgressLog } from '@studio/core/providers';
import { ANALYST_ROLE } from '@studio/shared/agents';
import type { StageExecutionContext, StageExecutionResult, StagePlanningContext } from '@studio/shared/ports';
import { type DeclaredOutput, type StageEstimate } from '@studio/shared/run-format';
import { commandSignal } from '../process/spawn-bounded';
import { PageTextResultSchema } from '../process/tool-runner.protocol';
import { BaseStageExecutor, zeroEstimate } from '../shared/base-stage.executor';
import { ResearchArtifactSchema, type ResearchArtifact } from '../shared/stage-artifacts';
import { agentCallsEstimate } from '../shared/stage-estimates';
import { stageOutput, type StageOutputSink } from '../shared/stage-io';
import { commandTimeoutMs, needsPerson, reportedSuccess, stageFailed, toolFailure, type CheckEvidenceMap } from '../shared/stage-results';
import { stageTexts } from '../shared/stage-texts';
import { githubRepositoryOf, readGithubRepository, repositoryLabel } from './github-repo-source';
import { analysisRunsNow, analyzeSiteLive, siteAnalysisOutputs, siteAnalysisPlanOf, skippedAnalysisNote, writeMockSiteAnalysis } from './site-analysis';

/** Visible text kept from the brief's page; long pages are cut, and the cut is recorded. */
const PAGE_TEXT_MAX_CHARS = 100_000;

/**
 * `research` ("Pesquisa e análise do site"): captures the brief's `sourceUrl` and keeps the page's
 * visible text, the evidence the `verify` stage matches claims against. When the research params
 * keep `siteAnalysis` on and the URL is https, it also takes one screenshot and asks the analyst
 * for a bounded `site-analysis.json` (docs/specs/2026-11-23-site-analysis-design.md). Mock mode
 * builds labelled stand-ins from the brief and opens no connection; live mode records each page
 * load in egress.jsonl first, then reads the page through Playwright in the tool runner, held to
 * the page's own https host.
 */
export class ResearchExecutor extends BaseStageExecutor {
  readonly stageId = 'research';
  protected readonly faultProvider = 'capture';

  async estimate(context: StagePlanningContext): Promise<StageEstimate> {
    // Only a live page read calls the analyst; mock research writes the stand-in without a call.
    if (siteAnalysisPlanOf(context) !== 'analyze' || !this.isLive('capture')) return zeroEstimate;
    return agentCallsEstimate([ANALYST_ROLE], this.agentCallsBilled());
  }

  declaredOutputs(context: StagePlanningContext): readonly DeclaredOutput[] {
    const research = stageOutput(context.stage, 'research', 'research.json', 'application/json');
    return siteAnalysisPlanOf(context) === 'analyze' ? [research, ...siteAnalysisOutputs(context)] : [research];
  }

  protected async checkEvidence(): Promise<CheckEvidenceMap> {
    return new Map();
  }

  protected async run(context: StageExecutionContext, outputs: StageOutputSink): Promise<StageExecutionResult> {
    const sourceUrl = context.brief.sourceUrl ?? null;
    if (sourceUrl === null) {
      await outputs.writeJson('research', ResearchArtifactSchema, { format: 1, mode: 'no-source', sourceUrl, title: '', text: '', truncated: false });
      return reportedSuccess(stageTexts.noSourceUrl);
    }
    const analyze = analysisRunsNow(context);
    const skippedNote = skippedAnalysisNote(siteAnalysisPlanOf(context));
    if (!this.isLive('capture')) {
      await outputs.writeJson('research', ResearchArtifactSchema, mockResearch(context, sourceUrl));
      const note = analyze ? await writeMockSiteAnalysis(context, outputs, sourceUrl) : skippedNote;
      return reportedSuccess(withNote('Pesquisa simulada: texto montado a partir do brief, sem acessar a página.', note));
    }
    if (!isReadableSourceUrl(sourceUrl)) {
      return stageFailed(needsPerson({ kind: 'needs-person', stepKey: context.stepKey }, stageTexts.captureBlocked, stageTexts.captureBlockedWhatToDo));
    }

    const read = await this.readSource(context, sourceUrl);
    if (read.status === 'stop') return read.result;
    const research = read.research;
    await outputs.writeJson('research', ResearchArtifactSchema, research);
    const readSummary = read.summary;
    if (!analyze) return reportedSuccess(withNote(readSummary, skippedNote));
    const analysis = await analyzeSiteLive(this.dependencies, { context, outputs, sourceUrl, page: research });
    if (analysis.status === 'failed') return stageFailed(analysis.failure, analysis.models);
    return reportedSuccess(withNote(readSummary, analysis.summary), analysis.models);
  }

  /**
   * The source's text: a GitHub repository through the public API, else the page itself. A page
   * that answers HTTP 400 or above (missing, private, login wall) stops the run for the owner:
   * a video about an error page would not be about the owner's content.
   */
  private async readSource(context: StageExecutionContext, sourceUrl: string): Promise<SourceRead> {
    const repository = githubRepositoryOf(sourceUrl);
    if (repository !== null) {
      const label = repositoryLabel(repository);
      await this.recordPageFetch(context, 2);
      context.report({ kind: 'tool', text: `Lendo o README do repositório ${label} pela API do GitHub.` });
      const read = await readGithubRepository(repository, { maxChars: PAGE_TEXT_MAX_CHARS, signal: commandSignal(context.signal, commandTimeoutMs(context)) });
      context.signal.throwIfAborted();
      if (read.status === 'missing') {
        return stop(context, stageTexts.githubRepoUnreadable(label), stageTexts.githubRepoUnreadableWhatToDo);
      }
      if (read.status === 'ok') {
        const research: ResearchArtifact = { format: 1, mode: 'live', sourceUrl, title: read.title, text: read.text, truncated: read.truncated };
        return { status: 'read', research, summary: stageTexts.githubRepoRead(label, read.text.length) };
      }
      // Rate limit or outage: the page itself is the fallback.
    }

    await this.recordPageFetch(context, 1);
    context.report({ kind: 'tool', text: `Lendo a página ${new URL(sourceUrl).hostname}.` });
    const page = await this.dependencies.runner.run(
      { command: 'page-text', url: sourceUrl, maxChars: PAGE_TEXT_MAX_CHARS },
      PageTextResultSchema,
      { signal: context.signal, timeoutMs: commandTimeoutMs(context) },
    );
    if (page.status === 'failed') return { status: 'stop', result: stageFailed(toolFailure(page, context)) };
    const { httpStatus } = page.result;
    if (httpStatus !== null && httpStatus >= 400) {
      return stop(context, stageTexts.sourceUnreadable(httpStatus), stageTexts.sourceUnreadableWhatToDo);
    }
    const research: ResearchArtifact = {
      format: 1,
      mode: 'live',
      sourceUrl,
      title: page.result.title,
      text: page.result.text,
      truncated: page.result.truncated,
    };
    return { status: 'read', research, summary: `Página lida: ${page.result.text.length} caracteres de texto visível.` };
  }

  private async recordPageFetch(context: StageExecutionContext, pages: number): Promise<void> {
    const egress = await EgressLog.open(context.runDir);
    await egress.record({
      provider: 'capture',
      what: 'page-fetch',
      stepKey: context.stepKey,
      sessionId: null,
      at: this.dependencies.clock.now(),
      measure: { unit: 'pages', amount: pages },
    });
  }
}

type SourceRead = { status: 'read'; research: ResearchArtifact; summary: string } | { status: 'stop'; result: StageExecutionResult };

function stop(context: StageExecutionContext, message: string, whatToDo: string): SourceRead {
  return { status: 'stop', result: stageFailed(needsPerson({ kind: 'needs-person', stepKey: context.stepKey }, message, whatToDo)) };
}

function withNote(summary: string, note: string): string {
  return note.length === 0 ? summary : `${summary} ${note}`;
}

/** Mock page: says it is simulated and carries each key message, so mock claims find evidence. */
function mockResearch(context: StageExecutionContext, sourceUrl: string): ResearchArtifact {
  const lines = [
    `Texto simulado da página ${sourceUrl} (modo simulado, nenhuma conexão aberta).`,
    `Tema: ${context.brief.topic}.`,
    ...context.brief.keyMessages.map((message) => `${message}.`),
  ];
  return { format: 1, mode: 'mock', sourceUrl, title: `Simulado: ${context.brief.topic}`.slice(0, 500), text: lines.join(' '), truncated: false };
}
