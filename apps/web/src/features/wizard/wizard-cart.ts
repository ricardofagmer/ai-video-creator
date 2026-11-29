import { routeOrder, type OrderListItem, type OrderRoleChoices } from '@studio/shared/orders';
import type { WizardChoices } from './wizard-recipe';

/**
 * How the order enters the "Criar vídeo" wizard (ADR 0013, findings 2 and 3 of
 * docs/specs/2026-11-29-video-order-and-claude-code-session-design.md). `routeOrder` decides: a
 * template, voice, brand kit or music the order holds once, as an active version, becomes that pin;
 * every other included item rides as a run reference, which the session stage treats as required
 * (D7). Two of a single-use role pin neither: both stay references and the conflict blocks the run.
 */
export interface WizardCartSeed {
  choices: WizardChoices;
  references: string[];
}

export function wizardSeedFromCart(cart: readonly OrderListItem[], roles: OrderRoleChoices = {}): WizardCartSeed {
  const routing = routeOrder(cart, roles);
  return { choices: { ...routing.pins }, references: routing.references };
}

/** The draft's choices with the cart's pins for every slot the owner has not answered yet. */
export function choicesWithCartPins(current: WizardChoices, seed: WizardCartSeed): WizardChoices {
  return { ...seed.choices, ...current };
}
