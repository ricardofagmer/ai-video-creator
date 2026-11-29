import { z } from 'zod';
import { AssetKindSchema, AssetRefSchema, AssetStatusSchema, SensitivitySchema } from '../catalog/asset-kind';
import { IsoDateTimeSchema } from '../common/ids';
import { BRIEF_INSTRUCTIONS_MAX } from '../recipes/brief';
import { OrderDraftSchema } from './order-draft';
import { OrderRoleSchema } from './video-order';

/**
 * The active video order (ADR 0013 decision 1, phase 1): what the owner picked in the catalog,
 * with the checkout's instructions and site, kept by the api so every tab and browser sees the
 * same order and the wizard reads it. One per studio: the studio has one owner (PRD 0001, D8).
 */

/** Same cap as C10 `CreateRunRequest.references`: a bigger order could never become one run. */
export const ORDER_ITEMS_MAX = 50;
/** Same cap as the brief's `sourceUrl`. */
export const ORDER_SITE_URL_MAX = 2048;

export const ActiveOrderItemSchema = z
  .object({
    ref: AssetRefSchema,
    name: z.string().min(1).max(200),
    kind: AssetKindSchema,
    status: AssetStatusSchema,
    sensitivity: SensitivitySchema,
    /** The page link of a website reference; absent otherwise. */
    siteUrl: z.string().max(ORDER_SITE_URL_MAX).optional(),
    /** A voice model, so screens offer "Ouvir" and the order treats it as the voice. */
    voice: z.boolean().optional(),
    /** The version's default role, set when it was added (ADR 0013 phase 2); older rows have none. */
    role: OrderRoleSchema.optional(),
  })
  .strict();
export type ActiveOrderItem = z.infer<typeof ActiveOrderItemSchema>;

const orderFields = {
  items: z
    .array(ActiveOrderItemSchema)
    .max(ORDER_ITEMS_MAX)
    .refine((items) => new Set(items.map((item) => item.ref)).size === items.length, { message: 'an item appears at most once' }),
  /** The owner's instructions for the video; empty when none. */
  instructions: z.string().max(BRIEF_INSTRUCTIONS_MAX),
  /** The site text the owner typed at checkout; null when untouched (the first site item is used). */
  siteUrl: z.string().max(ORDER_SITE_URL_MAX).nullable(),
};

/** `PUT /orders/active` body: the whole order, replacing the stored one. */
export const SaveActiveOrderRequestSchema = z.object(orderFields).strict();
export type SaveActiveOrderRequest = z.infer<typeof SaveActiveOrderRequestSchema>;

/**
 * `GET` and `PUT /orders/active` response, and the stored file. `updatedAt` null: never saved.
 * `draft` is the wizard's answers (phase 1), saved on its own route so the cart and the wizard never
 * overwrite each other's part; files written before it existed have none.
 */
export const ActiveOrderSchema = z
  .object({ format: z.literal(1), ...orderFields, draft: OrderDraftSchema.nullable().default(null), updatedAt: IsoDateTimeSchema.nullable() })
  .strict();
export type ActiveOrder = z.infer<typeof ActiveOrderSchema>;

export const emptyActiveOrder: ActiveOrder = { format: 1, items: [], instructions: '', siteUrl: null, draft: null, updatedAt: null };
