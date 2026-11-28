import { Inject, Injectable, Logger } from '@nestjs/common';
import { DataHome } from '@studio/core/paths';
import {
  BRIEFING_PAGE_TEXT_MAX_CHARS,
  briefingBounds,
  publicUrlProblem,
  type BriefingFailureReason,
  type BriefingJobFile,
  type BriefingSourceKind,
  type UrlBriefingWriterPort,
} from '@studio/shared/briefings';
import { listBriefingJobs, readBriefingJob, resolvesToPublicAddresses, writeBriefingJob } from '@studio/shared/briefings/files';
import { isPidAliveSince } from '@studio/shared/run-files';
import { errorName } from '../platform/error-name';
import { commandSignal } from '../stages/process/spawn-bounded';
import { type ToolRunner } from '../stages/process/tool-runner.client';
import { PageTextResultSchema } from '../stages/process/tool-runner.protocol';
import { githubRepositoryOf, readGithubRepository } from '../stages/executors/github-repo-source';
import { BRIEFING_TOOL_RUNNER, BRIEFINGS_STOP, URL_BRIEFING_WRITER } from './briefings.tokens';

type SourceRead =
  | { readonly status: 'read'; readonly kind: BriefingSourceKind; readonly title: string; readonly text: string; readonly truncated: boolean }
  | { readonly status: 'failed'; readonly reason: BriefingFailureReason };

/**
 * The watcher's URL briefing step, shaped like the asset-job step: the daemon loop calls it when
 * idle and awaits it to the job's final write. The api writes `requested`; this step owns every
 * later state of `<data home>/briefings/<jobId>/job.json`. Before it reads anything it checks the
 * address again (scheme, host, DNS to public addresses only), then reads a GitHub repository
 * through the public API or the page through the guarded `page-text` tool, and hands the bounded
 * text to the writer. Logs carry ids, counts and outcome labels only, never the URL or page text.
 */
@Injectable()
export class BriefingStep {
  private readonly logger = new Logger(BriefingStep.name);

  constructor(
    @Inject(DataHome) private readonly dataHome: DataHome,
    @Inject(URL_BRIEFING_WRITER) private readonly writer: UrlBriefingWriterPort,
    @Inject(BRIEFING_TOOL_RUNNER) private readonly runner: ToolRunner,
    @Inject(BRIEFINGS_STOP) private readonly stop: AbortSignal,
  ) {}

  /** A `running` job whose claimant is gone ends `failed` / `claimant-gone`; never throws. */
  async sweepStale(): Promise<void> {
    try {
      for (const job of await listBriefingJobs(this.dataHome.root)) {
        if (job.status !== 'running' || this.claimantAlive(job)) continue;
        await writeBriefingJob(this.dataHome.root, this.failed(job, 'claimant-gone', job.usd));
        this.logger.warn({ event: 'briefing.swept', jobId: job.jobId });
      }
    } catch (error) {
      this.logger.error({ event: 'briefing.sweep-failed', error: errorName(error) });
    }
  }

  /** Claims and runs the oldest `requested` job; true when one ran. Never throws. */
  async claimNext(): Promise<boolean> {
    if (this.stop.aborted) return false;
    let next: BriefingJobFile | undefined;
    try {
      next = (await listBriefingJobs(this.dataHome.root)).find((job) => job.status === 'requested');
    } catch (error) {
      this.logger.error({ event: 'briefing.scan-failed', error: errorName(error) });
      return false;
    }
    if (next === undefined) return false;
    const claimed: BriefingJobFile = { ...next, status: 'running', claim: { pid: process.pid, claimedAt: new Date().toISOString() } };
    try {
      await writeBriefingJob(this.dataHome.root, claimed);
      const confirmed = await readBriefingJob(this.dataHome.root, claimed.jobId);
      if (confirmed.status !== 'present' || confirmed.value.claim?.pid !== process.pid || confirmed.value.status !== 'running') return true;
      await writeBriefingJob(this.dataHome.root, await this.runJob(claimed));
    } catch (error) {
      this.logger.error({ event: 'briefing.job-failed', jobId: claimed.jobId, error: errorName(error) });
      await this.writeQuietly(this.failed(claimed, this.stop.aborted ? 'claimant-gone' : 'model-failed', 0));
    }
    return true;
  }

