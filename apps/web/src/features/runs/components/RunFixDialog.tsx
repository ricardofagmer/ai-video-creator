'use client';

import { Alert, Button, Dialog } from '@studio/ui';
import { parseStepKey, type RunFile, type StageId, type WaitingCause } from '@studio/shared/run-format';
import Link from 'next/link';
import { Fragment, useState, type ReactElement, type ReactNode } from 'react';
import layout from '@/features/common/layout.module.css';
import { type BindingOption } from '@/features/recipes/recipe-form-model';
import { slotSpecs } from '@/features/recipes/recipe-slots';
import { useWebMessages } from '@/lib/i18n/client';
import { buildBrief, type NewRunErrors, type NewRunField, type NewRunFormValues } from '../new-run-model';
import { describeRunError } from '../run-error-text';
import { browserRunsApi } from '../runs-api';
import { RunBriefFields } from './RunBriefFields';
import { StageVoicePicker } from './StageVoicePicker';

/**
 * What the owner can fix for a waiting cause: the run's brief (saved and resumed here), the inputs
 * of the stage that stopped (its bound catalog items, resumed here), a catalog item, a provider key
 * (never typed in the web) or the preset's cost limit. Gates and planner questions have their own
 * answer form, so they have no fix.
 */
export type RunFix =
  | { kind: 'brief' }
  | { kind: 'stage'; stageId: StageId; assets: readonly string[] }
  | { kind: 'asset'; ref: string }
  | { kind: 'provider'; provider: string }
  | { kind: 'cost' };

/** Stages whose work comes from the brief, so a correction there is a brief correction. */
const briefStages: ReadonlySet<StageId> = new Set<StageId>(['plan', 'research', 'verify', 'script']);

/** Refs the run bound to the slots that `stageId` reads, in binding order. */
function stageAssetsOf(run: RunFile, stageId: StageId): string[] {
  const slots = new Set(slotSpecs.filter((spec) => spec.stage === stageId).map((spec) => spec.slot));
  return run.recipe.definition.bindings.filter((binding) => slots.has(binding.slot)).map((binding) => binding.ref);
}

/**
 * A stopped stage is fixed where its input lives: a brief stage in the brief, any other stage in
 * what it uses (a provider refusing narration is fixed in the narration voice, not in the brief).
 */
function stageFix(run: RunFile, stageId: StageId): RunFix {
  return briefStages.has(stageId) ? { kind: 'brief' } : { kind: 'stage', stageId, assets: stageAssetsOf(run, stageId) };
}

export function fixOf(cause: WaitingCause, run: RunFile): RunFix | null {
  switch (cause.kind) {
    case 'gate':
    case 'planner-questions':
      return null;
    case 'authentication':
      return { kind: 'provider', provider: cause.provider };
    case 'cost-ceiling':
      return { kind: 'cost' };
    case 'license-doubt':
    case 'biometric-asset':
      return { kind: 'asset', ref: cause.ref };
    case 'claim-without-evidence':
      return { kind: 'brief' };
    case 'revisions-exhausted':
      return stageFix(run, cause.stageId);
    case 'needs-person':
    case 'agent-failed':
      return stageFix(run, parseStepKey(cause.stepKey).stageId);
  }
}

/** `assetId@version` to the catalog page of the item. */
export function assetHref(ref: string): string {
  return `/catalogo/${encodeURIComponent(ref.split('@')[0] ?? ref)}`;
}

/** `recipeId@version` to the preset page. */
export function presetHref(ref: string): string {
  return `/receitas/${encodeURIComponent(ref.split('@')[0] ?? ref)}`;
}

/** The stage's card in the preset editor (`etapa-<stageId>`, RecipeStagesSection). */
export function presetStageHref(ref: string, stageId: StageId): string {
  return `${presetHref(ref)}#etapa-${stageId}`;
}

/** "Etapa 7 (Narração)": the number the timeline shows plus the stage name. */
export function stageLabelOf(run: RunFile, stageId: StageId, stageNames: Readonly<Record<StageId, string>>): string {
  const number = run.stages.find((stage) => stage.stageId === stageId)?.number;
  return number === undefined ? stageNames[stageId] : `${number} (${stageNames[stageId]})`;
}

/**
 * The inputs of a stopped stage as links. They open in another tab, so the run page (and its
 * resume button) stays where it is while the owner fixes the item. A stage with no bound item
 * links its card in the preset, so the list is never empty.
 */
export function StageInputLinks({ run, fix }: { run: RunFile; fix: Extract<RunFix, { kind: 'stage' }> }): ReactElement {
  const t = useWebMessages();
  const texts = t.runs.waiting;
  const label = stageLabelOf(run, fix.stageId, t.runs.stages);
  // Phrasing content only: the waiting notice renders this inside a <p>.
  return (
    <>
      {fix.assets.map((ref) => (
        <Fragment key={ref}>
          <a href={assetHref(ref)} target="_blank" rel="noopener">
            {texts.stageAssetLink(ref)}
          </a>
          <br />
        </Fragment>
      ))}
      <a href={presetStageHref(run.recipe.ref, fix.stageId)} target="_blank" rel="noopener">
        {texts.stagePresetLink(label)}
      </a>
    </>
  );
}

