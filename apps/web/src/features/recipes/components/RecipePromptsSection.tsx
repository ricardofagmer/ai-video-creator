'use client';

import { Button, Card, FormField, Icon, Select } from '@studio/ui';
import { PROMPTS_PER_PRESET_MAX } from '@studio/shared/recipes';
import { type ReactElement } from 'react';
import { useWebMessages } from '@/lib/i18n/client';
import { type BindingOption } from '../recipe-form-model';
import styles from './RecipePromptsSection.module.css';

const ADD_PROMPT_FIELD_ID = 'vinculo-prompts-nova';

export interface RecipePromptsSectionProps {
  options: readonly BindingOption[];
  prompts: readonly string[];
  onChange: (prompts: readonly string[]) => void;
}

/**
 * The preset's prompts (one `prompt` slot, repeatable): every agent reads each chosen prompt as its
 * own delimited block. Only names and refs are shown; the prompt text is never fetched here.
 */
export function RecipePromptsSection({ options, prompts, onChange }: RecipePromptsSectionProps): ReactElement {
  const t = useWebMessages();
  const texts = t.recipes.prompts;
  const promptOptions = options.filter((option) => option.kind === 'prompt');
  const choices = promptOptions.filter((option) => !prompts.includes(option.ref)).map((option) => ({ value: option.ref, label: option.label }));
  const full = prompts.length >= PROMPTS_PER_PRESET_MAX;
  const labelOf = (ref: string): string => promptOptions.find((option) => option.ref === ref)?.label ?? ref;

  return (
    <Card title={texts.title} description={texts.description(PROMPTS_PER_PRESET_MAX)}>
      <div className={styles.stack}>
        {prompts.length === 0 ? (
          <p className="body-sm">{texts.empty}</p>
        ) : (
          <ul className={styles.list}>
            {prompts.map((ref) => (
              <li key={ref} className={styles.item}>
                <span className={styles.name}>{labelOf(ref)}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => onChange(prompts.filter((candidate) => candidate !== ref))}
                  aria-label={texts.removeHidden(labelOf(ref))}
                >
                  <Icon name="trash" size="sm" />
                  <span>{texts.remove}</span>
                </Button>
              </li>
            ))}
          </ul>
        )}
        <FormField id={ADD_PROMPT_FIELD_ID} label={texts.add} help={full ? texts.full(PROMPTS_PER_PRESET_MAX) : undefined}>
          {({ invalid, ...control }) => (
            <Select
              {...control}
              invalid={invalid}
              disabled={full || choices.length === 0}
              options={choices}
              placeholder={choices.length === 0 ? texts.noneAvailable : texts.choose}
              value=""
              onChange={(event) => {
                const ref = event.currentTarget.value;
                if (ref !== '' && !full) onChange([...prompts, ref]);
              }}
            />
          )}
        </FormField>
      </div>
    </Card>
  );
}
