'use client';

import { type AssetVersionView } from '@studio/shared/api';
import { briefingBounds, type BriefingView } from '@studio/shared/briefings';
import { Alert, Button, Card, FormField, Input, Select, Spinner, Textarea, useI18n } from '@studio/ui';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { listedAssetStatuses } from '@/features/catalog/discontinue-asset';
import { describeApiError } from '@/features/common/api-error-text';
import { sourceUrlFrom } from '@/features/common/https-url';
import layout from '@/features/common/layout.module.css';
import { browserBriefingsApi } from '@/features/briefings/briefings-api';
import { browserStudioClient } from '@/lib/api';
import { useWebMessages } from '@/lib/i18n/client';
import { appliedOf, briefingOf, fieldsOf, readStoredBriefing, writeStoredBriefing, type AppliedBriefing, type BriefingFields, type BriefingPhase } from '../wizard-briefing';
import { sessionDraftStorage } from '../wizard-storage';
import styles from '../wizard.module.css';

const POLL_MS = 2_000;
const URL_MAX = 2_048;

type SkillList = { status: 'loading' } | { status: 'failed' } | { status: 'done'; skills: readonly AssetVersionView[] };

interface WizardUrlBriefingProps {
  sourceUrl: string;
  /** The approved briefing, to write into topic, key messages, instructions and pipeline. */
  onApprove: (applied: AppliedBriefing) => void;
  /** True while a briefing waits for approval: the idea step does not advance then. */
  onPendingChange: (pending: boolean) => void;
}

const fieldOrder: readonly (keyof BriefingFields)[] = ['productName', 'summary', 'audience', 'features', 'storyBeats', 'callToAction', 'suggestedTopic'];
const multiline: ReadonlySet<keyof BriefingFields> = new Set(['summary', 'features', 'storyBeats']);
const fieldMax: Readonly<Record<keyof BriefingFields, number>> = {
  productName: briefingBounds.productName,
  summary: briefingBounds.summary,
  audience: briefingBounds.audience,
  features: (briefingBounds.feature + 1) * briefingBounds.featuresMax,
  storyBeats: (briefingBounds.storyBeat + 1) * briefingBounds.storyBeatsMax,
  callToAction: briefingBounds.callToAction,
  suggestedTopic: briefingBounds.suggestedTopicMax,
};

function reviewPhaseOf(view: BriefingView): BriefingPhase | null {
  if (view.status !== 'done' || view.briefing === null) return null;
  return {
    kind: 'review',
    jobId: view.jobId,
    mock: view.mode === 'mock',
    repository: view.sourceKind === 'github-repository',
    fields: fieldsOf(view.briefing),
    skillRef: '',
  };
}

/**
 * "Analyse with AI" under the source URL: the watcher reads the page or GitHub repository and
 * writes a briefing; the owner edits it, picks the catalog skill that makes the video and approves.
 * Approval fills the topic, key messages and instructions and adds the skill to the pipeline.
 */
