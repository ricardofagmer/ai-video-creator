import { type AssetKind } from '@studio/shared/catalog';
import { type StageId } from '@studio/shared/run-format';

/** The slots the editor knows; their labels live in `t.recipes.bindings.slots`. */
export type SlotId = 'voice' | 'brand-kit' | 'music';

/** One binding slot the editor offers (C2 `BindingSlot`, design/telas/06 "Vínculos"). */
export interface SlotSpec {
  slot: SlotId;
  kind: AssetKind;
  optional: boolean;
  /** Stage that needs the slot; null for slots every recipe may pin. */
  stage: StageId | null;
}

/**
 * Single-pin slots per stage, all optional: the studio composes the video from the director's look.
 * Prompts are not here: the preset's prompts are one repeatable `prompt`
 * slot that every agent reads.
 */
export const slotSpecs: readonly SlotSpec[] = [
  { slot: 'voice', kind: 'ai-model', optional: true, stage: 'narration' },
  { slot: 'brand-kit', kind: 'brand-kit', optional: true, stage: 'composition' },
  { slot: 'music', kind: 'music', optional: true, stage: 'music' },
];

/** Slots shown for the enabled stages, in stage order. */
export function slotsForStages(enabled: ReadonlySet<StageId>): SlotSpec[] {
  return slotSpecs.filter((spec) => spec.stage === null || enabled.has(spec.stage));
}

export function isKnownSlot(slot: string): boolean {
  return slotSpecs.some((spec) => spec.slot === slot);
}

/** The repeatable slot of the Scriptwriter's skills: one binding per skill, each sent as its own block. */
export const WRITER_SKILL_SLOT = 'skill:writer';

/** Every kind the editor can bind, for `allowedKinds` (C2) of a new recipe; prompts go to `prompt`, skills to `skill:writer`. */
export const editorKinds: readonly AssetKind[] = [...new Set<AssetKind>([...slotSpecs.map((spec) => spec.kind), 'prompt', 'skill'])];
