'use client';

import { type ActiveOrder, type SaveActiveOrderRequest } from '@studio/shared/orders';
import { browserStudioClient } from '@/lib/api';
import { cartInstructionsActions, subscribeCartTexts } from './cart-instructions-store';
import { cartActions, subscribeCart } from './cart-store';

/**
 * Keeps the cart and the checkout texts in step with the api's active order (ADR 0013 phase 1), so
 * every tab and browser, and the wizard, see one order. The browser copy stays as a cache: the
 * page works from it while the api answers, and keeps working when the api is down.
 *
 * Start: an order the api has saved replaces the browser copy; with none saved yet, a non-empty
 * browser copy is sent up once (the move from the old browser-only cart). After that every change
 * is sent, at most once per `PUSH_DELAY_MS`, and a newer order is read back when the window gets focus.
 */
const PUSH_DELAY_MS = 400;

let started = false;
let applyingRemote = false;
let pushTimer: ReturnType<typeof setTimeout> | null = null;
let lastUpdatedAt: string | null = null;

function orderOfBrowser(): SaveActiveOrderRequest {
  return { items: [...cartActions.snapshot()], instructions: cartInstructionsActions.snapshot(), siteUrl: cartInstructionsActions.sourceUrlSnapshot() };
}

function isEmpty(order: SaveActiveOrderRequest): boolean {
  return order.items.length === 0 && order.instructions === '' && order.siteUrl === null;
}

function applyRemote(order: ActiveOrder): void {
  applyingRemote = true;
  try {
    cartActions.replace(order.items);
    cartInstructionsActions.replace(order.instructions, order.siteUrl);
  } finally {
    applyingRemote = false;
  }
  lastUpdatedAt = order.updatedAt;
}

function schedulePush(): void {
  if (applyingRemote) return;
  if (pushTimer !== null) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    browserStudioClient
      .saveActiveOrder(orderOfBrowser())
      .then((saved) => {
        lastUpdatedAt = saved.updatedAt;
      })
      // The browser copy still holds the change; the next change or focus sends it again.
      .catch(() => undefined);
  }, PUSH_DELAY_MS);
}

async function pullIfNewer(): Promise<void> {
  if (pushTimer !== null) return;
  const order = await browserStudioClient.getActiveOrder();
  if (order.updatedAt !== null && order.updatedAt !== lastUpdatedAt) applyRemote(order);
}

/** Starts the sync once per page; later calls do nothing. */
export function startCartSync(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  void browserStudioClient
    .getActiveOrder()
    .then((order) => {
      if (order.updatedAt !== null) applyRemote(order);
      else if (!isEmpty(orderOfBrowser())) schedulePush();
    })
    // No api: the cart keeps working from the browser copy and is sent on the next change.
    .catch(() => undefined)
    .finally(() => {
      subscribeCart(schedulePush);
      subscribeCartTexts(schedulePush);
      window.addEventListener('focus', () => void pullIfNewer().catch(() => undefined));
    });
}