export function WizardUrlBriefing({ sourceUrl, onApprove, onPendingChange }: WizardUrlBriefingProps): ReactElement {
  const t = useWebMessages();
  const texts = t.briefing;
  const { locale } = useI18n();
  const address = sourceUrl.trim();
  const usable = address !== '' && sourceUrlFrom(address, URL_MAX) !== null;
  const [phase, setPhase] = useState<BriefingPhase>({ kind: 'idle' });
  const [problem, setProblem] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [skills, setSkills] = useState<SkillList>({ status: 'loading' });
  const restoredFor = useRef<string | null>(null);

  // The panel belongs to one address: restore it for that address, start over for another.
  useEffect(() => {
    if (restoredFor.current === address) return;
    restoredFor.current = address;
    const stored = readStoredBriefing(sessionDraftStorage());
    setPhase(stored !== null && stored.sourceUrl === address ? stored.phase : { kind: 'idle' });
    setProblem(null);
  }, [address]);

  useEffect(() => {
    writeStoredBriefing(sessionDraftStorage(), phase.kind === 'idle' ? null : { sourceUrl: address, phase });
    onPendingChange(phase.kind === 'review' || phase.kind === 'working');
  }, [phase, address, onPendingChange]);

  // An unmounted panel (the address was cleared) holds nothing back.
  useEffect(() => () => onPendingChange(false), [onPendingChange]);

  // A running job is read every two seconds until it ends.
  useEffect(() => {
    if (phase.kind !== 'working') return;
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = (): void => {
      browserBriefingsApi
        .get(phase.jobId)
        .then((view) => {
          if (!current) return;
          if (view.status === 'failed') {
            setProblem(texts.failed[view.failure?.reason ?? 'model-failed']);
            setPhase({ kind: 'idle' });
            return;
          }
          const review = reviewPhaseOf(view);
          if (review !== null) setPhase(review);
          else timer = setTimeout(poll, POLL_MS);
        })
        .catch((error: unknown) => {
          if (!current) return;
          setProblem(describeApiError(error, t));
          setPhase({ kind: 'idle' });
        });
    };
    poll();
    return () => {
      current = false;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [phase, texts, t]);

  const reviewing = phase.kind === 'review';
  useEffect(() => {
    if (!reviewing) return;
    let current = true;
    browserStudioClient
      .searchAssets({ kinds: ['skill'], statuses: listedAssetStatuses, sensitivity: 'exclude-biometric', limit: 100 })
      .then((page) => {
        if (current) setSkills({ status: 'done', skills: page.items });
      })
      .catch(() => {
        if (current) setSkills({ status: 'failed' });
      });
    return () => {
      current = false;
    };
  }, [reviewing]);

  async function analyse(): Promise<void> {
    setProblem(null);
    setInvalid(false);
    try {
      const view = await browserBriefingsApi.request({ sourceUrl: address, language: locale === 'pt-BR' ? 'pt-BR' : 'en-US' });
      setPhase({ kind: 'working', jobId: view.jobId });
    } catch (error) {
      setProblem(texts.requestFailed(describeApiError(error, t)));
    }
  }

  function edit(field: keyof BriefingFields, value: string): void {
    setInvalid(false);
    setPhase((current) => (current.kind === 'review' ? { ...current, fields: { ...current.fields, [field]: value } } : current));
  }

  function approve(): void {
    if (phase.kind !== 'review') return;
    const briefing = briefingOf(phase.fields);
    if (briefing === null || phase.skillRef === '') {
      setInvalid(true);
      return;
    }
    onApprove(appliedOf(briefing, phase.skillRef, texts));
    setPhase({ ...phase, kind: 'approved' });
  }

  const skillOptions =
    skills.status === 'done' ? skills.skills.map((skill) => ({ value: `${skill.id}@${skill.version}`, label: `${skill.name} (v${skill.version})` })) : [];

  return (
    <Card title={texts.card} description={texts.description}>
      <div className={layout.stack}>
        {problem !== null && <Alert variant="error">{problem}</Alert>}
        {phase.kind === 'idle' && (
          <>
            {!usable && <p>{texts.needsUrl}</p>}
            <div className={styles.footerEnd}>
              <Button variant="secondary" disabled={!usable} onClick={() => void analyse()}>
                {texts.analyse}
              </Button>
            </div>
          </>
        )}
        {phase.kind === 'working' && (
          <Alert variant="info">
            <Spinner size="sm" /> {texts.working} {texts.waitingRun}
          </Alert>
        )}
        {(phase.kind === 'review' || phase.kind === 'approved') && (
          <>
            {phase.mock && <Alert variant="warning">{texts.mock}</Alert>}
            <p>{phase.repository ? texts.sourceRepository : texts.sourcePage}</p>
            {phase.kind === 'approved' ? (
              <Alert
                variant="success"
                actions={
                  <Button variant="secondary" size="sm" onClick={() => setPhase({ ...phase, kind: 'review' })}>
                    {texts.edit}
                  </Button>
                }
              >
                {texts.approved}
              </Alert>
            ) : (
              <>
                {fieldOrder.map((field) => {
                  const id = `criar-briefing-${field}`;
                  const help = field === 'features' ? texts.featuresHelp : field === 'storyBeats' ? texts.storyBeatsHelp : undefined;
                  return (
                    <FormField key={field} id={id} label={texts[field]} help={help}>
                      {(control) =>
                        multiline.has(field) ? (
                          <Textarea {...control} rows={field === 'summary' ? 3 : 4} value={phase.fields[field]} maxLength={fieldMax[field]} onChange={(event) => edit(field, event.target.value)} />
                        ) : (
                          <Input {...control} value={phase.fields[field]} maxLength={fieldMax[field]} onChange={(event) => edit(field, event.target.value)} />
                        )
                      }
                    </FormField>
                  );
                })}
                <FormField
                  id="criar-briefing-skill"
                  label={texts.skill}
                  help={skills.status === 'loading' ? texts.skillsLoading : skills.status === 'failed' ? texts.skillsFailed : skillOptions.length === 0 ? texts.skillsEmpty : texts.skillHelp}
                >
                  {(control) => (
                    <Select
                      {...control}
                      options={skillOptions}
                      placeholder={texts.skillNone}
                      value={phase.skillRef}
                      onChange={(event) => {
                        setInvalid(false);
                        const skillRef = event.target.value;
                        setPhase((current) => (current.kind === 'review' ? { ...current, skillRef } : current));
                      }}
                    />
                  )}
                </FormField>
                {invalid && <Alert variant="error">{texts.invalid}</Alert>}
                <div className={styles.footerEnd}>
                  <Button variant="secondary" onClick={() => setPhase({ kind: 'idle' })}>
                    {texts.discard}
                  </Button>
                  <Button variant="secondary" onClick={() => void analyse()}>
                    {texts.analyseAgain}
                  </Button>
                  <Button variant="primary" onClick={approve}>
                    {texts.approve}
                  </Button>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </Card>
  );
}
