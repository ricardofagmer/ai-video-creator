import { AspectRatioSchema, CanvasSchema, DurationRangeSchema, FpsSchema, type AspectRatio, type Canvas, type DurationRange } from '@studio/shared/catalog';
import { type Language, type Recipe, type RecipeFormat } from '@studio/shared/recipes';

/** The suggested video formats; each keeps to the three aspects a recipe accepts (16:9, 9:16, 1:1). */
export const formatPresetIds = [
  'youtube',
  'youtube-shorts',
  'instagram-reels',
  'instagram-square',
  'facebook-reels',
  'facebook-square',
  'tiktok',
  'traditional',
  'custom',
] as const;
export type FormatPresetId = (typeof formatPresetIds)[number];

interface PresetSize {
  width: number;
  height: number;
  fps: number;
}

const presetSizes: Readonly<Record<Exclude<FormatPresetId, 'custom'>, PresetSize>> = {
  youtube: { width: 1920, height: 1080, fps: 30 },
  'youtube-shorts': { width: 1080, height: 1920, fps: 30 },
  'instagram-reels': { width: 1080, height: 1920, fps: 30 },
  'instagram-square': { width: 1080, height: 1080, fps: 30 },
  'facebook-reels': { width: 1080, height: 1920, fps: 30 },
  'facebook-square': { width: 1080, height: 1080, fps: 30 },
  tiktok: { width: 1080, height: 1920, fps: 30 },
  traditional: { width: 1920, height: 1080, fps: 30 },
};

/** The owner's format answer as typed: the number fields stay text so a half-typed number is kept. */
export interface WizardFormat {
  preset: FormatPresetId;
  width: string;
  height: string;
  fps: string;
  durationMin: string;
  durationMax: string;
  integratedLufs: string;
  truePeakDbtp: string;
  language: Language;
}

export type WizardFormatField = Exclude<keyof WizardFormat, 'preset' | 'language'>;

/** The format a recipe takes, once every typed value fits the recipe's own rules. */
export interface ResolvedFormat {
  canvas: Canvas;
  aspect: AspectRatio;
  fps: number;
  duration: DurationRange;
  integratedLufs: number;
  truePeakDbtp: number;
  language: Language;
}

export type FormatProblem = 'size' | 'fps' | 'aspect' | 'duration' | 'loudness' | 'peak';

export type FormatResult = { kind: 'valid'; format: ResolvedFormat } | { kind: 'invalid'; problem: FormatProblem };

/** The recipe's own rule: the canvas ratio may differ from the aspect by at most 0.01. */
const ASPECT_TOLERANCE = 0.01;

/** RecipeFormatSchema `loudness` bounds. */
const LUFS_MIN = -40;
const LUFS_MAX = -5;
const PEAK_MIN = -12;
const PEAK_MAX = 0;

/** A suggested size applied to the answer: only width, height and fps change. */
export function withPreset(format: WizardFormat, preset: Exclude<FormatPresetId, 'custom'>): WizardFormat {
  const size = presetSizes[preset];
  return { ...format, preset, width: String(size.width), height: String(size.height), fps: String(size.fps) };
}

export function presetFormat(preset: Exclude<FormatPresetId, 'custom'>): Pick<WizardFormat, 'preset' | 'width' | 'height' | 'fps'> {
  const size = presetSizes[preset];
  return { preset, width: String(size.width), height: String(size.height), fps: String(size.fps) };
}

/** The base recipe's format as an answer: a preset when its size matches one, else "Custom". */
export function formatOfRecipe(recipe: Pick<Recipe, 'format'>): WizardFormat {
  const { canvas, fps, duration, loudness, language } = recipe.format;
  return {
    preset: presetOfSize(canvas.width, canvas.height, fps),
    width: String(canvas.width),
    height: String(canvas.height),
    fps: String(fps),
    durationMin: String(duration.minSec),
    durationMax: String(duration.maxSec),
    integratedLufs: String(loudness.integratedLufs),
    truePeakDbtp: String(loudness.truePeakDbtp),
    language,
  };
}

/** The first suggested format with this exact size and fps, else "Custom". */
export function presetOfSize(width: number, height: number, fps: number): FormatPresetId {
  return formatPresetIds.find((id) => presetHasSize(id, width, height, fps)) ?? 'custom';
}

