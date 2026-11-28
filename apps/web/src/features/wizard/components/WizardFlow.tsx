'use client';

import { type RecipeVersionView } from '@studio/shared/api';
import { type CompositionConflict, type MusicChoice } from '@studio/shared/recipes';
import { Alert, Button } from '@studio/ui';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { conflictsOfApiError } from '@/features/common/composition-conflict-text';
import { describeApiError } from '@/features/common/api-error-text';
import layout from '@/features/common/layout.module.css';
import { isBuiltinRecipe } from '@/features/recipes/builtin-recipe';
import { type BindingOption } from '@/features/recipes/recipe-form-model';
import { defaultTargetDuration, newRunFieldIds, type NewRunErrors, type NewRunField } from '@/features/runs/new-run-model';
import { describeRunError } from '@/features/runs/run-error-text';
import { browserRunsApi } from '@/features/runs/runs-api';
import { browserStudioClient } from '@/lib/api';
import { useWebMessages } from '@/lib/i18n/client';
import { useWizardDraft } from '../hooks/useWizardDraft';
import { type WizardDraft } from '../wizard-draft';
import { resolveFormat, type WizardFormat } from '../wizard-format';
import { type WizardSlot } from '../wizard-recipe';
import { reviewOf } from '../wizard-review';
import { withAppliedBriefing } from '../wizard-briefing';
import { choicesWithPipelinePins, runReferencesOf } from '../wizard-pipeline';
import { startWizardRun, wizardRunHref, type WizardStartCalls } from '../wizard-start';
import { draftSteps, nextDraftStep, previousDraftStep, type DraftStep } from '../wizard-steps';
import styles from '../wizard.module.css';
import { FORMAT_FIRST_FIELD_ID } from './WizardFormatFields';
import { WizardFormatStep } from './WizardFormatStep';
import { WizardIdeaStep } from './WizardIdeaStep';
import { WizardPipelineStep } from './WizardPipelineStep';
import { WizardReferencesStep } from './WizardReferencesStep';
import { WizardReviewStep } from './WizardReviewStep';
import { WizardStepList } from './WizardStepList';
import { WizardStyleStep } from './WizardStyleStep';

/** The C2 topic bounds the brief schema enforces; the full brief is checked again at review. */
const TOPIC_MIN = 3;
const TOPIC_MAX = 300;

const startCalls: WizardStartCalls = {
  createRecipe: browserStudioClient.createRecipe,
  createRun: browserRunsApi.createRun,
  startRun: browserRunsApi.startRun,
};

interface WizardFlowProps {
  /** The built-in defaults first, then the runnable presets (draft or active), sorted by name. */
  recipes: readonly RecipeVersionView[];
  /** Active catalog versions for the step 3 slots, plus every recipe's own pins. */
  options: readonly BindingOption[];
}

/** A recipe chosen in step 2 resets the step 3 answers: they were pins and the music choice of another recipe. */
function withRecipe(draft: WizardDraft, view: RecipeVersionView): WizardDraft {
  const typed = draft.values.targetDurationSec.trim();
  return {
    ...draft,
    values: { ...draft.values, recipeRef: view.ref, targetDurationSec: typed === '' ? defaultTargetDuration(view.recipe) : typed },
    choices: {},
    musicChoice: null,
    saved: null,
  };
}

/** The preset a draft starts with: the built-in defaults, else the first active preset, else the first runnable one. */
function defaultRecipeOf(recipes: readonly RecipeVersionView[]): RecipeVersionView | undefined {
  return recipes.find((view) => isBuiltinRecipe(view.recipe.id)) ?? recipes.find((view) => view.recipe.status === 'active') ?? recipes[0];
}

/**
 * Steps 0 to 4 of "Criar vídeo" in the browser: one step at a time, Voltar and Avançar to move,
 * the answers kept in the session. Nothing is saved on the server until "Iniciar".
 */
