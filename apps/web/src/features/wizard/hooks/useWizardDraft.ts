'use client';

import { type ActiveOrder } from '@studio/shared/orders';
import { useCallback, useEffect, useRef, useState } from 'react';
import { cartInstructionsActions } from '@/features/cart/cart-instructions-store';
import { checkoutSourceUrlFrom, checkoutSourceUrlText } from '@/features/cart/cart-source-url';
import { cartActions, type CartItem } from '@/features/cart/cart-store';
import { browserStudioClient } from '@/lib/api';
import { choicesWithCartPins, wizardSeedFromCart } from '../wizard-cart';
import { draftForRecipes, emptyDraft, orderDraftOf, type WizardDraft } from '../wizard-draft';
import { clearDraft, readDraft, sessionDraftStorage, writeDraft } from '../wizard-storage';

/** C10 `CreateRunRequest.references` holds at most 50 refs. */
const MAX_REFERENCES = 50;
/** The draft is sent to the api at most once per this delay while the owner types. */
const SAVE_DELAY_MS = 600;

export interface WizardDraftState {
  draft: WizardDraft;
  update: (change: (draft: WizardDraft) => WizardDraft) => void;
  /** The answers came back from the api or from sessionStorage after a reload. */
  restored: boolean;
  /** Cart items preselected as references on a fresh start (spec section 5, step 1). */
  cartReferencesAdded: number;
  /** Forgets every answer and starts at the idea step again. */
  reset: () => void;
}

/** The api's order, or null when it cannot be reached: the wizard then works from the browser copy. */
async function readOrder(): Promise<ActiveOrder | null> {
  try {
    return await browserStudioClient.getActiveOrder();
  } catch {
    return null;
  }
}

/**
 * The draft of steps 0 to 4. The api keeps it with the active order (ADR 0013 phase 1), so a
 * reload, another tab or another browser resumes the same video; sessionStorage under
 * `studio.wizard.v1` is a cache for when the api cannot be reached. The first render is the empty
 * draft on the server and in the browser alike (no hydration mismatch); the stored draft is read
 * once after mounting.
 */
export function useWizardDraft(runnableRefs: readonly string[]): WizardDraftState {
  const [draft, setDraft] = useState<WizardDraft>(() => emptyDraft(''));
  const [loaded, setLoaded] = useState(false);
  const [restored, setRestored] = useState(false);
  const [cartReferencesAdded, setCartReferencesAdded] = useState(0);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let cancelled = false;
    void readOrder().then((order) => {
      if (cancelled) return;
      const stored = order?.draft ?? readDraft(sessionDraftStorage());
      // The api's items are the order; the browser copy stands in only when the api is down.
      const cart: readonly CartItem[] = order?.items ?? cartActions.snapshot();
      const seed = wizardSeedFromCart(cart, stored?.roles ?? {});
      const checkoutInstructions = (order?.instructions ?? cartInstructionsActions.snapshot()).trim();
      const checkoutSite = checkoutSourceUrlFrom(checkoutSourceUrlText(order?.siteUrl ?? cartInstructionsActions.sourceUrlSnapshot(), cart)) ?? '';
      const withCheckout = (current: WizardDraft): WizardDraft => ({
        ...current,
        choices: choicesWithCartPins(current.choices, seed),
        instructions: current.instructions.trim() === '' ? checkoutInstructions : current.instructions,
        values: current.values.sourceUrl.trim() === '' ? { ...current.values, sourceUrl: checkoutSite } : current.values,
      });
      if (stored !== null) {
        // A restored draft still takes what the order holds now, or an image added after the draft
        // was started would never reach the run.
        const restoredDraft = draftForRecipes(stored, runnableRefs);
        const added = seed.references
          .filter((ref) => !restoredDraft.references.includes(ref))
          .slice(0, Math.max(0, MAX_REFERENCES - restoredDraft.references.length));
        setDraft(withCheckout(added.length === 0 ? restoredDraft : { ...restoredDraft, references: [...restoredDraft.references, ...added] }));
        setCartReferencesAdded(added.length);
        setRestored(true);
      } else {
        const references = seed.references.slice(0, MAX_REFERENCES);
        setDraft((current) => withCheckout({ ...current, references }));
        setCartReferencesAdded(references.length);
      }
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
    // Read once on arrival; later changes of the recipe list come with a new page load.
  }, []);

  useEffect(() => {
    if (!loaded) return;
    writeDraft(sessionDraftStorage(), draft);
    if (saveTimer.current !== null) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      saveTimer.current = null;
      // The browser copy keeps the answers; the next change sends them again.
      void browserStudioClient.saveOrderDraft(orderDraftOf(draft)).catch(() => undefined);
    }, SAVE_DELAY_MS);
  }, [draft, loaded]);

  useEffect(
    () => () => {
      if (saveTimer.current !== null) clearTimeout(saveTimer.current);
    },
    [],
  );

  const update = useCallback((change: (current: WizardDraft) => WizardDraft) => setDraft(change), []);

  const reset = useCallback(() => {
    clearDraft(sessionDraftStorage());
    setDraft(emptyDraft(''));
    setRestored(false);
    setCartReferencesAdded(0);
  }, []);

  return { draft, update, restored, cartReferencesAdded, reset };
}
