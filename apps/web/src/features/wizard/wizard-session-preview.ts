import { type AssetVersionView } from '@studio/shared/api';
import { AssetRefSchema, parseAssetRef } from '@studio/shared/catalog';
import { type PackageItemSource } from '@studio/shared/orders';
import { browserStudioClient } from '@/lib/api';

/** One item of the run the wizard is about to start: a recipe pin (with its slot) or a run reference. */
export interface PreviewRef {
  ref: string;
  slot: string | null;
}

export interface PreviewSources {
  sources: PackageItemSource[];
  /** Refs whose version could not be read; the preview names them and leaves them out. */
  failed: string[];
}

/** A prompt's own text when it is a stored file; other kinds show no text in the preview. */
async function textOf(view: AssetVersionView): Promise<string | null> {
  if (view.kind !== 'prompt' || view.layout !== 'file') return null;
  return (await browserStudioClient.readEntryFile(view.id, view.version)).text;
}

/** True when a done style analysis of this video reference exists. */
async function hasAnalysis(view: AssetVersionView): Promise<boolean> {
  if (view.kind !== 'reference' || view.details.subKind !== 'video') return false;
  return (await browserStudioClient.getReferenceAnalysis(view.id, view.version)).analysis !== null;
}

/**
 * Reads what the preview needs of every item, in the browser, with the routes the catalog screens
 * already use (ADR 0013). A failed read leaves that item out and names it; the rest still preview.
 */
export async function loadPreviewSources(refs: readonly PreviewRef[]): Promise<PreviewSources> {
  const failed: string[] = [];
  const loaded = await Promise.all(
    refs.map(async ({ ref, slot }): Promise<PackageItemSource | null> => {
      if (!AssetRefSchema.safeParse(ref).success) {
        failed.push(ref);
        return null;
      }
      try {
        const { assetId, version } = parseAssetRef(ref);
        const view = await browserStudioClient.getAssetVersion(assetId, version);
        const [text, analysis] = await Promise.all([textOf(view).catch(() => null), hasAnalysis(view).catch(() => false)]);
        return { ref, slot, version: view, text, hasAnalysis: analysis };
      } catch {
        failed.push(ref);
        return null;
      }
    }),
  );
  return { sources: loaded.filter((source): source is PackageItemSource => source !== null), failed };
}