  private async runJob(job: BriefingJobFile): Promise<BriefingJobFile> {
    const startedAtMs = Date.now();
    this.logger.log({ event: 'briefing.started', jobId: job.jobId });
    if (!(await this.addressIsPublic(job.sourceUrl))) return this.failed(job, 'url-refused', 0);
    const read = await this.readSource(job.sourceUrl);
    if (read.status === 'failed') return this.failed(job, read.reason, 0);
    const answer = await this.writer.write({
      jobId: job.jobId,
      language: job.language,
      sourceKind: read.kind,
      title: read.title,
      text: read.text,
      truncated: read.truncated,
      signal: this.stop,
    });
    this.logger.log({ event: 'briefing.ended', jobId: job.jobId, sourceKind: read.kind, textChars: read.text.length, outcome: answer.status === 'ok' ? answer.mode : answer.reason, durationMs: Date.now() - startedAtMs });
    if (answer.status === 'failed') return { ...this.failed(job, answer.reason, answer.usd), sourceKind: read.kind };
    return { ...job, status: 'done', endedAt: new Date().toISOString(), sourceKind: read.kind, briefing: answer.briefing, mode: answer.mode, failure: null, usd: answer.usd };
  }

  private async addressIsPublic(sourceUrl: string): Promise<boolean> {
    if (publicUrlProblem(sourceUrl) !== null) return false;
    return resolvesToPublicAddresses(new URL(sourceUrl).hostname);
  }

  /** A GitHub repository through the public API, else (or when the API is unavailable) the page itself. */
  private async readSource(sourceUrl: string): Promise<SourceRead> {
    const repository = githubRepositoryOf(sourceUrl);
    if (repository !== null) {
      const read = await readGithubRepository(repository, { maxChars: BRIEFING_PAGE_TEXT_MAX_CHARS, signal: commandSignal(this.stop, briefingBounds.pageTimeoutMs) });
      if (read.status === 'missing') return { status: 'failed', reason: 'page-unreadable' };
      if (read.status === 'ok') return this.readOf('github-repository', read.title, read.text, read.truncated);
    }
    const page = await this.runner.run({ command: 'page-text', url: sourceUrl, maxChars: BRIEFING_PAGE_TEXT_MAX_CHARS }, PageTextResultSchema, {
      signal: this.stop,
      timeoutMs: briefingBounds.pageTimeoutMs,
    });
    if (page.status === 'failed') return { status: 'failed', reason: 'page-unreadable' };
    const { httpStatus } = page.result;
    if (httpStatus !== null && httpStatus >= 400) return { status: 'failed', reason: 'page-unreadable' };
    return this.readOf('page', page.result.title, page.result.text, page.result.truncated);
  }

  private readOf(kind: BriefingSourceKind, title: string, text: string, truncated: boolean): SourceRead {
    const trimmed = text.trim();
    if (trimmed.length === 0) return { status: 'failed', reason: 'page-empty' };
    return { status: 'read', kind, title: title.trim(), text: trimmed, truncated };
  }

  private failed(job: BriefingJobFile, reason: BriefingFailureReason, usd: number): BriefingJobFile {
    return { ...job, status: 'failed', endedAt: new Date().toISOString(), briefing: null, mode: null, failure: { reason }, usd: job.usd + usd };
  }

  private claimantAlive(job: BriefingJobFile): boolean {
    if (job.claim === null) return false;
    try {
      return isPidAliveSince(job.claim.pid, Date.parse(job.claim.claimedAt), { selfPid: process.pid });
    } catch {
      // A failed probe is no proof of death.
      return true;
    }
  }

  private async writeQuietly(file: BriefingJobFile): Promise<void> {
    try {
      await writeBriefingJob(this.dataHome.root, file);
    } catch (error) {
      this.logger.error({ event: 'briefing.ending-write-failed', jobId: file.jobId, error: errorName(error) });
    }
  }
}
