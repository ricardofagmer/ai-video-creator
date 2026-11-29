import { type AssetVersion } from '../catalog/asset-version';

/**
 * The facts of one catalog version the session needs to use it well, one short line each (ADR
 * 0013). Ids, paths and secrets never appear: a model id reference names where the id lives, and a
 * biometric version's storage is never read here.
 */

type Line = readonly [label: string, value: string];

/**
 * The fields the facts read, per kind: any C1 version or api view of one fits, so the watcher and
 * the wizard's preview print the same lines.
 */
type FactField = 'kind' | 'details' | 'summary' | 'license' | 'notes';
type FactsOf<Version> = Version extends AssetVersion ? Pick<Version, FactField> : never;
export type AssetFactSource = FactsOf<AssetVersion>;

function seconds(ms: number): string {
  return `${Math.round(ms / 100) / 10} s`;
}

function kindLines(version: AssetFactSource): Line[] {
  switch (version.kind) {
    case 'template': {
      const { engine, compositionId, canvas, aspect, fps, duration, cameraMoves, transitions } = version.details;
      return [
        ['Engine', `${engine} (composition ${compositionId})`],
        ['Format', `${canvas.width}x${canvas.height}, ${aspect}, ${fps} fps`],
        ['Duration', `${duration.minSec} s to ${duration.maxSec} s`],
        ['Camera moves', cameraMoves.join(', ')],
        ['Transitions', transitions.join(', ')],
      ];
    }
    case 'ai-model':
      return [
        ['Model', `${version.details.modelType}, ${version.details.provider}`],
        ['Speech model', version.details.voiceModelId ?? ''],
      ];
    case 'reference':
      return [
        ['Reference kind', version.details.subKind],
        ['Owner notes', version.details.referenceNotes],
      ];
    case 'prompt':
      return [['Variables', version.details.variables.map((variable) => `${variable.name} (${variable.type})`).join(', ')]];
    case 'skill':
      return [['What it does', version.details.description]];
    case 'image':
      return [
        ['Size', `${version.details.width}x${version.details.height}`],
        ['Image use', version.details.purpose],
      ];
    case 'music':
      return [
        ['Duration', seconds(version.details.durationMs)],
        ['Tempo', version.details.bpm === null ? '' : `${version.details.bpm} bpm`],
        ['Loudness', version.details.integratedLufs === null ? '' : `${version.details.integratedLufs} LUFS`],
      ];
    case 'sfx':
      return [['Duration', seconds(version.details.durationMs)]];
    case 'brand-kit': {
      const { colors, fonts, captionStyle, toneOfVoice } = version.details;
      return [
        ['Colors', colors.map((color) => `${color.name} ${color.hex}`).join(', ')],
        ['Fonts', fonts.map((font) => `${font.family} (${font.role})`).join(', ')],
        ['Captions', `${captionStyle.fontFamily} ${captionStyle.fontSizePx}px ${captionStyle.color}, at most ${captionStyle.maxLines} lines`],
        ['Tone of voice', toneOfVoice],
      ];
    }
  }
}

/** `Label: value` lines with a value, kind facts first, then the summary, the license and the notes. */
export function assetFactLines(version: AssetFactSource): string[] {
  const lines: Line[] = [
    ...kindLines(version),
    ['Summary', version.summary],
    ['License', version.license === null ? '' : `${version.license.name}; allowed: ${version.license.allowedUses.join(', ')}`],
    ['Notes', version.notes],
  ];
  return lines.filter(([, value]) => value.trim() !== '').map(([label, value]) => `${label}: ${value.trim().replace(/\s*\n\s*/g, ' ')}`);
}
