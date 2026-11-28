'use client';

import { Button } from '@studio/ui';
import { type ReactElement } from 'react';
import { useWebMessages } from '@/lib/i18n/client';
import { clearDraft, sessionDraftStorage } from '../wizard-storage';

/**
 * "New video" in the Create video header, on every step and on the production and result views.
 * It forgets the stored answers and loads `/criar` again, so the wizard mounts fresh at step 0:
 * a client-side push to the same URL would keep the wizard's in-memory draft.
 */
export function WizardNewVideoButton(): ReactElement {
  const texts = useWebMessages().wizard;

  function startNewVideo(): void {
    clearDraft(sessionDraftStorage());
    window.location.assign('/criar');
  }

  return (
    <Button variant="primary" onClick={startNewVideo}>
      {texts.newVideo}
    </Button>
  );
}