export function WizardFlow({ recipes, options }: WizardFlowProps): ReactElement {
  const t = useWebMessages();
  const router = useRouter();
  const texts = t.wizard;
  const { draft, update, restored, cartReferencesAdded, reset } = useWizardDraft(recipes.map((view) => view.ref));
  const [ideaErrors, setIdeaErrors] = useState<NewRunErrors>({});
  const [serverConflicts, setServerConflicts] = useState<readonly CompositionConflict[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  // A URL briefing written but not yet approved or discarded keeps the idea step from advancing.
  const [briefingPending, setBriefingPending] = useState(false);
  const [briefingBlocked, setBriefingBlocked] = useState(false);
  const stepRef = useRef<HTMLElement>(null);
  const shownStep = useRef<DraftStep | null>(null);

  // Moving to another step puts the keyboard and screen reader at its start; the first render does not move focus.
  useEffect(() => {
    if (shownStep.current !== null && shownStep.current !== draft.step) stepRef.current?.focus();
    shownStep.current = draft.step;
  }, [draft.step]);

  // The preset step is optional: a draft with no preset takes the default one, and step 2 only changes it.
  const defaultRecipe = defaultRecipeOf(recipes);
  useEffect(() => {
    if (draft.values.recipeRef !== '' || defaultRecipe === undefined) return;
    update((current) => (current.values.recipeRef === '' ? withRecipe(current, defaultRecipe) : current));
  }, [draft.values.recipeRef, defaultRecipe, update]);

  const base = recipes.find((view) => view.ref === draft.values.recipeRef);
  // Brand kits and music added in "Add to pipeline" fill the preset pins the owner left alone.
  const pinnedDraft = { ...draft, choices: choicesWithPipelinePins(draft.choices, draft.pipelineItems) };
  const review = reviewOf(pinnedDraft, recipes, options, t.runs.brief.errors);

  function goTo(step: DraftStep): void {
    update((current) => ({ ...current, step }));
  }

  function changeIdea(field: NewRunField, value: string): void {
    setIdeaErrors((current) => ({ ...current, [field]: undefined }));
    setServerConflicts([]);
    update((current) => ({ ...current, values: { ...current.values, [field]: value } }));
  }

  function chooseSlot(slot: WizardSlot, ref: string): void {
    setServerConflicts([]);
    update((current) => ({ ...current, choices: { ...current.choices, [slot]: ref } }));
  }

  function chooseMusic(musicChoice: MusicChoice): void {
    setServerConflicts([]);
    update((current) => ({ ...current, musicChoice }));
  }

  function chooseFormat(format: WizardFormat): void {
    setServerConflicts([]);
    update((current) => ({ ...current, format }));
  }

  /** Only what the step itself can tell; the brief against the recipe is checked at review. */
  function stepIsReady(step: DraftStep): boolean {
    if (step === 'idea') {
      setBriefingBlocked(briefingPending);
      if (briefingPending) return false;
      const topic = draft.values.topic.trim();
      if (topic.length >= TOPIC_MIN && topic.length <= TOPIC_MAX) return true;
      setIdeaErrors({ topic: texts.idea.topicRequired });
      document.getElementById(newRunFieldIds.topic)?.focus();
      return false;
    }
    // A typed format the recipe would refuse stays on this step; the field shows why.
    if (step === 'format' && draft.format !== null && resolveFormat(draft.format).kind === 'invalid') {
      document.getElementById(FORMAT_FIRST_FIELD_ID)?.focus();
      return false;
    }
    return true;
  }

  function advance(): void {
    if (stepIsReady(draft.step)) goTo(nextDraftStep(draft.step));
  }

  /** A step clicked in the list: back at once; forward only past steps that are ready, else stop at the first that is not. */
  function jumpTo(target: DraftStep): void {
    const from = draftSteps.indexOf(draft.step);
    const to = draftSteps.indexOf(target);
    for (const step of draftSteps.slice(from, to)) {
      if (!stepIsReady(step)) {
        goTo(step);
        return;
      }
    }
    goTo(target);
  }

  function startOver(): void {
    reset();
    setIdeaErrors({});
    setServerConflicts([]);
    setFailure(null);
  }

  async function start(): Promise<void> {
    if (review.kind !== 'ready' || review.brief.kind !== 'valid' || review.conflicts.length > 0) return;
    setStarting(true);
    setFailure(null);
    const outcome = await startWizardRun(startCalls, {
      base: review.base,
      composed: review.composed,
      brief: review.brief.brief,
      instructions: draft.instructions,
      references: runReferencesOf(draft.references, draft.pipelineItems),
      saved: draft.saved,
    });
    if (outcome.kind === 'started' || outcome.kind === 'start-failed') {
      // The run exists: the answers are spent, and a later visit to /criar starts fresh.
      reset();
      router.push(wizardRunHref(outcome.runId, outcome.kind === 'start-failed'));
      return;
    }
    setStarting(false);
    if (outcome.kind === 'save-failed') {
      setServerConflicts(conflictsOfApiError(outcome.error));
      setFailure(texts.review.saveFailed(describeApiError(outcome.error, t)));
      return;
    }
    const { saved } = outcome;
    // The new version stays saved; remembering it keeps a retry from saving a second copy.
    if (saved !== null) update((current) => ({ ...current, saved }));
    setServerConflicts(conflictsOfApiError(outcome.error));
    const reason = texts.review.createFailed(describeRunError(outcome.error, t));
    setFailure(saved === null ? reason : `${reason} ${texts.review.savedBeforeFailure(saved.ref)}`);
  }

  return (
    <div className={layout.stack}>
      <WizardStepList current={draft.step} texts={texts} onSelect={jumpTo} />
      {restored && (
        <Alert
          variant="info"
          actions={
            <Button variant="secondary" size="sm" onClick={startOver}>
              {texts.startOver}
            </Button>
          }
        >
          {texts.restored}
        </Alert>
      )}
      <section ref={stepRef} tabIndex={-1} aria-label={texts.steps[draft.step]} className={layout.stack}>
        {draft.step === 'idea' && (
          <WizardIdeaStep
            values={draft.values}
            errors={ideaErrors}
            recipe={base?.recipe}
            instructions={draft.instructions}
            onChange={changeIdea}
            onInstructionsChange={(instructions) => update((current) => ({ ...current, instructions }))}
            onApproveBriefing={(applied) => {
              setIdeaErrors({});
              update((current) => withAppliedBriefing(current, applied, t.briefing.instructionsHeading));
            }}
            onBriefingPendingChange={setBriefingPending}
          />
        )}
        {draft.step === 'idea' && briefingPending && briefingBlocked && <Alert variant="warning">{t.briefing.pendingApproval}</Alert>}
        {draft.step === 'references' && (
          <WizardReferencesStep
            references={draft.references}
            onChange={(references) => update((current) => ({ ...current, references }))}
            cartReferencesAdded={cartReferencesAdded}
          />
        )}
        {draft.step === 'pipeline' && (
          <WizardPipelineStep
            items={draft.pipelineItems}
            referenceCount={draft.references.length}
            onChange={(pipelineItems) => update((current) => ({ ...current, pipelineItems }))}
          />
        )}
        {draft.step === 'format' && base !== undefined && review.kind === 'ready' && (
          <WizardFormatStep base={base.recipe} format={draft.format} changed={review.composed.changed} onChange={chooseFormat} />
        )}
        {draft.step === 'style' && base !== undefined && review.kind === 'ready' && (
          <WizardStyleStep
            base={base.recipe}
            choices={pinnedDraft.choices}
            musicChoice={draft.musicChoice}
            options={options}
            changed={review.composed.changed}
            onChoose={chooseSlot}
            onMusicChoiceChange={chooseMusic}
          />
        )}
        {(draft.step === 'format' || draft.step === 'style') && base === undefined && <Alert variant="warning">{texts.recipe.required}</Alert>}
        {draft.step === 'review' && review.kind === 'ready' && (
          <WizardReviewStep
            review={review}
            draft={pinnedDraft}
            options={options}
            serverConflicts={serverConflicts}
            starting={starting}
            failure={failure}
            onEdit={goTo}
            onStart={() => void start()}
          />
        )}
        {draft.step === 'review' && review.kind === 'no-recipe' && <Alert variant="warning">{texts.recipe.required}</Alert>}
      </section>
      {/* The review step carries its own Voltar and Iniciar; the other steps share this footer. */}
      {(draft.step !== 'review' || review.kind !== 'ready') && (
        <div className={`${styles.footer} ${styles.actionBar}`}>
          {draft.step === 'idea' ? (
            <Button variant="secondary" onClick={startOver}>
              {texts.startOver}
            </Button>
          ) : (
            <Button variant="secondary" onClick={() => goTo(previousDraftStep(draft.step))}>
              {texts.back}
            </Button>
          )}
          {draft.step !== 'review' && (
            <span className={styles.footerEnd}>
              <Button onClick={advance}>{texts.next}</Button>
            </span>
          )}
        </div>
      )}
    </div>
  );
}
