import type { CartItem } from '../cart/cart-store';
import type { WizardChoices, WizardSlot } from './wizard-recipe';

/**
 * How the cart enters the "Criar vídeo" wizard (ADR 0013, findings 2 and 3 of
 * docs/specs/2026-11-29-video-order-and-claude-code-session-design.md). A template, voice, brand
 * kit or music the cart holds once becomes that pin, as checkout promised; everything else rides
 * as a run reference, which the session stage treats as required (D7). Biometric rows never become
 * references; a biometric voice may still be the voice pin.
 */
export interface WizardCartSeed {
  choices: WizardChoices;
  references: string[];
}

function slotOf(item: CartItem): WizardSlot | null {
  if (item.kind === 'template') return 'template';
  if (item.kind === 'brand-kit') return 'brand-kit';
  if (item.kind === 'music') return 'music';
  if (item.kind === 'ai-model' && item.voice === true) return 'voice';
  return null;
}

/**
 * Pins for kinds the cart holds exactly once as an active version. Two of one kind pin neither:
 * both stay references, and the session stage reports the conflict instead of a silent winner.
 */
export function wizardSeedFromCart(cart: readonly CartItem[]): WizardCartSeed {
  const bySlot = new Map<WizardSlot, CartItem[]>();
  for (const item of cart) {
    const slot = slotOf(item);
    if (slot === null || item.status !== 'active') continue;
    bySlot.set(slot, [...(bySlot.get(slot) ?? []), item]);
  }
  const choices: Partial<Record<WizardSlot, string>> = {};
  const pinned = new Set<string>();
  for (const [slot, items] of bySlot) {
    const only = items.length === 1 ? items[0] : undefined;
    if (only === undefined) continue;
    choices[slot] = only.ref;
    pinned.add(only.ref);
  }
  const references = cart.filter((item) => !pinned.has(item.ref) && item.sensitivity !== 'biometric').map((item) => item.ref);
  return { choices, references };
}

/** The draft's choices with the cart's pins for every slot the owner has not answered yet. */
export function choicesWithCartPins(current: WizardChoices, seed: WizardCartSeed): WizardChoices {
  return { ...seed.choices, ...current };
}
