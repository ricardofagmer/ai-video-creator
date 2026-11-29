import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ActiveOrderSchema, emptyActiveOrder } from './active-order';
import { OrderDraftSchema } from './order-draft';
import { orderCompositionConflicts, routeOrder, rolesOfItem, type OrderListItem } from './order-items';
import { allowedRolesOf, itemRoleOf } from './video-order';

/* ADR 0013 phases 1, 2 and 4: one routing rule for every screen, editable roles, the draft on the server. */

function row(ref: string, kind: OrderListItem['kind'], extra: Partial<OrderListItem> = {}): OrderListItem {
  return { ref, kind, status: 'active', sensitivity: 'normal', ...extra };
}

describe('roles the owner may choose', () => {
  it('offers a second role only where the item can be used two ways', () => {
    assert.deepEqual(allowedRolesOf({ kind: 'image' }), ['visual', 'style-reference']);
    assert.deepEqual(allowedRolesOf({ kind: 'music' }), ['music', 'sound']);
    assert.deepEqual(allowedRolesOf({ kind: 'prompt' }), ['prompt', 'reference-text']);
    assert.deepEqual(allowedRolesOf({ kind: 'template' }), ['template']);
    assert.deepEqual(allowedRolesOf({ kind: 'reference', details: { subKind: 'website' } }), ['site']);
  });

  it('applies an allowed choice to a run item, ignores a disallowed one and never changes a slot', () => {
    assert.equal(itemRoleOf({ kind: 'image' }, null, 'style-reference'), 'style-reference');
    assert.equal(itemRoleOf({ kind: 'image' }, null, 'voice'), 'visual');
    assert.equal(itemRoleOf({ kind: 'music' }, 'music', 'sound'), 'music');
  });

  it('reads the role of a row saved before roles were kept from its kind', () => {
    assert.deepEqual(rolesOfItem(row('site@1', 'reference', { siteUrl: 'https://example.com/' })), ['site']);
    assert.deepEqual(rolesOfItem(row('clip@1', 'reference')), ['style-reference', 'visual']);
    assert.deepEqual(rolesOfItem(row('voice@1', 'ai-model', { voice: true })), ['voice']);
  });
});

describe('routeOrder', () => {
  it('pins single-use roles held once by an active row and sends the rest as references', () => {
    const routing = routeOrder([row('tpl@1', 'template'), row('tpl@2', 'template', { status: 'draft' }), row('logo@1', 'image')]);
    assert.deepEqual(routing.conflicts, [{ rule: 'duplicate-role', role: 'template', refs: ['tpl@1', 'tpl@2'] }]);
    assert.deepEqual(routing.pins, {});
    assert.deepEqual(routing.references, ['tpl@1', 'tpl@2', 'logo@1']);
  });

  it('lets a role choice move a track out of the music pin', () => {
    const routing = routeOrder([row('a@1', 'music'), row('b@1', 'music')], { 'b@1': 'sound' });
    assert.deepEqual(routing.conflicts, []);
    assert.deepEqual(routing.pins, { music: 'a@1' });
    assert.deepEqual(routing.included, [
      { ref: 'a@1', role: 'music' },
      { ref: 'b@1', role: 'sound' },
    ]);
  });

  it('keeps a biometric voice as the pin only and leaves a deprecated row out', () => {
    const routing = routeOrder([row('clone@1', 'ai-model', { voice: true, sensitivity: 'biometric' }), row('old@1', 'image', { status: 'deprecated' })]);
    assert.deepEqual(routing.pins, { voice: 'clone@1' });
    assert.deepEqual(routing.references, []);
    assert.deepEqual(routing.referenceable, []);
    assert.deepEqual(routing.excluded, [{ ref: 'old@1', reason: 'inactive' }]);
  });

  it('shows the conflicts in the screens shape', () => {
    assert.deepEqual(orderCompositionConflicts([{ rule: 'duplicate-role', role: 'voice', refs: ['a@1', 'b@1'] }]), [
      { rule: 'duplicate-kind', kind: 'ai-model', refs: ['a@1', 'b@1'] },
    ]);
  });
});

describe('order draft on the server', () => {
  it('reads an order file written before the draft existed', () => {
    const old = { format: 1, items: [], instructions: '', siteUrl: null, updatedAt: null };
    assert.deepEqual(ActiveOrderSchema.parse(old), emptyActiveOrder);
  });

  it('reads a draft saved before roles and routed pipeline rows existed', () => {
    const draft = OrderDraftSchema.parse({
      step: 'review',
      values: { recipeRef: '', topic: 'x', sourceUrl: '', keyMessages: '', targetDurationSec: '' },
      instructions: '',
      references: [],
      pipelineItems: [{ ref: 'tpl@1', kind: 'template' }],
      choices: {},
      saved: null,
    });
    assert.deepEqual(draft.roles, {});
    assert.equal(draft.musicChoice, null);
  });

  it('refuses a role that is not a role', () => {
    const result = OrderDraftSchema.safeParse({
      step: 'idea',
      values: { recipeRef: '', topic: '', sourceUrl: '', siteCapture: '', keyMessages: '', targetDurationSec: '' },
      instructions: '',
      references: [],
      choices: {},
      roles: { 'logo@1': 'boss' },
      saved: null,
    });
    assert.equal(result.success, false);
  });
});
