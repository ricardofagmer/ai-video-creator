import { Injectable, Logger } from '@nestjs/common';
import { type BriefingJobId } from '@studio/shared/briefings';
import { type ModelId } from '@studio/shared/run-format';
import { z } from 'zod';
import { ProviderModeService, classifyProviderFailure } from '../../providers';
import { ClaudeCodeAdapter } from '../adapters/claude-code.adapter';
import { MastraAgentFactory } from '../adapters/mastra-agent.factory';
import { providerErrorSignal } from '../adapters/provider-error.mapper';
import { withRateLimitRetry } from '../adapters/rate-limit-retry';
import { ProviderCallError } from '../agents.errors';
import { ReferenceAnalystMeterError } from '../reference-analyst/reference-analyst.errors';
import { type ReferenceAnalystCallHooks } from '../reference-analyst/reference-analyst.meter';

const CALLER = 'url-briefing-writer';
/** One model request, no tool loop: the writer has no tools. */
const WRITER_MAX_STEPS = 1;

/** The structured answer both engines ask for; loose on length, the service checks it strictly. */
export const UrlBriefingAnswerSchema = z
  .object({
    productName: z.string(),
    summary: z.string(),
    audience: z.string(),
    features: z.array(z.string()),
    storyBeats: z.array(z.string()),
    callToAction: z.string(),
    suggestedTopic: z.string(),
  })
  .strict();

export interface UrlBriefingModelCall {
  readonly jobId: BriefingJobId;
  readonly modelId: ModelId;
  readonly instructions: string;
  /** The redacted user message. */
  readonly body: string;
  readonly maxOutputTokens: number;
  readonly signal: AbortSignal;
  readonly deadlineMs: number;
  readonly hooks: ReferenceAnalystCallHooks;
}

/**
 * The writer's live call on the API key (ADR 0002): a standalone tool-less Mastra agent, the AI
 * SDK's own retries off, rate limits retried inside the call's signal. Returns the raw answer.
 */
@Injectable()
export class UrlBriefingWriterModelClient {
  private readonly logger = new Logger(UrlBriefingWriterModelClient.name);

  constructor(
    private readonly modes: ProviderModeService,
    private readonly agents: MastraAgentFactory,
  ) {}

  generate(call: UrlBriefingModelCall): Promise<unknown> {
    return withRateLimitRetry({
      attempt: () => this.generateOnce(call),
      signal: call.signal,
      deadlineMs: call.deadlineMs,
      onWait: (waitMs, retry) => this.logger.warn({ event: 'url-briefing-writer.rate-limited', jobId: call.jobId, waitMs, retry }),
    });
  }

  private async generateOnce(call: UrlBriefingModelCall): Promise<unknown> {
    const agent = this.agents.buildReferenceAnalyst({
      modelId: call.modelId,
      apiKey: this.modes.credentialFor('claude'),
      instructions: call.instructions,
      beforeModelCall: () => call.hooks.beforeModelCall(),
    });
    try {
      const result = await agent.generate([{ role: 'user', content: [{ type: 'text', text: call.body }] }], {
        structuredOutput: { schema: UrlBriefingAnswerSchema, errorStrategy: 'warn' },
        maxSteps: WRITER_MAX_STEPS,
        abortSignal: call.signal,
        modelSettings: { maxOutputTokens: call.maxOutputTokens, maxRetries: 0 },
        onStepFinish: (step: unknown) => call.hooks.afterModelCall(step),
      });
      return result.object;
    } catch (error) {
      if (error instanceof ReferenceAnalystMeterError || call.signal.aborted) throw error;
      throw new ProviderCallError(classifyProviderFailure(providerErrorSignal(error, false), new Date()));
    }
  }
}

/** The same call under the Claude Code engine (ADR 0011): one tool-less `claude -p` process, text only. */
@Injectable()
export class UrlBriefingWriterClaudeCodeClient {
  private readonly logger = new Logger(UrlBriefingWriterClaudeCodeClient.name);

  constructor(private readonly adapter: ClaudeCodeAdapter) {}

  generate(call: UrlBriefingModelCall): Promise<unknown> {
    return withRateLimitRetry({
      attempt: () => this.generateOnce(call),
      signal: call.signal,
      deadlineMs: call.deadlineMs,
      onWait: (waitMs, retry) => this.logger.warn({ event: 'url-briefing-writer.rate-limited', jobId: call.jobId, waitMs, retry, engine: 'claude-code' }),
    });
  }

  private async generateOnce(call: UrlBriefingModelCall): Promise<unknown> {
    await call.hooks.beforeModelCall();
    const answer = await this.adapter.generateWithImages({
      caller: CALLER,
      instructions: call.instructions,
      modelId: call.modelId,
      outputSchema: UrlBriefingAnswerSchema,
      text: call.body,
      images: [],
      signal: call.signal,
      deadlineMs: call.deadlineMs,
    });
    call.hooks.afterModelCall(answer.step);
    return answer.structuredOutput;
  }
}
