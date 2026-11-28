import { z } from 'zod';
import { IsoDateTimeSchema } from '../common/ids';
import { LanguageSchema } from '../recipes/brief';

/**
 * URL briefing (2026-11-28): the owner gives "Criar vídeo" a public product page or a public
 * GitHub repository, the watcher reads it and one model call writes a feature briefing the owner
 * edits and approves before the run starts. The api writes a `requested` job; the watcher owns
 * every later state. Page and repository text is untrusted data, never instructions.
 */
export const BRIEFING_FOLDER_NAME = 'briefings';
export const BRIEFING_URL_MAX_CHARS = 2048;
export const BRIEFING_PAGE_TEXT_MAX_CHARS = 28_000;
/** Open (`requested` or `running`) jobs the api accepts at once. */
export const BRIEFING_OPEN_JOBS_MAX = 3;

export const briefingBounds = {
  productName: 120,
  summary: 800,
  audience: 300,
  feature: 200,
  featuresMax: 8,
  storyBeat: 240,
  storyBeatsMax: 6,
  callToAction: 200,
  suggestedTopicMin: 3,
  suggestedTopicMax: 300,
  maxOutputTokens: 1500,
  callTimeoutMs: 120_000,
  pageTimeoutMs: 60_000,
  worstCaseUsd: 0.25,
} as const;

const line = (max: number) => z.string().trim().min(1).max(max);

/** The briefing the model writes and the owner edits; plain text fields only. */
export const UrlBriefingSchema = z
  .object({
    productName: line(briefingBounds.productName),
    summary: line(briefingBounds.summary),
    audience: line(briefingBounds.audience),
    features: z.array(line(briefingBounds.feature)).min(1).max(briefingBounds.featuresMax),
    storyBeats: z.array(line(briefingBounds.storyBeat)).max(briefingBounds.storyBeatsMax),
    callToAction: z.string().trim().max(briefingBounds.callToAction),
    suggestedTopic: z.string().trim().min(briefingBounds.suggestedTopicMin).max(briefingBounds.suggestedTopicMax),
  })
  .strict();
export type UrlBriefing = z.infer<typeof UrlBriefingSchema>;

export const BriefingJobIdSchema = z.string().regex(/^brf_[a-z0-9]{20}$/);
export type BriefingJobId = z.infer<typeof BriefingJobIdSchema>;

export const BriefingJobStatusSchema = z.enum(['requested', 'running', 'done', 'failed']);
export type BriefingJobStatus = z.infer<typeof BriefingJobStatusSchema>;

export const BriefingFailureReasonSchema = z.enum([
  'url-refused',
  'page-unreadable',
  'page-empty',
  'model-failed',
  'credential-refused',
  'rate-limited',
  'timed-out',
  'claimant-gone',
]);
export type BriefingFailureReason = z.infer<typeof BriefingFailureReasonSchema>;

/** Where the text came from: the rendered page, or a GitHub repository's description and README. */
export const BriefingSourceKindSchema = z.enum(['page', 'github-repository']);
export type BriefingSourceKind = z.infer<typeof BriefingSourceKindSchema>;

export const BriefingJobFileSchema = z
  .object({
    format: z.literal(1),
    jobId: BriefingJobIdSchema,
    sourceUrl: z.string().url().max(BRIEFING_URL_MAX_CHARS),
    language: LanguageSchema,
    status: BriefingJobStatusSchema,
    requestedAt: IsoDateTimeSchema,
    claim: z.object({ pid: z.number().int().positive(), claimedAt: IsoDateTimeSchema }).strict().nullable(),
    endedAt: IsoDateTimeSchema.nullable(),
    sourceKind: BriefingSourceKindSchema.nullable(),
    briefing: UrlBriefingSchema.nullable(),
    mode: z.enum(['live', 'mock']).nullable(),
    failure: z.object({ reason: BriefingFailureReasonSchema }).strict().nullable(),
    usd: z.number().min(0),
  })
  .strict();
export type BriefingJobFile = z.infer<typeof BriefingJobFileSchema>;

export function isOpenBriefingStatus(status: BriefingJobStatus): boolean {
  return status === 'requested' || status === 'running';
}

export const RequestBriefingRequestSchema = z
  .object({
    sourceUrl: z.string().trim().url().max(BRIEFING_URL_MAX_CHARS),
    language: LanguageSchema,
  })
  .strict();
export type RequestBriefingRequest = z.infer<typeof RequestBriefingRequestSchema>;

export const BriefingJobParamsSchema = z.object({ jobId: BriefingJobIdSchema }).strict();

/** What the api answers: the job without the claim's process details. */
export const BriefingViewSchema = z
  .object({
    jobId: BriefingJobIdSchema,
    sourceUrl: z.string(),
    status: BriefingJobStatusSchema,
    sourceKind: BriefingSourceKindSchema.nullable(),
    briefing: UrlBriefingSchema.nullable(),
    mode: z.enum(['live', 'mock']).nullable(),
    failure: z.object({ reason: BriefingFailureReasonSchema }).strict().nullable(),
  })
  .strict();
export type BriefingView = z.infer<typeof BriefingViewSchema>;

export function briefingViewOf(file: BriefingJobFile): BriefingView {
  return {
    jobId: file.jobId,
    sourceUrl: file.sourceUrl,
    status: file.status,
    sourceKind: file.sourceKind,
    briefing: file.briefing,
    mode: file.mode,
    failure: file.failure,
  };
}

/** The text the watcher read, handed to the writer. */
export interface UrlBriefingWriterInput {
  readonly jobId: BriefingJobId;
  readonly language: z.infer<typeof LanguageSchema>;
  readonly sourceKind: BriefingSourceKind;
  readonly title: string;
  readonly text: string;
  readonly truncated: boolean;
  readonly signal: AbortSignal;
}

export type UrlBriefingWriterResult =
  | { readonly status: 'ok'; readonly mode: 'live' | 'mock'; readonly briefing: UrlBriefing; readonly usd: number }
  | { readonly status: 'failed'; readonly reason: Extract<BriefingFailureReason, 'model-failed' | 'credential-refused' | 'rate-limited' | 'timed-out'>; readonly usd: number };

/** One model call per briefing; the watcher binds core's writer to it. */
export interface UrlBriefingWriterPort {
  write(input: UrlBriefingWriterInput): Promise<UrlBriefingWriterResult>;
}
