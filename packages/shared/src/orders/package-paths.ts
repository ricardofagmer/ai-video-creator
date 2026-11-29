import { type AssetKind } from '../catalog/asset-kind';
import { type AssetLayout } from '../catalog/asset-version';
import { sessionPackagePaths } from './session-files';
import { type OrderRole } from './video-order';

/**
 * Where an order item lands inside the session package (ADR 0013 decision 3). One rule for the
 * watcher, which copies the files there, and the wizard, which previews `PROMPT.md` with the same
 * paths before anything is copied.
 */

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

/** What decides an item's place: its version's id, number, layout and content type, and its role. */
export interface PackagePlacement {
  id: string;
  version: number;
  kind: AssetKind;
  layout: AssetLayout;
  mimeType: string;
  role: OrderRole;
}

/** Text files whose content `PROMPT.md` shows inline (prompts, text references, a site's link). */
export function isInlineTextMime(mimeType: string): boolean {
  return mimeType.startsWith('text/') || mimeType === 'application/json';
}

/** True when the item's text goes inline in `PROMPT.md` instead of as a file. */
export function isInlineItem(placement: Pick<PackagePlacement, 'role' | 'layout' | 'mimeType'>): boolean {
  const textRole = placement.role === 'prompt' || placement.role === 'reference-text' || placement.role === 'site';
  return textRole && placement.layout === 'file' && isInlineTextMime(placement.mimeType);
}

/**
 * The item's path in the package, or null when it has none: a voice (the watcher speaks it) and an
 * inline text. A skill goes to `.claude/skills/<id>` so the session loads it as a skill.
 */
export function packagePathOf(placement: PackagePlacement): string | null {
  if (placement.role === 'voice' || isInlineItem(placement)) return null;
  if (placement.role === 'skill') return `${sessionPackagePaths.skills}/${placement.id}`;
  const folder = `${sessionPackagePaths.assets}/${roleFolders[placement.role]}`;
  const stem = `${placement.id}-v${placement.version}`;
  if (placement.layout === 'folder') return `${folder}/${stem}`;
  const extension = extensions[placement.mimeType.split(';')[0]?.trim() ?? ''] ?? 'bin';
  return `${folder}/${stem}.${extension}`;
}

/** Package path of a reference's analysis. */
export function referenceAnalysisPathOf(ref: string): string {
  return `${sessionPackagePaths.analyses}/${ref.replace('@', '-v')}.json`;
}
