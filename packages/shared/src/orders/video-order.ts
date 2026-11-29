import { z } from 'zod';
import { AssetRefSchema, type AssetKind, type AssetStatus, type Sensitivity } from '../catalog/asset-kind';

/**
 * Video order (ADR 0013, CONTEXT.md "Video order"). Every item the owner picked for one video has
 * exactly one role, and every included item is required (D7): nothing is "reference only".
 */
export const OrderRoleSchema = z.enum([
  'template',
  'voice',
  'brand-kit',
  'music',
  'sound',
  'skill',
  'prompt',
  'visual',
  'style-reference',
  'site',
  'reference-text',
  'model',
]);
export type OrderRole = z.infer<typeof OrderRoleSchema>;

/** Roles one video can fill once: two items of one of these can never both be used. */
export const singleUseRoles: readonly OrderRole[] = ['template', 'voice', 'brand-kit', 'music'];

/** Why the resolver leaves an item out. Every other item is part of the prompt and required. */
export const OrderExclusionSchema = z.enum([
  /** A deprecated version: the studio never uses one in new work. */
  'inactive',
  /** Biometric material other than a voice: its bytes never leave the studio (ADR 0003). */
  'biometric',
]);
export type OrderExclusion = z.infer<typeof OrderExclusionSchema>;

/** What the resolver needs to know of one picked catalog version. */
export interface OrderCandidate {
  ref: string;
  kind: AssetKind;
  role: OrderRole;
  status: AssetStatus;
  sensitivity: Sensitivity;
}

export type ResolvedOrderItem<T extends OrderCandidate = OrderCandidate> =
  | { status: 'included'; item: T }
  | { status: 'excluded'; item: T; reason: OrderExclusion };

/** Two or more included items fill a role that one video can fill once. */
export const OrderConflictSchema = z
  .object({ rule: z.literal('duplicate-role'), role: OrderRoleSchema, refs: z.array(AssetRefSchema).min(2).max(50) })
  .strict();
export type OrderConflict = z.infer<typeof OrderConflictSchema>;

export interface ResolvedOrder<T extends OrderCandidate = OrderCandidate> {
  items: ResolvedOrderItem<T>[];
  /** Non-empty means the order cannot become a video until the owner removes items. */
  conflicts: OrderConflict[];
}

/** What decides a role: the kind, plus the details of a model or a reference. Any C1 version fits. */
export type OrderRoleSource =
  | { kind: 'ai-model'; details: { modelType: string; provider: string } }
  | { kind: 'reference'; details: { subKind: ReferenceSubKind } }
  | { kind: Exclude<AssetKind, 'ai-model' | 'reference'> };

type ReferenceSubKind = 'video' | 'image' | 'audio' | 'style' | 'screenshot-set' | 'text' | 'website';

/**
 * The role of one catalog version (ADR 0013 decision 1). A recipe slot wins over the kind when it
 * names a role; otherwise the kind and, for references, the sub-kind decide.
 */
export function orderRoleOf(version: OrderRoleSource, slot: string | null = null): OrderRole {
  if (slot === 'voice') return 'voice';
  if (slot === 'template') return 'template';
  if (slot === 'brand-kit') return 'brand-kit';
  if (slot === 'music') return 'music';
  switch (version.kind) {
    case 'template':
      return 'template';
    case 'brand-kit':
      return 'brand-kit';
    case 'music':
      return 'music';
    case 'sfx':
      return 'sound';
    case 'skill':
      return 'skill';
    case 'prompt':
      return 'prompt';
    case 'image':
      return 'visual';
    case 'ai-model':
      return isVoiceModel(version.details) ? 'voice' : 'model';
    case 'reference':
      return referenceRole(version.details.subKind);
  }
}

const alternativeRoles: Partial<Record<OrderRole, OrderRole>> = {
  visual: 'style-reference',
  'style-reference': 'visual',
  music: 'sound',
  sound: 'music',
  prompt: 'reference-text',
  'reference-text': 'prompt',
};

/**
 * The roles the owner may give an item whose default role is `role` (ADR 0013 phase 4), the default
 * first. A role only changes how the session is told to use the item, never what it may read: a
 * still can be shown or matched for style, a track can be the bed or an effect, a text can be
 * followed or used as source material.
 */
export function rolesFrom(role: OrderRole): readonly OrderRole[] {
  const other = alternativeRoles[role];
  return other === undefined ? [role] : [role, other];
}

/** The roles the owner may give one version, the default first. */
export function allowedRolesOf(version: OrderRoleSource): readonly OrderRole[] {
  return rolesFrom(orderRoleOf(version));
}

/**
 * The role of one order item. An item bound to a recipe slot keeps the slot's role; a run item
 * takes the owner's choice when that version allows it, else the default of its kind. A choice the
 * version does not allow is ignored, not an error, so a stale choice never blocks a run.
 */
export function itemRoleOf(version: OrderRoleSource, slot: string | null, chosen: OrderRole | null = null): OrderRole {
  if (slot !== null) return orderRoleOf(version, slot);
  return chosen !== null && allowedRolesOf(version).includes(chosen) ? chosen : orderRoleOf(version);
}

/** Owner's role choices for run items, by ref (ADR 0013 phase 4); absent means the default role. */
export const OrderRoleChoicesSchema = z
  .record(AssetRefSchema, OrderRoleSchema)
  .refine((choices) => Object.keys(choices).length <= 50, { message: 'at most 50 role choices' });
export type OrderRoleChoices = z.infer<typeof OrderRoleChoicesSchema>;

function isVoiceModel(details: { modelType: string; provider: string }): boolean {
  return details.modelType === 'voice-clone' || details.provider === 'elevenlabs' || details.provider === 'local-voice';
}

function referenceRole(subKind: ReferenceSubKind): OrderRole {
  switch (subKind) {
    case 'video':
    case 'style':
    case 'screenshot-set':
      return 'style-reference';
    case 'image':
      return 'visual';
    case 'audio':
      return 'sound';
    case 'text':
      return 'reference-text';
    case 'website':
      return 'site';
  }
}

/**
 * The one routing rule (ADR 0013 decision 1). Each item is included, or excluded with a reason;
 * included items that compete for a single-use role are conflicts. The same ref picked twice
 * counts once. Pure and browser-safe, so screens and the watcher always agree.
 */
export function resolveOrder<T extends OrderCandidate>(candidates: readonly T[]): ResolvedOrder<T> {
  const seen = new Set<string>();
  const items: ResolvedOrderItem<T>[] = [];
  for (const item of candidates) {
    if (seen.has(item.ref)) continue;
    seen.add(item.ref);
    if (item.status === 'deprecated') items.push({ status: 'excluded', item, reason: 'inactive' });
    else if (item.sensitivity === 'biometric' && item.role !== 'voice') items.push({ status: 'excluded', item, reason: 'biometric' });
    else items.push({ status: 'included', item });
  }
  const conflicts: OrderConflict[] = [];
  for (const role of singleUseRoles) {
    const refs = items.filter((entry) => entry.status === 'included' && entry.item.role === role).map((entry) => entry.item.ref);
    if (refs.length > 1) conflicts.push({ rule: 'duplicate-role', role, refs });
  }
  return { items, conflicts };
}

/** The included items only, in order. */
export function includedItems<T extends OrderCandidate>(order: ResolvedOrder<T>): T[] {
  return order.items.flatMap((entry) => (entry.status === 'included' ? [entry.item] : []));
}
