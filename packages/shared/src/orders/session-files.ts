import { z } from 'zod';
import { AssetKindSchema, AssetRefSchema } from '../catalog/asset-kind';
import { OrderRoleSchema } from './video-order';

/**
 * Files of one Claude Code session package (ADR 0013 decision 3, CONTEXT.md "Package"). The
 * watcher writes `manifest.json`; the session writes `output/script.json` and
 * `output/report.json`. Every object is strict, as in the run format.
 */

/** Paths inside the package, relative to its root. */
export const sessionPackagePaths = {
  claudeMd: 'CLAUDE.md',
  prompt: 'PROMPT.md',
  manifest: 'manifest.json',
  brief: 'brief.json',
  assets: 'assets',
  analyses: 'analyses',
  skills: '.claude/skills',
  voice: 'voice',
  output: 'output',
  script: 'output/script.json',
  report: 'output/report.json',
  video: 'output/final.mp4',
} as const;

/** A path inside the package: relative, forward slashes, no `..`, no leading slash. */
export const PackagePathSchema = z
  .string()
  .min(1)
  .max(300)
  .regex(/^(?!\/)(?!.*(^|\/)\.\.(\/|$))[^\0\\]+$/, 'expected a relative path inside the package');

export const SessionManifestItemSchema = z
  .object({
    ref: AssetRefSchema,
    kind: AssetKindSchema,
    role: OrderRoleSchema,
    name: z.string().min(1).max(200),
    /** Copied files of the item inside the package; empty for a voice, which the watcher speaks. */
    files: z.array(PackagePathSchema).max(500),
    /** The use instruction PROMPT.md gives for this item. */
    instruction: z.string().min(1).max(1000),
  })
  .strict();
export type SessionManifestItem = z.infer<typeof SessionManifestItemSchema>;

export const SessionManifestSchema = z
  .object({
    format: z.literal(1),
    runId: z.string().min(1).max(64),
    /** Every item is required (D7); the use check compares `report.json` with this list. */
    items: z.array(SessionManifestItemSchema).max(100),
    analyses: z.array(PackagePathSchema).max(60),
  })
  .strict();
export type SessionManifest = z.infer<typeof SessionManifestSchema>;

/** Scene ids the session chooses; kept short and plain so they can name audio files. */
const SceneIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/, 'expected a short kebab-case scene id');

/** Turn 1: the script the watcher narrates before the session builds the video. */
export const SessionScriptSchema = z
  .object({
    format: z.literal(1),
    scenes: z
      .array(
        z
          .object({
            sceneId: SceneIdSchema,
            /** What the voice says in this scene; empty for a silent scene. */
            narration: z.string().max(2000),
            /** What is on screen, naming the files used. */
            visual: z.string().min(1).max(2000),
            /** Items of the manifest this scene uses. */
            refs: z.array(AssetRefSchema).max(50),
          })
          .strict(),
      )
      .min(1)
      .max(40),
  })
  .strict()
  .refine((script) => new Set(script.scenes.map((scene) => scene.sceneId)).size === script.scenes.length, {
    message: 'scene ids must be unique',
  });
export type SessionScript = z.infer<typeof SessionScriptSchema>;

/** Turn 2: the session's account of the finished video. */
export const SessionReportSchema = z
  .object({
    format: z.literal(1),
    /** `studio render`, `ffmpeg`, `remotion` or another engine, by name (D5). */
    renderEngine: z.string().min(1).max(60),
    used: z
      .array(
        z
          .object({
            ref: AssetRefSchema,
            /** Where and how the item is in the video: scene, time, what it changed. */
            how: z.string().trim().min(3).max(1000),
          })
          .strict(),
      )
      .max(100),
    /**
     * Items the session could not use, each with why (ADR 0013 phase 6). Never a way out: an item
     * here still stops the delivery, and the owner reads the reason before deciding.
     */
    unused: z
      .array(z.object({ ref: AssetRefSchema, why: z.string().trim().min(3).max(600) }).strict())
      .max(100)
      .default([]),
    notes: z.string().max(4000),
  })
  .strict();
export type SessionReport = z.infer<typeof SessionReportSchema>;

/**
 * The use check (CONTEXT.md "Use check"): manifest items the report does not account for. An item
 * counts as used only with its own entry; a scene list or a summary never stands in for it.
 */
export function unusedItems(manifest: Pick<SessionManifest, 'items'>, report: Pick<SessionReport, 'used'>): SessionManifestItem[] {
  const used = new Set(report.used.map((entry) => entry.ref));
  return manifest.items.filter((item) => !used.has(item.ref));
}

/** Why the session says it could not use an item, or null when it gave no reason. */
export function unusedReasonOf(report: Pick<SessionReport, 'unused'> | null, ref: string): string | null {
  return report?.unused.find((entry) => entry.ref === ref)?.why ?? null;
}

/** Narration lines of a script, scene by scene, with silent scenes left out. */
export function narrationLines(script: SessionScript): { sceneId: string; text: string }[] {
  return script.scenes.map((scene) => ({ sceneId: scene.sceneId, text: scene.narration.trim() })).filter((line) => line.text !== '');
}
