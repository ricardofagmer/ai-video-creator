import { Injectable, Logger } from '@nestjs/common';
import {
  UrlBriefingSchema,
  briefingBounds,
  type UrlBriefing,
  type UrlBriefingWriterInput,
  type UrlBriefingWriterPort,
  type UrlBriefingWriterResult,
} from '@studio/shared/briefings';
import { JsonValueSchema, type ModelId } from '@studio/shared/run-format';
import { CostLedgerService } from '../../costs';
import { ProviderModeService, ProvidersError } from '../../providers';
import { RedactorService } from '../../redaction';
import { ProviderCallError } from '../agents.errors';
import { ReferenceAnalystMeterError } from '../reference-analyst/reference-analyst.errors';
import { ReferenceAnalystMeter } from '../reference-analyst/reference-analyst.meter';
import { OutputScanner } from '../safety/output-scanner';
import { ZERO_USAGE, toUsageQuantity } from '../usage/model-usage.mapper';
import { UrlBriefingAnswerSchema, UrlBriefingWriterClaudeCodeClient, UrlBriefingWriterModelClient } from './url-briefing-writer.clients';
import { mockUrlBriefing } from './url-briefing-writer.mock';
import { URL_BRIEFING_PROMPT_VERSION, renderUrlBriefingMessage, urlBriefingSystemPrompt, urlBriefingWriterDefinition } from './url-briefing-writer.prompt';

type FailureReason = Extract<UrlBriefingWriterResult, { status: 'failed' }>['reason'];
type Settlement = { kind: 'answer'; briefing: UrlBriefing } | { kind: 'failed'; reason: FailureReason };

interface LiveCall {
  readonly input: UrlBriefingWriterInput;
  readonly modelId: ModelId;
  readonly meter: ReferenceAnalystMeter;
  readonly timeout: AbortSignal;
  readonly signal: AbortSignal;
  readonly deadlineMs: number;
  readonly body: string;
}

