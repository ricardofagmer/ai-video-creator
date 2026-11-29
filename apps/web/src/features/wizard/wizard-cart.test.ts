import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { CartItem } from '../cart/cart-store';
import { choicesWithCartPins, wizardSeedFromCart } from './wizard-cart';

/* ADR 0013 findings 2 and 3: the cart's single-slot items become wizard pins, the rest references. */

function item(ref: string, kind: CartItem['kind'], extra: Partial<CartItem> = {}): CartItem {
  return { ref, name: ref, kind, status: 'active', sensitivity: 'normal', ...extra };
}

describe('wizardSeedFromCart', () => {
  it('pins a template, voice, brand kit and music held once and keeps the rest as references', () => {
    const seed = wizardSeedFromCart([
      item('tpl@1', 'template'),
      item('voice@1', 'ai-model', { voice: true }),
      item('brand@1', 'brand-kit'),
      item('song@1', 'music'),
      item('logo@1', 'image'),
      item('skill@1', 'skill'),
    ]);
    assert.deepEqual(seed.choices, { template: 'tpl@1', voice: 'voice@1', 'brand-kit': 'brand@1', music: 'song@1' });
    assert.deepEqual(seed.references, ['logo@1', 'skill@1']);
  });

  it('pins neither of two templates and keeps both as references', () => {
    const seed = wizardSeedFromCart([item('a@1', 'template'), item('b@1', 'template')]);
    assert.deepEqual(seed.choices, {});
    assert.deepEqual(seed.references, ['a@1', 'b@1']);
  });

  it('pins a biometric voice but never makes a biometric row a reference', () => {
    const seed = wizardSeedFromCart([item('clone@1', 'ai-model', { voice: true, sensitivity: 'biometric' }), item('face@1', 'image', { sensitivity: 'biometric' })]);
    assert.deepEqual(seed.choices, { voice: 'clone@1' });
    assert.deepEqual(seed.references, []);
  });

  it('leaves a draft version of a pin kind as a reference', () => {
    const seed = wizardSeedFromCart([item('tpl@2', 'template', { status: 'draft' })]);
    assert.deepEqual(seed.choices, {});
    assert.deepEqual(seed.references, ['tpl@2']);
  });
});

describe('choicesWithCartPins', () => {
  it('keeps every slot the owner already answered', () => {
    const seed = wizardSeedFromCart([item('tpl@1', 'template'), item('song@1', 'music')]);
    assert.deepEqual(choicesWithCartPins({ template: 'mine@1', music: '' }, seed), { template: 'mine@1', music: '' });
    assert.deepEqual(choicesWithCartPins({}, seed), { template: 'tpl@1', music: 'song@1' });
  });
});
