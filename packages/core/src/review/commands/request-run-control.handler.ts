import { Logger } from '@nestjs/common';
import { CommandHandler, QueryBus, type ICommandHandler } from '@nestjs/cqrs';
import { z } from 'zod';
import { type AssetVersion } from '@studio/shared/catalog';
import { BindingSchema, BriefSchema, type Binding, type Brief } from '@studio/shared/recipes';
import { readControlRequest, writeControlRequest } from '@studio/shared/run-files';
import {
  RunIdSchema,
  displayedRunStatus,
  resumableStatuses,
  type ControlRequest,
  type RunStatus,
} from '@studio/shared/run-format';
import { AssetVersionNotFoundError, GetAssetVersionQuery } from '../../catalog';
import { parseReviewInput } from '../review-input';
import { ReviewRunAccess, type LoadedRun } from '../review-run-access';
import { InvalidReviewInputError, ReviewNotAllowedError } from '../review.errors';
import { RunLocks } from '../run-locks';
import { RequestRunControlCommand, type RunControlRequest, type RunControlResult } from './request-run-control.command';

const RunControlRequestSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('pause') }).strict(),
  z.object({ kind: z.literal('stop') }).strict(),
  z.object({ kind: z.literal('resume'), brief: BriefSchema.optional(), binding: BindingSchema.optional() }).strict(),
]);

/** `pause` and `stop` reach a watcher between steps, or at the start of a pending run's execution. */
const interruptibleStatuses: readonly RunStatus[] = ['pending', 'running'];

/**
 * Merges the request into what control.json already asks. `stop` wins over `pause` in the watcher,
 * so both flags are kept; a `pause` or `stop` drops an unread `resume`, and `resume` clears both
 * because the owner asked the held run to continue.
 */
interface ResumeCorrections {
  brief?: Brief;
  binding?: Binding;
}

function nextControl(request: RunControlRequest, current: ControlRequest | null, at: number, corrections: ResumeCorrections): ControlRequest {
  switch (request.kind) {
    case 'pause':
      return { pause: true, stop: current?.stop ?? false, at };
    case 'stop':
      return { pause: current?.pause ?? false, stop: true, at };
    case 'resume':
      return {
        pause: false,
        stop: false,
        resume: true,
        at,
        ...(corrections.brief === undefined ? {} : { brief: corrections.brief }),
        ...(corrections.binding === undefined ? {} : { binding: corrections.binding }),
      };
  }
}

function bindingIssue(message: string): InvalidReviewInputError {
  return new InvalidReviewInputError([{ path: 'request.binding', message }]);
}

@CommandHandler(RequestRunControlCommand)
export class RequestRunControlHandler implements ICommandHandler<RequestRunControlCommand, RunControlResult> {
  private readonly logger = new Logger(RequestRunControlHandler.name);

  constructor(
    private readonly runs: ReviewRunAccess,
    private readonly locks: RunLocks,
    private readonly queryBus: QueryBus,
  ) {}

  async execute(command: RequestRunControlCommand): Promise<RunControlResult> {
    const runId = parseReviewInput(RunIdSchema, command.input.runId, 'runId');
    const request = parseReviewInput(RunControlRequestSchema, command.input.request, 'request');
    return this.locks.withRun(runId, async () => {
      const loaded = await this.runs.load(runId);
      const watcherAlive = await this.runs.isWatcherAlive(loaded.runDir);
      const shown = displayedRunStatus(loaded.run.state, watcherAlive);
      if (request.kind === 'resume') {
        // A6: `resume` is written only while no watcher lives; the daemon then picks the run up.
        if (watcherAlive) throw new ReviewNotAllowedError(runId, shown, 'live-watcher');
        if (!resumableStatuses.includes(shown)) throw new ReviewNotAllowedError(runId, shown, 'status');
      } else if (!interruptibleStatuses.includes(shown)) {
        throw new ReviewNotAllowedError(runId, shown, 'status');
      }
      const current = await readControlRequest(loaded.runDir);
      // The corrected brief keeps the run's format and language: both come from the pinned preset.
      const brief =
        request.kind === 'resume' && request.brief !== undefined
          ? { ...request.brief, format: loaded.run.brief.format, language: loaded.run.brief.language }
          : undefined;
      const binding = request.kind === 'resume' && request.binding !== undefined ? await this.verifiedBinding(loaded, request.binding) : undefined;
      const control = nextControl(request, current.status === 'present' ? current.value : null, Date.now(), { brief, binding });
      await writeControlRequest(loaded.runDir, control);
      this.logger.log({
        event: 'review.control-requested',
        runId,
        kind: request.kind,
        status: shown,
        briefCorrected: brief !== undefined,
        bindingCorrected: binding?.slot,
      });
      return { runId };
    });
  }

  /**
   * A replacement binding must name a slot the run already binds and an existing, active,
   * non-biometric catalog version of the same kind whose hash matches, so the watcher's pin
   * verification accepts it and no biometric asset enters a run through this path.
   */
  private async verifiedBinding(loaded: LoadedRun, binding: Binding): Promise<Binding> {
    const bound = loaded.run.recipe.definition.bindings.find((candidate) => candidate.slot === binding.slot);
    if (bound === undefined) throw bindingIssue(`slot ${binding.slot} is not bound in this run`);
    const replacement = await this.catalogVersion(binding.ref);
    const current = await this.catalogVersion(bound.ref);
    if (replacement.contentHash !== binding.contentHash) throw bindingIssue(`contentHash does not match ${binding.ref}`);
    if (replacement.status !== 'active') throw bindingIssue(`${binding.ref} is not active`);
    if (replacement.sensitivity === 'biometric') throw bindingIssue(`${binding.ref} is biometric`);
    if (replacement.kind !== current.kind) throw bindingIssue(`${binding.ref} is not a ${current.kind}`);
    return { slot: binding.slot, ref: binding.ref, contentHash: binding.contentHash };
  }

  private async catalogVersion(ref: string): Promise<AssetVersion> {
    try {
      return await this.queryBus.execute(new GetAssetVersionQuery(ref));
    } catch (error) {
      if (error instanceof AssetVersionNotFoundError) throw bindingIssue(`${ref} is not in the catalog`);
      throw error;
    }
  }
}
