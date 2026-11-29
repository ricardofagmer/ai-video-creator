import { z } from 'zod';
import { AssetKindSchema, AssetRefSchema, AssetStatusSchema, SensitivitySchema } from '../catalog/asset-kind';
import { MusicCategoryListSchema } from '../catalog/kind-details';
import { BRIEF_INSTRUCTIONS_MAX } from '../recipes/brief';
import { RecipeRefSchema } from '../recipes/recipe';
import { OrderRoleChoicesSchema, OrderRoleSchema } from './video-order';

/**
 * The wizard's answers for the active order (ADR 0013 phase 1): the idea (the brief to be), the
 * references and pipeline items, the pins, the music choice and the owner's role choices. Kept by
 * the api with the order, so a reload or another browser resumes the same video; the browser keeps
 * a copy only as a cache. Nothing here is a secret; the api checks the brief again at run creation.
 */

/** The wizard steps a draft can stop at, in order. */
export const ORDER_DRAFT_STEPS = ['idea', 'references', 'pipeline', 'recipe', 'style', 'review'] as const;

/** C10 `CreateRunRequest.references` holds at most 50 refs. */
const MAX_DRAFT_REFERENCES = 50;

const refOrEmpty = z.union([z.literal(''), AssetRefSchema]);

const MusicChoiceDraftSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('track') }).strict(),
  z.object({ mode: z.literal('auto'), categories: MusicCategoryListSchema }).strict(),
]);

// Loose upper bounds: they only keep a tampered or stale draft from growing; the brief's own rules
// are checked when the run is created.
export const OrderDraftSchema = z
  .object({
    step: z.enum(ORDER_DRAFT_STEPS),
    values: z
      .object({
        recipeRef: z.union([z.literal(''), RecipeRefSchema]),
        topic: z.string().max(1000),
        sourceUrl: z.string().max(4096),
        // Drafts saved before the question existed have no key: the owner answers it on the way.
        siteCapture: z.enum(['', 'use', 'skip']).default(''),
        keyMessages: z.string().max(8000),
        targetDurationSec: z.string().max(10),
      })
      .strict(),
    instructions: z.string().max(BRIEF_INSTRUCTIONS_MAX),
    references: z.array(AssetRefSchema).max(MAX_DRAFT_REFERENCES),
    // Drafts saved before the pipeline step existed have no key: they start with none.
    // Rows added before routing used them have only ref and kind: they count as active, normal versions.
    pipelineItems: z
      .array(
        z
          .object({
            ref: AssetRefSchema,
            kind: AssetKindSchema,
            status: AssetStatusSchema.optional(),
            sensitivity: SensitivitySchema.optional(),
            role: OrderRoleSchema.optional(),
          })
          .strict(),
      )
      .max(MAX_DRAFT_REFERENCES)
      .default([]),
    choices: z
      .object({ voice: refOrEmpty.optional(), template: refOrEmpty.optional(), 'brand-kit': refOrEmpty.optional(), music: refOrEmpty.optional() })
      .strict(),
    // Drafts saved before the music choice existed have no key: they keep the preset's choice.
    musicChoice: MusicChoiceDraftSchema.nullable().default(null),
    // Drafts saved before roles were editable have no key: every item keeps its default role.
    roles: OrderRoleChoicesSchema.default({}),
    saved: z.object({ key: z.string().max(2000), ref: RecipeRefSchema }).strict().nullable(),
  })
  .strict();
export type OrderDraft = z.infer<typeof OrderDraftSchema>;

/** `PUT /orders/active/draft` body: the wizard's draft, or null to forget it. */
export const SaveOrderDraftRequestSchema = z.object({ draft: OrderDraftSchema.nullable() }).strict();
export type SaveOrderDraftRequest = z.infer<typeof SaveOrderDraftRequestSchema>;
