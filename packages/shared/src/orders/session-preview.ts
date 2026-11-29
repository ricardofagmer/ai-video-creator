import { type AssetStatus, type Sensitivity } from '../catalog/asset-kind';
import { assetFactLines, type AssetFactSource } from './asset-facts';
import { packagePathOf, referenceAnalysisPathOf, type PackagePlacement } from './package-paths';
import { renderSessionPrompt, renderSessionRules, useInstruction, type SessionPackageFacts, type SessionPackageItem } from './session-prompt';
import { includedItems, itemRoleOf, resolveOrder, type OrderConflict, type OrderExclusion, type OrderRole, type OrderRoleSource } from './video-order';

/**
 * One picked catalog version as the package needs it (ADR 0013): its facts, where it lands, its
 * inline text and whether an analysis of it exists. The watcher builds the real package from these;
 * the wizard previews the same `PROMPT.md` from them before the run starts.
 */
export type PackageVersion = AssetFactSource &
  OrderRoleSource &
  Omit<PackagePlacement, 'role' | 'kind'> & { name: string; status: AssetStatus; sensitivity: Sensitivity };

export interface PackageItemSource {
  ref: string;
  /** The recipe slot, or null for a run reference. */
  slot: string | null;
  version: PackageVersion;
  /** Text shown inline (a prompt, a text reference, a site's link); null when there is none. */
  text: string | null;
  /** A kept analysis of this item exists and goes in `analyses/`. */
  hasAnalysis: boolean;
  /** The owner's role for a run reference (phase 4); null or absent: the default. */
  chosenRole?: OrderRole | null;
}

/** The role of one source: the slot's, the owner's allowed choice, or the kind's default. */
export function sourceRoleOf(source: PackageItemSource): OrderRole {
  return itemRoleOf(source.version, source.slot, source.chosenRole ?? null);
}

/** The package item of one source with its role already decided. */
export function packageItemOf(source: PackageItemSource, role: SessionPackageItem['role']): SessionPackageItem {
  const { version } = source;
  const path = packagePathOf({ id: version.id, version: version.version, kind: version.kind, layout: version.layout, mimeType: version.mimeType, role });
  const files = path === null ? [] : [path];
  const analysis = source.hasAnalysis ? referenceAnalysisPathOf(source.ref) : null;
  // A biometric version shows nothing of itself; its ref and role are enough.
  const details = version.sensitivity === 'biometric' ? [] : assetFactLines(version);
  return { ref: source.ref, kind: version.kind, role, name: version.name, files, instruction: instructionOf(version, role, files, analysis), details, text: source.text, analysis };
}

/** A prompt written for an internal agent's packet names fields the session does not have. */
const INTERNAL_AGENT_NOTE =
  ' It was written for an internal agent: where it names packet fields (`WriterPacket.inputs...`, `claimId`), take its intent from the brief and the files here instead.';

function instructionOf(version: PackageVersion, role: SessionPackageItem['role'], files: readonly string[], analysis: string | null): string {
  const base = useInstruction(role, files, analysis);
  return version.kind === 'prompt' && version.details.audience === 'internal-agent' ? `${base}${INTERNAL_AGENT_NOTE}` : base;
}

export type SessionPreview =
  | { status: 'conflicts'; conflicts: OrderConflict[] }
  | { status: 'ready'; facts: SessionPackageFacts; prompt: string; rules: string; excluded: { ref: string; reason: OrderExclusion }[] };

/** The text a session would receive for these sources, with the same rules the watcher applies. */
export function previewSession(input: Omit<SessionPackageFacts, 'items' | 'siteAnalysis'> & { sources: readonly PackageItemSource[]; siteAnalysis: boolean }): SessionPreview {
  const candidates = input.sources.map((source) => ({
    ref: source.ref,
    kind: source.version.kind,
    role: sourceRoleOf(source),
    status: source.version.status,
    sensitivity: source.version.sensitivity,
    source,
  }));
  const order = resolveOrder(candidates);
  if (order.conflicts.length > 0) return { status: 'conflicts', conflicts: order.conflicts };
  const items = includedItems(order).map((candidate) => packageItemOf(candidate.source, candidate.role));
  const facts: SessionPackageFacts = { runId: input.runId, brief: input.brief, format: input.format, items, siteAnalysis: input.siteAnalysis ? 'analyses/site.json' : null };
  const excluded = order.items.flatMap((entry) => (entry.status === 'excluded' ? [{ ref: entry.item.ref, reason: entry.reason }] : []));
  return { status: 'ready', facts, prompt: renderSessionPrompt(facts), rules: renderSessionRules(facts), excluded };
}
