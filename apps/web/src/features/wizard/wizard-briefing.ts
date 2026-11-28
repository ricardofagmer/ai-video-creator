import { BriefingJobIdSchema, UrlBriefingSchema, briefingBounds, type UrlBriefing } from '@studio/shared/briefings';
import { BRIEF_INSTRUCTIONS_MAX } from '@studio/shared/recipes';
import { z } from 'zod';
import { type WizardDraft } from './wizard-draft';
import { type DraftStorage } from './wizard-storage';

/** Kept apart from the wizard draft so the draft schema stays as it is; same session lifetime. */
const BRIEFING_STORAGE_KEY = 'studio.wizard.url-briefing';

const BriefingFieldsSchema = z
  .object({
    productName: z.string(),
    summary: z.string(),
    audience: z.string(),
    features: z.string(),
    storyBeats: z.string(),
    callToAction: z.string(),
    suggestedTopic: z.string(),
  })
  .strict();
/** The briefing as the owner edits it: list fields as one line per item. */
export type BriefingFields = z.infer<typeof BriefingFieldsSchema>;

const reviewed = {
  jobId: BriefingJobIdSchema,
  mock: z.boolean(),
  repository: z.boolean(),
  fields: BriefingFieldsSchema,
  skillRef: z.string(),
};

const BriefingPhaseSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('idle') }).strict(),
  z.object({ kind: z.literal('working'), jobId: BriefingJobIdSchema }).strict(),
  z.object({ kind: z.literal('review'), ...reviewed }).strict(),
  z.object({ kind: z.literal('approved'), ...reviewed }).strict(),
]);
export type BriefingPhase = z.infer<typeof BriefingPhaseSchema>;

const StoredBriefingSchema = z.object({ sourceUrl: z.string(), phase: BriefingPhaseSchema }).strict();
/** The panel state for one source address; another address starts the panel over. */
export type StoredBriefing = z.infer<typeof StoredBriefingSchema>;

/** What an approved briefing writes into the wizard draft. */
export interface AppliedBriefing {
  topic: string;
  keyMessages: string;
  instructions: string;
  skillRef: string;
}

/** The texts the instructions block is labelled with, in the owner's language. */
export interface BriefingInstructionTexts {
  instructionsHeading: string;
  instructionsAudience: string;
  instructionsSummary: string;
  instructionsBeats: string;
  instructionsCta: string;
}

const lines = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');

export function fieldsOf(briefing: UrlBriefing): BriefingFields {
  return {
    productName: briefing.productName,
    summary: briefing.summary,
    audience: briefing.audience,
    features: briefing.features.join('\n'),
    storyBeats: briefing.storyBeats.join('\n'),
    callToAction: briefing.callToAction,
    suggestedTopic: briefing.suggestedTopic,
  };
}

/** The edited fields as a briefing, or null when an edit broke a bound. */
export function briefingOf(fields: BriefingFields): UrlBriefing | null {
  const parsed = UrlBriefingSchema.safeParse({
    productName: fields.productName,
    summary: fields.summary,
    audience: fields.audience,
    features: lines(fields.features),
    storyBeats: lines(fields.storyBeats),
    callToAction: fields.callToAction,
    suggestedTopic: fields.suggestedTopic,
  });
  return parsed.success ? parsed.data : null;
}

function instructionsOf(briefing: UrlBriefing, texts: BriefingInstructionTexts): string {
  const parts = [
    `${texts.instructionsHeading}`,
    `${texts.instructionsSummary}: ${briefing.productName}. ${briefing.summary}`,
    `${texts.instructionsAudience}: ${briefing.audience}`,
    ...(briefing.storyBeats.length > 0 ? [`${texts.instructionsBeats}:`, ...briefing.storyBeats.map((beat) => `- ${beat}`)] : []),
    ...(briefing.callToAction === '' ? [] : [`${texts.instructionsCta}: ${briefing.callToAction}`]),
  ];
  return parts.join('\n');
}

export function appliedOf(briefing: UrlBriefing, skillRef: string, texts: BriefingInstructionTexts): AppliedBriefing {
  return {
    topic: briefing.suggestedTopic.slice(0, briefingBounds.suggestedTopicMax),
    keyMessages: briefing.features.slice(0, 10).map((feature) => feature.slice(0, 300)).join('\n'),
    instructions: instructionsOf(briefing, texts),
    skillRef,
  };
}

/**
 * The draft with the approved briefing in it: topic and key messages replaced, the briefing block
 * replacing an earlier one (or put before the owner's own instructions), and the skill added to the
 * pipeline once.
 */
export function withAppliedBriefing(draft: WizardDraft, applied: AppliedBriefing, heading: string): WizardDraft {
  const own = draft.instructions.startsWith(heading) ? '' : draft.instructions.trim();
  const instructions = (own === '' ? applied.instructions : `${applied.instructions}\n\n${own}`).slice(0, BRIEF_INSTRUCTIONS_MAX);
  const hasSkill = draft.pipelineItems.some((item) => item.ref === applied.skillRef);
  return {
    ...draft,
    values: { ...draft.values, topic: applied.topic, keyMessages: applied.keyMessages },
    instructions,
    pipelineItems: hasSkill ? draft.pipelineItems : [...draft.pipelineItems, { ref: applied.skillRef, kind: 'skill' }],
  };
}

/** Only the storage's own shape is trusted back; anything else starts the panel over. */
export function readStoredBriefing(storage: DraftStorage | null): StoredBriefing | null {
  if (storage === null) return null;
  try {
    const raw = storage.getItem(BRIEFING_STORAGE_KEY);
    if (raw === null) return null;
    const parsed = StoredBriefingSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function writeStoredBriefing(storage: DraftStorage | null, stored: StoredBriefing | null): void {
  if (storage === null) return;
  try {
    if (stored === null) storage.removeItem(BRIEFING_STORAGE_KEY);
    else storage.setItem(BRIEFING_STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // A full or blocked storage only loses the panel on reload.
  }
}
