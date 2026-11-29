import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { DataHome } from '@studio/core/paths';
import { OrderDraftSchema, SaveActiveOrderRequestSchema, emptyActiveOrder } from '@studio/shared/orders';
import { ACTIVE_ORDER_FILE, ActiveOrderStore } from './active-order.store';

/* ADR 0013 phase 1: the active order lives in one api-written file of the data home. */

describe('ActiveOrderStore', () => {
  let root: string;
  let store: ActiveOrderStore;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'active-order-'));
    store = new ActiveOrderStore(new DataHome(root));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('reads an empty order before the first save', async () => {
    assert.deepEqual(await store.read(), emptyActiveOrder);
  });

  it('saves the whole order and reads it back with its time', async () => {
    const body = SaveActiveOrderRequestSchema.parse({
      items: [{ ref: 'logo@1', name: 'Logo', kind: 'image', status: 'active', sensitivity: 'normal' }],
      instructions: 'Keep it calm.',
      siteUrl: 'https://example.com/',
    });
    const saved = await store.save(body, new Date('2026-11-29T12:00:00.000Z'));
    assert.equal(saved.updatedAt, '2026-11-29T12:00:00.000Z');
    assert.deepEqual(await store.read(), saved);
    assert.ok((await readFile(join(root, ACTIVE_ORDER_FILE), 'utf8')).includes('"logo@1"'));
  });

  it('keeps the wizard draft when the cart is saved, and the cart when the draft is saved (phase 1)', async () => {
    const draft = OrderDraftSchema.parse({
      step: 'review',
      values: { recipeRef: '', topic: 'Launch day', sourceUrl: '', siteCapture: '', keyMessages: '', targetDurationSec: '30' },
      instructions: '',
      references: ['logo@1'],
      choices: {},
      musicChoice: { mode: 'track' },
      roles: { 'logo@1': 'style-reference' },
      saved: null,
    });
    await store.saveDraft(draft, new Date('2026-11-29T12:00:00.000Z'));
    const cart = SaveActiveOrderRequestSchema.parse({ items: [{ ref: 'logo@1', name: 'Logo', kind: 'image', status: 'active', sensitivity: 'normal', role: 'visual' }], instructions: '', siteUrl: null });
    await store.save(cart, new Date('2026-11-29T12:01:00.000Z'));
    assert.deepEqual((await store.read()).draft, draft);
    await store.saveDraft(null, new Date('2026-11-29T12:02:00.000Z'));
    const after = await store.read();
    assert.equal(after.draft, null);
    assert.deepEqual(after.items, cart.items);
  });

  it('reads a file that no longer validates as the empty order', async () => {
    await mkdir(join(root, 'orders'), { recursive: true });
    await writeFile(join(root, ACTIVE_ORDER_FILE), '{"format":9}');
    assert.deepEqual(await store.read(), emptyActiveOrder);
  });

  it('refuses a body with a repeated item or more than 50 items', () => {
    const item = { ref: 'logo@1', name: 'Logo', kind: 'image', status: 'active', sensitivity: 'normal' };
    assert.equal(SaveActiveOrderRequestSchema.safeParse({ items: [item, item], instructions: '', siteUrl: null }).success, false);
    const many = Array.from({ length: 51 }, (_, index) => ({ ...item, ref: `img${index}@1` }));
    assert.equal(SaveActiveOrderRequestSchema.safeParse({ items: many, instructions: '', siteUrl: null }).success, false);
  });
});
