import { type AssetKind, type AssetStatus, type Sensitivity } from '@studio/shared/catalog';
import { OrderDraftSchema, type OrderDraft, type OrderRole, type OrderRoleChoices } from '@studio/shared/orders';
import { type MusicChoice } from '@studio/shared/recipes';
import { type NewRunFormValues } from '@/features/runs/new-run-model';
import { type DraftStep } from './wizard-steps';
import { type WizardChoices } from './wizard-recipe';

/** sessionStorage key of the answers of steps 0 to 4 (guided-creation spec section 5). */
export const WIZARD_STORAGE_KEY = 'studio.wizard.v1';

/** A recipe version "Iniciar" already saved for these pins, reused when the run creation is retried. */
export interface SavedComposition {
  key: string;
  ref: string;
}

/** One catalog item added in the "Add to pipeline" step; the kind decides whether it also fills a preset pin. */
export interface PipelineItem {
  ref: string;
  kind: AssetKind;
  /** Absent on rows added before the order routed them: read as an active, normal version. */
  status?: AssetStatus;
  sensitivity?: Sensitivity;
  /** The version's default role (ADR 0013 phase 2). */
  role?: OrderRole;
}

/** What the owner answered so far; nothing here is a secret, and the api validates all of it again. */
export interface WizardDraft {
  step: DraftStep;
  values: NewRunFormValues;
  instructions: string;
  references: readonly string[];
  /** Sites, skills, templates, prompts, models and media added after the references. */
  pipelineItems: readonly PipelineItem[];
  choices: WizardChoices;
  /** "Choose the song" or "AI decides" with its categories; null keeps the base preset's choice. */
  musicChoice: MusicChoice | null;
  /** The owner's role for some items, by ref (ADR 0013 phase 4); absent refs keep their default role. */
  roles: OrderRoleChoices;
  saved: SavedComposition | null;
}

/** The api keeps the same shape with the order (ADR 0013 phase 1), so one schema checks both copies. */
const WizardDraftSchema = OrderDraftSchema;

export function emptyDraft(recipeRef: string): WizardDraft {
  return {
    step: 'idea',
    values: { recipeRef, topic: '', sourceUrl: '', siteCapture: '', keyMessages: '', targetDurationSec: '' },
    instructions: '',
    references: [],
    pipelineItems: [],
    choices: {},
    musicChoice: null,
    roles: {},
    saved: null,
  };
}

/**
 * The draft as the api keeps it: null when nothing was answered yet, or when a field holds a value
 * the api would refuse (it then stays in the browser copy only).
 */
export function orderDraftOf(draft: WizardDraft): OrderDraft | null {
  if (JSON.stringify(draft) === JSON.stringify(emptyDraft(''))) return null;
  const parsed = WizardDraftSchema.safeParse(draft);
  return parsed.success ? parsed.data : null;
}

/** The stored text as a draft, or null when it is absent, not JSON or not a draft of this version. */
export function parseDraft(text: string | null): WizardDraft | null {
  if (text === null) return null;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = WizardDraftSchema.safeParse(json);
  return parsed.success ? parsed.data : null;
}

/** The draft with a base recipe that no longer runs dropped, so the owner chooses again. */
export function draftForRecipes(draft: WizardDraft, runnableRefs: readonly string[]): WizardDraft {
  if (draft.values.recipeRef === '' || runnableRefs.includes(draft.values.recipeRef)) return draft;
  return { ...draft, values: { ...draft.values, recipeRef: '' }, choices: {}, musicChoice: null, saved: null };
}
