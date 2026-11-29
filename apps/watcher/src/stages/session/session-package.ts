import { constants } from 'node:fs';
import { copyFile, cp, lstat, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { type ReferenceAnalysisEntry, type SiteAnalysis } from '@studio/shared/agents';
import { FolderManifestSchema, RelativePathSchema, contentStorePath, type AssetVersion } from '@studio/shared/catalog';
import {
  includedItems,
  isInlineItem,
  isInlineTextMime,
  itemRoleOf,
  type OrderRole,
  packageItemOf,
  referenceAnalysisPathOf,
  renderSessionPrompt,
  renderSessionRules,
  resolveOrder,
  sessionManifestOf,
  sessionPackagePaths,
  type OrderConflict,
  type OrderExclusion,
  type SessionManifest,
  type SessionPackageFacts,
  type SessionPackageItem,
} from '@studio/shared/orders';
import type { ResolvedAsset, StageExecutionContext } from '@studio/shared/ports';

/**
 * Builds the Claude Code session package of one `session` attempt (ADR 0013 decision 3): every
 * order item copied in (D4), skills installed whole, analyses written, `CLAUDE.md`, `PROMPT.md`
 * and `manifest.json`. A biometric voice is never copied: the watcher speaks it (D3).
 */

/** Above this size a file is linked, not copied (D4). */
export const LINK_ABOVE_BYTES = 500 * 1024 * 1024;
/** A prompt or text reference is shown inline up to this many characters. */
const INLINE_TEXT_MAX_CHARS = 40_000;

export interface PackageSource {
  ref: string;
  /** The recipe slot, or null for a run reference. */
  slot: string | null;
  asset: ResolvedAsset;
  version: AssetVersion;
  /** The owner's role for a run reference (run.json `roles`); null: the default. */
  chosenRole: OrderRole | null;
}

export interface SessionPackage {
  directory: string;
  manifest: SessionManifest;
  facts: SessionPackageFacts;
  /** The voice item, spoken by the watcher between turns; null when the order has none. */
  voice: { ref: string; slot: string | null } | null;
  /** Items the resolver left out, by ref, with the reason (the owner sees them in the summary). */
  excluded: { ref: string; reason: OrderExclusion }[];
}

export type PackageOutcome = { status: 'built'; package: SessionPackage } | { status: 'conflicts'; conflicts: OrderConflict[] };

/** `<data home>/handoffs/<runId>/<NN>-session-a<attempt>`: beside `runs/`, outside the run folder. */
export function packageDirectoryOf(context: Pick<StageExecutionContext, 'runDir' | 'runId' | 'stage' | 'attempt'>): string {
  const dataHome = resolve(context.runDir, '..', '..');
  const stage = String(context.stage.stageNumber).padStart(2, '0');
  return join(dataHome, 'handoffs', context.runId, `${stage}-session-a${context.attempt}`);
}

async function placeFile(source: string, target: string, sizeBytes: number): Promise<void> {
  await mkdir(dirname(target), { recursive: true });
  if (sizeBytes > LINK_ABOVE_BYTES) await symlink(source, target);
  else await copyFile(source, target, constants.COPYFILE_EXCL);
}

/** A stored folder: its manifest blob lists files by hash, each a blob in the same content store. */
async function copyStoredFolder(asset: ResolvedAsset, target: string): Promise<void> {
  const storeRoot = asset.absolutePath.slice(0, asset.absolutePath.length - contentStorePath(asset.contentHash).length);
  const manifest = FolderManifestSchema.parse(JSON.parse(await readFile(asset.absolutePath, 'utf8')));
  for (const entry of manifest.files) {
    const relative = RelativePathSchema.parse(entry.path);
    const destination = resolve(target, relative);
    if (!destination.startsWith(`${resolve(target)}${sep}`)) throw new Error('folder entry escapes the package');
    await placeFile(join(storeRoot, contentStorePath(entry.contentHash)), destination, entry.sizeBytes);
  }
}

/** A registered folder: copied as it is, links left out so nothing points outside the package. */
async function copyReferencedFolder(asset: ResolvedAsset, target: string): Promise<void> {
  await cp(asset.absolutePath, target, {
    recursive: true,
    errorOnExist: true,
    filter: async (path) => !(await lstat(path)).isSymbolicLink(),
  });
}

/** Copies one item to its package path: a folder whole, a file (linked above the size limit). */
async function copyAssetTo(asset: ResolvedAsset, target: string): Promise<void> {
  if (asset.layout === 'folder') {
    if (asset.storage === 'store') await copyStoredFolder(asset, target);
    else await copyReferencedFolder(asset, target);
    return;
  }
  await placeFile(asset.absolutePath, target, asset.sizeBytes);
}

async function inlineText(asset: ResolvedAsset): Promise<string | null> {
  if (asset.layout !== 'file' || !isInlineTextMime(asset.mimeType)) return null;
  const text = await readFile(asset.absolutePath, 'utf8');
  return text.length > INLINE_TEXT_MAX_CHARS ? `${text.slice(0, INLINE_TEXT_MAX_CHARS)}\n\n[cut at ${INLINE_TEXT_MAX_CHARS} characters]` : text;
}

export interface PackageInput {
  context: StageExecutionContext;
  sources: readonly PackageSource[];
  referenceAnalyses: readonly ReferenceAnalysisEntry[];
  siteAnalysis: SiteAnalysis | null;
}

/** Builds the package in a fresh folder; an earlier attempt's folder is removed first. */
export async function buildSessionPackage(input: PackageInput): Promise<PackageOutcome> {
  const { context } = input;
  const candidates = input.sources.map((source) => ({
    ref: source.ref,
    kind: source.version.kind,
    role: itemRoleOf(source.version, source.slot, source.chosenRole),
    status: source.version.status,
    sensitivity: source.asset.sensitivity,
    source,
  }));
  const order = resolveOrder(candidates);
  if (order.conflicts.length > 0) return { status: 'conflicts', conflicts: order.conflicts };

  const directory = packageDirectoryOf(context);
  await rm(directory, { recursive: true, force: true });
  await mkdir(join(directory, sessionPackagePaths.output, 'work'), { recursive: true, mode: 0o700 });

  const analysisFiles: string[] = [];
  const analysisByRef = new Map<string, string>();
  for (const entry of input.referenceAnalyses) {
    const path = referenceAnalysisPathOf(entry.ref);
    await mkdir(dirname(join(directory, path)), { recursive: true });
    await writeFile(join(directory, path), `${JSON.stringify(entry, null, 2)}\n`);
    analysisFiles.push(path);
    analysisByRef.set(entry.ref, path);
  }
  let siteAnalysis: string | null = null;
  if (input.siteAnalysis !== null) {
    siteAnalysis = `${sessionPackagePaths.analyses}/site.json`;
    await mkdir(join(directory, sessionPackagePaths.analyses), { recursive: true });
    await writeFile(join(directory, siteAnalysis), `${JSON.stringify(input.siteAnalysis, null, 2)}\n`);
    analysisFiles.push(siteAnalysis);
  }

  const items: SessionPackageItem[] = [];
  let voice: SessionPackage['voice'] = null;
  for (const candidate of includedItems(order)) {
    const { source, role } = candidate;
    const { asset, version } = source;
    if (role === 'voice') voice ??= { ref: source.ref, slot: source.slot };
    const text = isInlineItem({ role, layout: asset.layout, mimeType: asset.mimeType }) ? await inlineText(asset) : null;
    // The same rule the wizard's preview uses decides where each item lands (shared `packagePathOf`).
    const item = packageItemOf({ ref: source.ref, slot: source.slot, version, text, hasAnalysis: analysisByRef.has(source.ref) }, role);
    const target = item.files[0];
    if (target !== undefined) await copyAssetTo(asset, join(directory, target));
    items.push(item);
  }

  const facts: SessionPackageFacts = { runId: context.runId, brief: context.brief, format: context.recipe.format, items, siteAnalysis };
  const manifest = sessionManifestOf(facts, analysisFiles);
  await writeFile(join(directory, sessionPackagePaths.claudeMd), renderSessionRules(facts));
  await writeFile(join(directory, sessionPackagePaths.prompt), renderSessionPrompt(facts));
  await writeFile(join(directory, sessionPackagePaths.manifest), `${JSON.stringify(manifest, null, 2)}\n`);
  await writeFile(join(directory, sessionPackagePaths.brief), `${JSON.stringify(context.brief, null, 2)}\n`);
  const excluded = order.items.flatMap((entry) => (entry.status === 'excluded' ? [{ ref: entry.item.ref, reason: entry.reason }] : []));
  return { status: 'built', package: { directory, manifest, facts, voice, excluded } };
}
