'use client';

import { type AssetVersionView } from '@studio/shared/api';
import { Alert, FormField, Select, Spinner } from '@studio/ui';
import { useEffect, useState, type ReactElement } from 'react';
import { describeApiError } from '@/features/common/api-error-text';
import { bindingOptionOf } from '@/features/recipes/binding-option';
import { type BindingOption } from '@/features/recipes/recipe-form-model';
import { isVoiceVersion } from '@/features/voices/voice-asset';
import { browserStudioClient } from '@/lib/api';
import { useWebMessages } from '@/lib/i18n/client';

type VoiceList = { status: 'loading' } | { status: 'done'; voices: readonly BindingOption[] } | { status: 'failed'; message: string };

interface StageVoicePickerProps {
  /** The ref the run binds to the `voice` slot now. */
  currentRef: string;
  value: string;
  disabled: boolean;
  onChange: (voice: BindingOption) => void;
}

/**
 * The catalog voices the stopped narration can run again with: active, non-biometric voice
 * versions, the run's own voice first. The api checks the same rules when it takes the resume.
 */
export function StageVoicePicker({ currentRef, value, disabled, onChange }: StageVoicePickerProps): ReactElement {
  const t = useWebMessages();
  const texts = t.runs.waiting;
  const [list, setList] = useState<VoiceList>({ status: 'loading' });

  useEffect(() => {
    let current = true;
    browserStudioClient
      .searchAssets({ kinds: ['ai-model'], statuses: ['active'], sensitivity: 'exclude-biometric', limit: 100 })
      .then((page) => {
        const voices = page.items.filter((version: AssetVersionView) => isVoiceVersion(version)).map(bindingOptionOf);
        if (current) setList({ status: 'done', voices });
      })
      .catch((error: unknown) => {
        if (current) setList({ status: 'failed', message: describeApiError(error, t) });
      });
    return () => {
      current = false;
    };
  }, [t]);

  if (list.status === 'loading') return <Spinner label={texts.voicesLoading} />;
  if (list.status === 'failed') return <Alert variant="error">{list.message}</Alert>;
  if (list.voices.length === 0) return <Alert variant="info">{texts.voicesEmpty}</Alert>;

  const options = list.voices.map((voice) => ({
    value: voice.ref,
    label: voice.ref === currentRef ? texts.voiceCurrent(voice.label) : voice.label,
  }));
  return (
    <FormField id="run-fix-voice" label={texts.voiceLabel} help={texts.voiceHelp} disabled={disabled}>
      {({ invalid, ...control }) => (
        <Select
          {...control}
          invalid={invalid}
          options={options}
          value={value}
          onChange={(event) => {
            const chosen = list.voices.find((voice) => voice.ref === event.currentTarget.value);
            if (chosen !== undefined) onChange(chosen);
          }}
        />
      )}
    </FormField>
  );
}
