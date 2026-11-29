'use client';

import { previewSession, type SessionPreview } from '@studio/shared/orders';
import { type Brief, type Recipe } from '@studio/shared/recipes';
import { Card, Textarea } from '@studio/ui';
import { useEffect, useState, type ReactElement } from 'react';
import layout from '@/features/common/layout.module.css';
import { useWebMessages } from '@/lib/i18n/client';
import { loadPreviewSources, type PreviewRef, type PreviewSources } from '../wizard-session-preview';

interface WizardSessionPreviewProps {
  recipe: Recipe;
  brief: Brief;
  refs: readonly PreviewRef[];
}

type LoadState = { status: 'loading' } | { status: 'ready'; loaded: PreviewSources };

/**
 * ADR 0013: the `PROMPT.md` the Claude Code session will receive, built in the browser with the
 * watcher's own rules, so the owner sees before "Iniciar" that every item is in it and required.
 * Files are copied only when the run starts; texts of site and text references are read then too.
 */
export function WizardSessionPreview({ recipe, brief, refs }: WizardSessionPreviewProps): ReactElement {
  const t = useWebMessages();
  const texts = t.wizard.sessionPreview;
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const key = refs.map((entry) => `${entry.slot ?? ''}=${entry.ref}`).join('|');

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    void loadPreviewSources(refs).then((loaded) => {
      if (!cancelled) setState({ status: 'ready', loaded });
    });
    return () => {
      cancelled = true;
    };
    // Reloaded only when the set of items changes; a catalog version's content never changes.
  }, [key]);

  if (state.status === 'loading') {
    return (
      <Card title={texts.card}>
        <p className="caption" role="status">
          {texts.loading}
        </p>
      </Card>
    );
  }
  const preview: SessionPreview = previewSession({ runId: texts.runIdPlaceholder, brief, format: recipe.format, sources: state.loaded.sources, siteAnalysis: brief.sourceUrl !== undefined });
  return (
    <Card title={texts.card}>
      <div className={layout.stack}>
        {preview.status === 'conflicts' ? (
          <p role="alert">{texts.conflicts(preview.conflicts.map((conflict) => conflict.refs.join(', ')).join('; '))}</p>
        ) : (
          <>
            <p>{texts.summary(preview.facts.items.length)}</p>
            {preview.excluded.length > 0 && <p className="caption">{texts.excluded(preview.excluded.map((entry) => entry.ref).join(', '))}</p>}
            {state.loaded.failed.length > 0 && (
              <p className="caption" role="alert">
                {texts.failed(state.loaded.failed.join(', '))}
              </p>
            )}
            <details>
              <summary>{texts.showPrompt}</summary>
              <Textarea id="criar-prompt-sessao" aria-label={texts.showPrompt} readOnly rows={16} value={preview.prompt} />
            </details>
            <details>
              <summary>{texts.showRules}</summary>
              <Textarea id="criar-regras-sessao" aria-label={texts.showRules} readOnly rows={12} value={preview.rules} />
            </details>
          </>
        )}
      </div>
    </Card>
  );
}
