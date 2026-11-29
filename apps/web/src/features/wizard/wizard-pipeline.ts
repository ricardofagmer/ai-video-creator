import { type AssetVersionView } from '@studio/shared/api';
import { type AssetKind } from '@studio/shared/catalog';
import { routeOrder, type OrderRoleChoices } from '@studio/shared/orders';
import { isSiteReference } from '@/features/catalog/site-link-draft';
import { type PipelineItem } from './wizard-draft';
import { type WizardChoices } from './wizard-recipe';

/** C10 `CreateRunRequest.references` holds at most 50 refs; references and pipeline items share them. */
export const MAX_RUN_ITEMS = 50;

/** The tabs of the "Add to pipeline" step, in the order the owner asked for them. */
export const pipelineTabs = ['sites', 'skills', 'templates', 'prompts', 'ai-writing', 'media-brand'] as const;
export type PipelineTab = (typeof pipelineTabs)[number];

/** Skills have their own tab here, so "AI & writing" lists the models only. */
const tabKinds: Readonly<Record<PipelineTab, readonly AssetKind[]>> = {
  sites: ['reference'],
  skills: ['skill'],
  templates: ['template'],
  prompts: ['prompt'],
  'ai-writing': ['ai-model'],
  'media-brand': ['music', 'sfx', 'brand-kit'],
};

export function kindsOfPipelineTab(tab: PipelineTab): readonly AssetKind[] {
  return tabKinds[tab];
}

/** The search cannot filter by reference sub-kind, so Sites keeps only the website references. */
export function versionInPipelineTab(tab: PipelineTab, version: AssetVersionView): boolean {
  if (!tabKinds[tab].includes(version.kind)) return false;
  return tab !== 'sites' || isSiteReference(version);
}

/**
 * The step 3 choices with the pins the pipeline items imply, by the order's one rule
 * (`routeOrder`): a template, brand kit, voice or music added once becomes the preset's pin unless
 * the owner chose that slot in "Voice and style". Two of one kind pin neither; the review shows the
 * conflict instead of a silent winner.
 */
export function choicesWithPipelinePins(choices: WizardChoices, items: readonly PipelineItem[], roles: OrderRoleChoices = {}): WizardChoices {
  const rows = items.map((item) => ({ ...item, status: item.status ?? 'active', sensitivity: item.sensitivity ?? 'normal' }));
  return { ...routeOrder(rows, roles).pins, ...choices };
}

/** Every ref the run takes: the references, then the pipeline items, once each and at most 50. */
export function runReferencesOf(references: readonly string[], items: readonly PipelineItem[]): string[] {
  return [...new Set([...references, ...items.map((item) => item.ref)])].slice(0, MAX_RUN_ITEMS);
}