/** The run's current brief as form values, for the fix and edit windows. */
export function briefValuesOf(run: RunFile): NewRunFormValues {
  return {
    recipeRef: run.recipe.ref,
    topic: run.brief.topic,
    sourceUrl: run.brief.sourceUrl ?? '',
    siteCapture: run.brief.siteCapture ?? '',
    keyMessages: run.brief.keyMessages.join('\n'),
    targetDurationSec: String(run.brief.targetDurationSec),
  };
}

interface RunFixDialogProps {
  run: RunFile;
  cause: WaitingCause;
  fix: RunFix;
  open: boolean;
  onClose: () => void;
  /** Called after the api took the corrected brief and the resume request. */
  onChanged: () => void;
}

/**
 * The fix window of "Aguardando você". For a brief problem it edits the run's brief and sends it
 * with the resume request; the watcher writes it into run.json. For the other causes it says where
 * the fix is and links there.
 */
export function RunFixDialog({ run, cause, fix, open, onClose, onChanged }: RunFixDialogProps): ReactElement {
  const t = useWebMessages();
  const texts = t.runs.waiting;
  const recipe = run.recipe.definition;
  const [values, setValues] = useState<NewRunFormValues>(() => briefValuesOf(run));
  const [errors, setErrors] = useState<NewRunErrors>({});
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // A stopped narration can run again with another catalog voice (a provider refused the bound one).
  const boundVoice = fix.kind === 'stage' ? run.recipe.definition.bindings.find((binding) => binding.slot === 'voice') : undefined;
  const voiceSlotRead = fix.kind === 'stage' && slotSpecs.some((spec) => spec.slot === 'voice' && spec.stage === fix.stageId);
  const [voice, setVoice] = useState<BindingOption | null>(null);

  function change(field: NewRunField, value: string): void {
    setErrors((current) => ({ ...current, [field]: undefined }));
    setValues((current) => ({ ...current, [field]: value }));
  }

  async function resumeStage(): Promise<void> {
    setPending(true);
    setFailure(null);
    try {
      const binding =
        voice !== null && voice.ref !== boundVoice?.ref ? { slot: 'voice', ref: voice.ref, contentHash: voice.contentHash } : undefined;
      await browserRunsApi.requestControl(run.runId, binding === undefined ? { kind: 'resume' } : { kind: 'resume', binding });
      onChanged();
      onClose();
    } catch (caught) {
      setFailure(describeRunError(caught, t));
    } finally {
      setPending(false);
    }
  }

  async function saveAndResume(): Promise<void> {
    const built = buildBrief(values, recipe, t.runs.brief.errors);
    if (built.kind === 'invalid') {
      setErrors(built.errors);
      return;
    }
    setPending(true);
    setFailure(null);
    try {
      // The form has no instructions field; the run keeps the ones it was created with.
      const instructions = run.brief.instructions;
      const brief = instructions === undefined ? built.brief : { ...built.brief, instructions };
      await browserRunsApi.requestControl(run.runId, { kind: 'resume', brief });
      onChanged();
      onClose();
    } catch (caught) {
      setFailure(describeRunError(caught, t));
    } finally {
      setPending(false);
    }
  }

  let description: string;
  let body: ReactNode;
  if (fix.kind === 'brief') {
    description = texts.fixBriefDescription;
    body = (
      <div className={layout.stack}>
        {cause.kind === 'revisions-exhausted' && cause.issues.length > 0 && (
          <Alert variant="info" title={texts.issuesTitle}>
            <ul>
              {cause.issues.map((issue, index) => (
                <li key={index}>{issue}</li>
              ))}
            </ul>
          </Alert>
        )}
        <RunBriefFields values={values} errors={errors} recipe={recipe} disabled={pending} onChange={change} />
        {failure !== null && <Alert variant="error">{failure}</Alert>}
      </div>
    );
  } else if (fix.kind === 'stage') {
    description = texts.fixStageDescription(stageLabelOf(run, fix.stageId, t.runs.stages));
    body = (
      <div className={layout.stack}>
        <strong>{texts.stageInputsTitle}</strong>
        <p>
          <StageInputLinks run={run} fix={fix} />
        </p>
        {voiceSlotRead && boundVoice !== undefined && (
          <StageVoicePicker currentRef={boundVoice.ref} value={voice?.ref ?? boundVoice.ref} disabled={pending} onChange={setVoice} />
        )}
        {failure !== null && <Alert variant="error">{failure}</Alert>}
      </div>
    );
  } else if (fix.kind === 'asset') {
    description = texts.fixAssetDescription;
    body = <Link href={assetHref(fix.ref)}>{texts.assetLink(fix.ref)}</Link>;
  } else if (fix.kind === 'provider') {
    description = texts.fixProviderDescription(fix.provider);
    body = null;
  } else {
    description = texts.fixCostDescription;
    body = <Link href={presetHref(run.recipe.ref)}>{texts.presetLink(run.recipe.ref)}</Link>;
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={texts.fixTitle}
      description={description}
      size="wide"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={pending}>
            {fix.kind === 'brief' ? texts.cancel : texts.close}
          </Button>
          {fix.kind === 'stage' && (
            <Button variant="primary" loading={pending} loadingLabel={texts.resuming} onClick={() => void resumeStage()}>
              {texts.resumeStage(stageLabelOf(run, fix.stageId, t.runs.stages))}
            </Button>
          )}
          {fix.kind === 'brief' && (
            <Button variant="primary" loading={pending} loadingLabel={texts.saving} onClick={() => void saveAndResume()}>
              {texts.saveAndResume}
            </Button>
          )}
        </>
      }
    >
      {body}
    </Dialog>
  );
}