/** Tag brackets, code backticks and control characters: every field is shown as plain text. */
const MARKUP_PATTERN = /[<>`]|\p{Cc}/u;

/** The answer is not a valid briefing; never carries the answer itself. */
class OutputInvalidError extends Error {
  constructor() {
    super('URL briefing answer rejected');
    this.name = 'OutputInvalidError';
  }
}

function clean(text: string, max: number): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, max).trim();
}

function cleanList(items: readonly string[], itemMax: number, countMax: number): string[] {
  return items.map((item) => clean(item, itemMax)).filter((item) => item.length > 0).slice(0, countMax);
}

/**
 * `UrlBriefingWriterPort` on Mastra, shaped like `AssetPurposeWriterService`: one `write` is one
 * tool-less model call bounded by `briefingBounds` (output tokens, call timeout joined to the
 * caller's signal). The page text is redacted before it leaves and delimited as untrusted data;
 * the answer is trimmed to its bounds, refused when it holds markup, and passed through redaction
 * and the output scan. Mock by default: a labelled stand-in, $0, no connection. Logs carry ids,
 * counts, amounts and outcome labels only, never page or answer text.
 */
@Injectable()
export class UrlBriefingWriterService implements UrlBriefingWriterPort {
  private readonly logger = new Logger(UrlBriefingWriterService.name);

  constructor(
    private readonly modes: ProviderModeService,
    private readonly redactor: RedactorService,
    private readonly scanner: OutputScanner,
    private readonly ledger: CostLedgerService,
    private readonly client: UrlBriefingWriterModelClient,
    private readonly claudeCodeClient: UrlBriefingWriterClaudeCodeClient,
  ) {}

  async write(input: UrlBriefingWriterInput): Promise<UrlBriefingWriterResult> {
    if (!this.modes.isLive('claude')) {
      this.logger.log({ event: 'url-briefing-writer.mock-answered', jobId: input.jobId, sourceKind: input.sourceKind });
      return { status: 'ok', mode: 'mock', briefing: mockUrlBriefing(input), usd: 0 };
    }
    const modelId = urlBriefingWriterDefinition.defaultModelId;
    if (!this.isPriced(modelId)) return { status: 'failed', reason: 'model-failed', usd: 0 };
    const redacted = await this.redactor.redactText(renderUrlBriefingMessage(input));
    if (redacted.status === 'failed') return { status: 'failed', reason: 'model-failed', usd: 0 };
    const meter = new ReferenceAnalystMeter(modelId, this.ledger);
    const timeout = AbortSignal.timeout(briefingBounds.callTimeoutMs);
    const startedAtMs = Date.now();
    const call: LiveCall = {
      input,
      modelId,
      meter,
      timeout,
      signal: AbortSignal.any([input.signal, timeout, meter.signal]),
      deadlineMs: startedAtMs + briefingBounds.callTimeoutMs,
      body: redacted.value,
    };
    this.logger.log({ event: 'url-briefing-writer.call-started', jobId: input.jobId, modelId, promptVersion: URL_BRIEFING_PROMPT_VERSION, bodyChars: call.body.length });
    const settlement = await this.settle(call);
    const usd = this.spendOf(call);
    this.logger.log({
      event: 'url-briefing-writer.call-ended',
      jobId: input.jobId,
      outcome: settlement.kind === 'answer' ? 'ok' : settlement.reason,
      usd,
      durationMs: Date.now() - startedAtMs,
    });
    if (settlement.kind === 'failed') return { status: 'failed', reason: settlement.reason, usd };
    return { status: 'ok', mode: 'live', briefing: settlement.briefing, usd };
  }

  private isPriced(modelId: ModelId): boolean {
    try {
      this.ledger.priceUsd(toUsageQuantity(modelId, ZERO_USAGE));
      return true;
    } catch {
      return false;
    }
  }

  private async settle(call: LiveCall): Promise<Settlement> {
    try {
      const client = this.modes.usesClaudeCode() ? this.claudeCodeClient : this.client;
      const raw = await client.generate({
        jobId: call.input.jobId,
        modelId: call.modelId,
        instructions: urlBriefingSystemPrompt,
        body: call.body,
        maxOutputTokens: briefingBounds.maxOutputTokens,
        signal: call.signal,
        deadlineMs: call.deadlineMs,
        hooks: call.meter,
      });
      if (call.meter.failure !== null || call.meter.billedRequest === null) throw new ReferenceAnalystMeterError(call.meter.failure ?? 'usage-unreadable');
      return { kind: 'answer', briefing: await this.validBriefing(raw) };
    } catch (error) {
      return { kind: 'failed', reason: this.classify(error, call) };
    }
  }

  private async validBriefing(raw: unknown): Promise<UrlBriefing> {
    const parsed = UrlBriefingAnswerSchema.safeParse(raw);
    if (!parsed.success) throw new OutputInvalidError();
    const answer = parsed.data;
    const candidate = UrlBriefingSchema.safeParse({
      productName: clean(answer.productName, briefingBounds.productName),
      summary: clean(answer.summary, briefingBounds.summary),
      audience: clean(answer.audience, briefingBounds.audience),
      features: cleanList(answer.features, briefingBounds.feature, briefingBounds.featuresMax),
      storyBeats: cleanList(answer.storyBeats, briefingBounds.storyBeat, briefingBounds.storyBeatsMax),
      callToAction: clean(answer.callToAction, briefingBounds.callToAction),
      suggestedTopic: clean(answer.suggestedTopic, briefingBounds.suggestedTopicMax),
    });
    if (!candidate.success) throw new OutputInvalidError();
    const briefing = candidate.data;
    const serialized = JSON.stringify(briefing);
    if (MARKUP_PATTERN.test(serialized.replace(/\\[nrt"\\]/g, ''))) throw new OutputInvalidError();
    const redacted = await this.redactor.redactText(serialized);
    if (redacted.status === 'failed' || redacted.value !== serialized) throw new OutputInvalidError();
    const scan = await this.scanner.scan(JsonValueSchema.parse(briefing));
    if (scan.status === 'rejected') throw new OutputInvalidError();
    return briefing;
  }

  /** Which signal fired first decides the meaning; a watcher stop counts as a timeout here. */
  private classify(error: unknown, call: LiveCall): FailureReason {
    if (error instanceof OutputInvalidError) return 'model-failed';
    if (call.signal.aborted) return call.signal.reason === call.meter.signal.reason ? 'model-failed' : 'timed-out';
    if (call.meter.failure !== null || error instanceof ReferenceAnalystMeterError) return 'model-failed';
    if (error instanceof ProvidersError) return 'credential-refused';
    if (error instanceof ProviderCallError) {
      if (error.failure.class === 'authentication') return 'credential-refused';
      if (error.failure.class === 'rate-limit') return 'rate-limited';
      return 'model-failed';
    }
    this.logger.error({ event: 'url-briefing-writer.unexpected-error', jobId: call.input.jobId, errorName: error instanceof Error ? error.name : 'unknown' });
    return 'model-failed';
  }

  /** The billed price; a request that left without usage counts as the worst-case bound. */
  private spendOf(call: LiveCall): number {
    const billed = call.meter.billedRequest;
    if (billed !== null) return billed.usd;
    return call.meter.sentWithoutUsage ? briefingBounds.worstCaseUsd : 0;
  }
}
