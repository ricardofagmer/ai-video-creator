import { constants } from 'node:fs';
import { copyFile, cp, lstat, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { type ReferenceAnalysisEntry, type SiteAnalysis } from '@studio/shared/agents';
import { FolderManifestSchema, RelativePathSchema, contentStorePath, type AssetVersion } from '@studio/shared/catalog';
import {
  assetFactLines,
  includedItems,
  orderRoleOf,
  renderSessionPrompt,
  renderSessionRules,
  resolveOrder,
  sessionManifestOf,
  sessionPackagePaths,
  useInstruction,
  type OrderConflict,
  type OrderExclusion,
  type OrderRole,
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

const roleFolders: Readonly<Record<OrderRole, string>> = {
  template: 'templates',
  voice: 'voice',
  'brand-kit': 'brand',
  music: 'music',
  sound: 'sounds',
  skill: 'skills',
  prompt: 'prompts',
  visual: 'images',
  'style-reference': 'references',
  site: 'site',
  'reference-text': 'texts',
  model: 'models',
};

const extensions: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/ogg': 'ogg',
  'application/json': 'json',
  'text/plain': 'txt',
  'text/markdown': 'md',
  'application/pdf': 'pdf',
};

/** `<data home>/handoffs/<runId>/<NN>-session-a<attempt>`: beside `runs/`, outside the run folder. */
export function packageDirectoryOf(context: Pick<StageExecutionContext, 'runDir' | 'runId' | 'stage' | 'attempt'>): string {
  const dataHome = resolve(context.runDir, '..', '..');
  const stage = String(context.stage.stageNumber).padStart(2, '0');
  return join(dataHome, 'handoffs', context.runId, `${stage}-session-a${context.attempt}`);
}

function fileNameOf(version: AssetVersion, mimeType: string): string {
  const extension = extensions[mimeType.split(';')[0]?.trim() ?? ''] ?? 'bin';
  return `${version.id}-v${version.version}.${extension}`;
}

function isTextMime(mimeType: string): boolean {
  return mimeType.startsWith('text/') || mimeType === 'application/json';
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

async function copyAsset(asset: ResolvedAsset, version: AssetVersion, directory: string, folder: string): Promise<string[]> {
  if (asset.layout === 'folder') {
    const relative = `${folder}/${version.id}-v${version.version}`;
    if (asset.storage === 'store') await copyStoredFolder(asset, join(directory, relative));
    else await copyReferencedFolder(asset, join(directory, relative));
    return [relative];
  }
  const relative = `${folder}/${fileNameOf(version, asset.mimeType)}`;
  await placeFile(asset.absolutePath, join(directory, relative), asset.sizeBytes);
  return [relative];
}

async function inlineText(asset: ResolvedAsset): Promise<string | null> {
  if (asset.layout !== 'file' || !isTextMime(asset.mimeType)) return null;
  const text = await readFile(asset.absolutePath, 'utf8');
  return text.length > INLINE_TEXT_MAX_CHARS ? `${text.slice(0, INLINE_TEXT_MAX_CHARS)}\n\n[cut at ${INLINE_TEXT_MAX_CHARS} characters]` : text;
}

function referenceAnalysisPath(ref: string): string {
  return `${sessionPackagePaths.analyses}/${ref.replace('@', '-v')}.json`;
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
    role: orderRoleOf(source.version, source.slot),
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
    const path = referenceAnalysisPath(entry.ref);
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
    let files: string[] = [];
    let text: string | null = null;
    if (role === 'voice') {
      voice ??= { ref: source.ref, slot: source.slot };
    } else if (role === 'skill') {
      const relative = `${sessionPackagePaths.skills}/${version.id}`;
      if (asset.storage === 'store') await copyStoredFolder(asset, join(directory, relative));
      else await copyReferencedFolder(asset, join(directory, relative));
      files = [relative];
    } else if (role === 'prompt' || role === 'reference-text' || role === 'site') {
      text = await inlineText(asset);
      if (text === null) files = await copyAsset(asset, version, directory, `${sessionPackagePaths.assets}/${roleFolders[role]}`);
    } else {
      files = await copyAsset(asset, version, directory, `${sessionPackagePaths.assets}/${roleFolders[role]}`);
    }
    const analysis = analysisByRef.get(source.ref) ?? null;
    // A voice's facts would name the provider's model only; a biometric version shows nothing.
    const details = asset.sensitivity === 'biometric' ? [] : assetFactLines(version);
    items.push({ ref: source.ref, kind: version.kind, role, name: version.name, files, instruction: useInstruction(role, files, analysis), details, text, analysis });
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
