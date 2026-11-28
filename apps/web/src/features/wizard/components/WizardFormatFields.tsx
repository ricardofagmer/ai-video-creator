'use client';

import { LanguageSchema, type Language, type Recipe } from '@studio/shared/recipes';
import { FormField, Input, Select } from '@studio/ui';
import { type ReactElement } from 'react';
import layout from '@/features/common/layout.module.css';
import { languageLabels } from '@/features/recipes/recipe-labels';
import { useWebMessages } from '@/lib/i18n/client';
import { formatOfRecipe, formatPresetIds, resolveFormat, withPreset, type FormatPresetId, type FormatProblem, type WizardFormat, type WizardFormatField } from '../wizard-format';

interface WizardFormatFieldsProps {
  base: Recipe;
  /** The owner's answer; null shows the base preset's format. */
  format: WizardFormat | null;
  onChange: (format: WizardFormat) => void;
}

/** The first field of the format step; the flow puts the keyboard here when the answer is not valid. */
export const FORMAT_FIRST_FIELD_ID = 'criar-formato-largura';

const formatFieldIds: Readonly<Record<WizardFormatField, string>> = {
  width: FORMAT_FIRST_FIELD_ID,
  height: 'criar-formato-altura',
  fps: 'criar-formato-fps',
  durationMin: 'criar-formato-duracao-min',
  durationMax: 'criar-formato-duracao-max',
  integratedLufs: 'criar-formato-lufs',
  truePeakDbtp: 'criar-formato-pico',
};

const sizeFields: ReadonlySet<WizardFormatField> = new Set(['width', 'height', 'fps']);

/** The field each problem is shown under, so the message sits beside what to fix. */
const problemField: Readonly<Record<FormatProblem, WizardFormatField>> = {
  size: 'width',
  aspect: 'width',
  fps: 'fps',
  duration: 'durationMin',
  loudness: 'integratedLufs',
  peak: 'truePeakDbtp',
};

const fieldOrder: readonly WizardFormatField[] = ['width', 'height', 'fps', 'durationMin', 'durationMax', 'integratedLufs', 'truePeakDbtp'];

const languageOptions = LanguageSchema.options.map((language) => ({ value: language, label: languageLabels[language] }));

function isPresetId(value: string): value is FormatPresetId {
  return formatPresetIds.some((id) => id === value);
}

function isLanguage(value: string): value is Language {
  return LanguageSchema.safeParse(value).success;
}

/**
 * The video format: a suggested size for YouTube, Instagram, Facebook, TikTok or the traditional
 * 16:9, or "Custom" with width, height and fps typed, plus the duration range, loudness, peak and
 * language. Only 16:9, 9:16 and 1:1 canvases are accepted.
 */
export function WizardFormatFields({ base, format, onChange }: WizardFormatFieldsProps): ReactElement {
  const t = useWebMessages();
  const texts = t.wizard.style.format;
  const shown = format ?? formatOfRecipe(base);
  const result = resolveFormat(shown);
  const problem = result.kind === 'invalid' ? result.problem : null;

  const labels: Readonly<Record<WizardFormatField, string>> = {
    width: texts.width,
    height: texts.height,
    fps: texts.fps,
    durationMin: texts.durationMin,
    durationMax: texts.durationMax,
    integratedLufs: texts.integratedLufs,
    truePeakDbtp: texts.truePeakDbtp,
  };
  const problemTexts: Readonly<Record<FormatProblem, string>> = {
    size: texts.sizeInvalid,
    aspect: texts.aspectInvalid,
    fps: texts.fpsInvalid,
    duration: texts.durationInvalid,
    loudness: texts.loudnessInvalid,
    peak: texts.peakInvalid,
  };

  function choosePreset(value: string): void {
    if (!isPresetId(value)) return;
    onChange(value === 'custom' ? { ...shown, preset: 'custom' } : withPreset(shown, value));
  }

  function changeField(field: WizardFormatField, value: string): void {
    // A typed size is the owner's own: the field moves to "Custom" so the preset no longer claims it.
    onChange(sizeFields.has(field) ? { ...shown, preset: 'custom', [field]: value } : { ...shown, [field]: value });
  }

  return (
    <section aria-label={texts.legend} className={layout.stack}>
      <FormField
        id="criar-formato"
        label={texts.legend}
        help={result.kind === 'valid' ? texts.summary(result.format.aspect, result.format.canvas.width, result.format.canvas.height, result.format.fps) : texts.presetHelp}
      >
        {(control) => (
          <Select
            {...control}
            options={formatPresetIds.map((id) => ({ value: id, label: texts.presets[id] }))}
            value={shown.preset}
            onChange={(event) => choosePreset(event.currentTarget.value)}
          />
        )}
      </FormField>
      <div className={layout.fieldGrid}>
        {fieldOrder.map((field) => (
          <FormField key={field} id={formatFieldIds[field]} label={labels[field]} error={problem !== null && problemField[problem] === field ? problemTexts[problem] : undefined}>
            {({ invalid, ...control }) => (
              <Input
                {...control}
                inputMode={sizeFields.has(field) ? 'numeric' : field === 'integratedLufs' || field === 'truePeakDbtp' ? 'text' : 'decimal'}
                invalid={invalid}
                value={shown[field]}
                onChange={(event) => changeField(field, event.currentTarget.value)}
              />
            )}
          </FormField>
        ))}
        <FormField id="criar-formato-idioma" label={texts.language}>
          {(control) => (
            <Select
              {...control}
              options={languageOptions}
              value={shown.language}
              onChange={(event) => {
                const value = event.currentTarget.value;
                if (isLanguage(value)) onChange({ ...shown, language: value });
              }}
            />
          )}
        </FormField>
      </div>
    </section>
  );
}