/** Several suggestions share a size (TikTok and Shorts are both 1080x1920), so a picked one is checked by id. */
export function presetHasSize(preset: FormatPresetId, width: number, height: number, fps: number): boolean {
  if (preset === 'custom') return false;
  const size = presetSizes[preset];
  return size.width === width && size.height === height && size.fps === fps;
}

export function aspectOfCanvas(canvas: Canvas): AspectRatio | null {
  const ratio = canvas.width / canvas.height;
  return (
    AspectRatioSchema.options.find((aspect) => {
      const [width = 0, height = 1] = aspect.split(':').map((part) => Number.parseInt(part, 10));
      return Math.abs(ratio - width / height) <= ASPECT_TOLERANCE;
    }) ?? null
  );
}

function wholeNumber(text: string): number | null {
  const trimmed = text.trim();
  return /^\d{1,5}$/.test(trimmed) ? Number.parseInt(trimmed, 10) : null;
}

/** A signed decimal such as "-16" or "45.5"; a comma is read as the decimal point. */
function decimalNumber(text: string): number | null {
  const trimmed = text.trim().replace(',', '.');
  return /^-?\d{1,4}(\.\d{1,3})?$/.test(trimmed) ? Number.parseFloat(trimmed) : null;
}

function within(value: number | null, min: number, max: number): value is number {
  return value !== null && value >= min && value <= max;
}

/** The typed answer checked against the recipe's canvas, fps, aspect, duration and loudness rules. */
export function resolveFormat(format: WizardFormat): FormatResult {
  const canvas = CanvasSchema.safeParse({ width: wholeNumber(format.width), height: wholeNumber(format.height) });
  if (!canvas.success) return { kind: 'invalid', problem: 'size' };
  const fps = FpsSchema.safeParse(wholeNumber(format.fps));
  if (!fps.success) return { kind: 'invalid', problem: 'fps' };
  const aspect = aspectOfCanvas(canvas.data);
  if (aspect === null) return { kind: 'invalid', problem: 'aspect' };
  const duration = DurationRangeSchema.safeParse({ minSec: decimalNumber(format.durationMin), maxSec: decimalNumber(format.durationMax) });
  if (!duration.success) return { kind: 'invalid', problem: 'duration' };
  const integratedLufs = decimalNumber(format.integratedLufs);
  if (!within(integratedLufs, LUFS_MIN, LUFS_MAX)) return { kind: 'invalid', problem: 'loudness' };
  const truePeakDbtp = decimalNumber(format.truePeakDbtp);
  if (!within(truePeakDbtp, PEAK_MIN, PEAK_MAX)) return { kind: 'invalid', problem: 'peak' };
  return { kind: 'valid', format: { canvas: canvas.data, aspect, fps: fps.data, duration: duration.data, integratedLufs, truePeakDbtp, language: format.language } };
}

/** Same canvas, aspect and fps. */
function sameFormat(left: Pick<Recipe['format'], 'canvas' | 'aspect' | 'fps'>, right: Pick<Recipe['format'], 'canvas' | 'aspect' | 'fps'>): boolean {
  return left.aspect === right.aspect && left.fps === right.fps && left.canvas.width === right.canvas.width && left.canvas.height === right.canvas.height;
}

/** The recipe's format with the owner's answer applied; the fields the step does not show stay as the base has them. */
export function applyFormat(base: RecipeFormat, answer: ResolvedFormat): RecipeFormat {
  return {
    ...base,
    canvas: answer.canvas,
    aspect: answer.aspect,
    fps: answer.fps,
    duration: answer.duration,
    language: answer.language,
    loudness: { ...base.loudness, integratedLufs: answer.integratedLufs, truePeakDbtp: answer.truePeakDbtp },
  };
}

/** Every field the format step shows is equal. */
export function sameRecipeFormat(left: RecipeFormat, right: RecipeFormat): boolean {
  return (
    sameFormat(left, right) &&
    left.duration.minSec === right.duration.minSec &&
    left.duration.maxSec === right.duration.maxSec &&
    left.language === right.language &&
    left.loudness.integratedLufs === right.loudness.integratedLufs &&
    left.loudness.truePeakDbtp === right.loudness.truePeakDbtp
  );
}
