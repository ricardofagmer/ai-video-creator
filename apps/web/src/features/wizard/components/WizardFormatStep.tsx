'use client';

import { type Recipe } from '@studio/shared/recipes';
import { Alert, Card } from '@studio/ui';
import { type ReactElement } from 'react';
import layout from '@/features/common/layout.module.css';
import { useWebMessages } from '@/lib/i18n/client';
import { type WizardFormat } from '../wizard-format';
import { WizardFormatFields } from './WizardFormatFields';

interface WizardFormatStepProps {
  base: Recipe;
  /** The owner's answer; null shows the base preset's format. */
  format: WizardFormat | null;
  /** True when an answer differs from the base recipe's: "Iniciar" will save a new draft version. */
  changed: boolean;
  onChange: (format: WizardFormat) => void;
}

/**
 * Step "Formato": size and fps (from a suggested format or typed), duration range, loudness,
 * peak and language, starting from the base preset's own values.
 */
export function WizardFormatStep({ base, format, changed, onChange }: WizardFormatStepProps): ReactElement {
  const texts = useWebMessages().wizard;
  return (
    <Card title={texts.formatStep.card} description={texts.formatStep.description}>
      <div className={layout.stack}>
        <WizardFormatFields base={base} format={format} onChange={onChange} />
        {changed && <Alert variant="info">{texts.style.willSaveVersion(base.name)}</Alert>}
      </div>
    </Card>
  );
}
