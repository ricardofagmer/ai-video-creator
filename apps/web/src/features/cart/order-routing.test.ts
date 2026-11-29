import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { describe, it } from 'node:test';
import { choicesWithPipelinePins } from '../wizard/wizard-pipeline';
import { cartConflictsOf, cartPlacements, cartRunReferences } from './cart-bindings';
import { type CartItem } from './cart-store';

/* ADR 0013 phase 2: every screen routes the order through `routeOrder`, and nothing else does. */

function item(ref: string, kind: CartItem['kind'], extra: Partial<CartItem> = {}): CartItem {
  return { ref, name: ref, kind, status: 'active', sensitivity: 'normal', ...extra };
}

describe('cart placements', () => {
  it('fixes the single-use roles held once and keeps every other item as a required item', () => {
    const placements = cartPlacements([item('tpl@1', 'template'), item('logo@1', 'image'), item('old@1', 'image', { status: 'deprecated' })]);
    assert.deepEqual(placements.get('tpl@1'), { group: 'pin', role: 'template' });
    assert.deepEqual(placements.get('logo@1'), { group: 'item', role: 'visual' });
    assert.deepEqual(placements.get('old@1'), { group: 'excluded', reason: 'inactive' });
  });

  it('reports two voices as a conflict and pins neither', () => {
    const cart = [item('a@1', 'ai-model', { voice: true }), item('b@1', 'ai-model', { voice: true })];
    assert.deepEqual(cartConflictsOf(cart), [{ rule: 'duplicate-kind', kind: 'ai-model', refs: ['a@1', 'b@1'] }]);
    assert.equal(cartPlacements(cart).get('a@1')?.group, 'item');
  });

  it('never sends a biometric item as a run reference', () => {
    const cart = [item('clone@1', 'ai-model', { voice: true, sensitivity: 'biometric' }), item('face@1', 'image', { sensitivity: 'biometric' }), item('logo@1', 'image')];
    assert.deepEqual(cartRunReferences(cart, new Set()), ['logo@1']);
    assert.deepEqual(cartPlacements(cart).get('face@1'), { group: 'excluded', reason: 'biometric' });
  });

  it('uses the role kept on the row over the kind', () => {
    const placements = cartPlacements([item('clip@1', 'reference', { role: 'visual' })]);
    assert.deepEqual(placements.get('clip@1'), { group: 'item', role: 'visual' });
  });
});

describe('pipeline pins', () => {
  it('pins a template added once and none of two', () => {
    assert.deepEqual(choicesWithPipelinePins({}, [{ ref: 'tpl@1', kind: 'template' }]), { template: 'tpl@1' });
    assert.deepEqual(choicesWithPipelinePins({}, [{ ref: 'a@1', kind: 'template' }, { ref: 'b@1', kind: 'template' }]), {});
  });

  it('keeps a slot the owner chose and lets a track given the sound role pin no music', () => {
    assert.deepEqual(choicesWithPipelinePins({ template: 'mine@1' }, [{ ref: 'tpl@1', kind: 'template' }]), { template: 'mine@1' });
    assert.deepEqual(choicesWithPipelinePins({}, [{ ref: 'song@1', kind: 'music' }], { 'song@1': 'sound' }), {});
  });
});

/** Source files of the screens that show or send the order. */
async function screenFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true, recursive: true });
  return entries
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.test.ts'))
    .map((entry) => join(entry.parentPath, entry.name));
}

describe('routing boundary', () => {
  it('lets no cart, wizard or run screen test an item status or sensitivity to route it', async () => {
    const features = join(process.cwd(), 'src', 'features');
    const files = [...(await screenFiles(join(features, 'cart'))), ...(await screenFiles(join(features, 'wizard'))), ...(await screenFiles(join(features, 'runs')))];
    // Item fields are named `item`, `entry`, `version` or `source` on these screens; a recipe's status
    // and a "not normal" badge are not routing.
    const rule = /\b(item|entry|version|source)\.(status|sensitivity)\s*[!=]==\s*'(active|draft|deprecated|biometric)'/;
    // The run references picker lists catalog search results, never order items; it hides biometric rows there.
    const allowed = new Set(['runs/components/RunReferencesPicker.tsx']);
    const offenders = [];
    for (const file of files) {
      const name = relative(features, file);
      if (allowed.has(name)) continue;
      if (rule.test(await readFile(file, 'utf8'))) offenders.push(name);
    }
    assert.deepEqual(offenders, []);
  });

  it('keeps the old routing functions gone', async () => {
    const files = await screenFiles(join(process.cwd(), 'src'));
    const names = /\b(cartDestinations|runReferencesFromCart|cartConflicts)\b/;
    const offenders = [];
    for (const file of files) if (names.test(await readFile(file, 'utf8'))) offenders.push(relative(process.cwd(), file));
    assert.deepEqual(offenders, []);
  });
});
