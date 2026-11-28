import { formatUsd, type Locale, type TimelinePhase, type TimelineStage, type TimelineStep } from '@studio/ui';
import {
  PhaseIdSchema,
  type NowFile,
  type RunFile,
  type RunStatus,
  type StageRecord,
  type StepRecord,
  type StepStatus,
} from '@studio/shared/run-format';
import { type WebMessages } from '@/messages';
import { formatDuration } from './run-labels';

/** The texts and locale the timeline labels are written in. */
export interface TimelineText {
  runs: WebMessages['runs'];
  locale: Locale;
}

/** The browser clock the running step counts from; null leaves running steps at their recorded time. */
export interface TimelineClock {
  nowMs: number | null;
}

/** A step's time so far: the recorded attempts plus, while it runs, the time since its current attempt started. */
function stepDurationMs(record: StepRecord, nowMs: number | null): number {
  if (record.status !== 'running' || record.startedAt === null || nowMs === null) return record.durationMs;
  return record.durationMs + Math.max(0, nowMs - Date.parse(record.startedAt));
}

/** A finished step under 10 s keeps one decimal, so a sub-second step is not shown as "0 s". */
function formatFinishedStepDuration(durationMs: number, locale: Locale): string {
  if (durationMs >= 9950) return formatDuration(durationMs);
  const oneDecimal = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  if (durationMs < 50) return `< ${oneDecimal.format(0.1)} s`;
  return `${oneDecimal.format(durationMs / 1000)} s`;
}

function stepDurationLabel(record: StepRecord, text: TimelineText, nowMs: number | null): string | undefined {
  const isTimed = record.startedAt !== null || record.durationMs > 0;
  if (!isTimed || record.status === 'pending' || record.status === 'skipped') return undefined;
  const durationMs = stepDurationMs(record, nowMs);
  // A running step counts in whole seconds, one tick per second.
  return record.status === 'running' ? formatDuration(durationMs) : formatFinishedStepDuration(durationMs, text.locale);
}

function stepDetail(record: StepRecord, text: TimelineText): string | undefined {
  const parts: string[] = [];
  if (record.attempts > 1) parts.push(text.runs.timeline.attempts(record.attempts));
  const recoveries = record.recoveries.length;
  if (recoveries > 0) parts.push(text.runs.timeline.recoveries(recoveries));
  // Engine text (redacted, C3); rendered as React text only.
  if (record.detail !== '') parts.push(record.detail);
  return parts.length === 0 ? undefined : parts.join(', ');
}

function toTimelineStep(record: StepRecord, text: TimelineText, nowMs: number | null): TimelineStep {
  return {
    id: record.step,
    label: text.runs.steps[record.step],
    status: record.status,
    detail: stepDetail(record, text),
    durationLabel: stepDurationLabel(record, text, nowMs),
  };
}

/** The worst step decides a stage that is not settled yet; a delivered stage is ok or warning. */
function stageStatus(stage: StageRecord, runIsRunning: boolean, isCursorStage: boolean): StepStatus {
  if (stage.outcome.status === 'skipped') return 'skipped';
  const statuses = stage.steps.map((step) => step.status);
  if (stage.outcome.status === 'delivered') return statuses.includes('warning') ? 'warning' : 'ok';
  if (statuses.includes('failed')) return 'failed';
  if (statuses.includes('running') || (runIsRunning && isCursorStage)) return 'running';
  return 'pending';
}

interface StageContext {
  run: RunFile;
  displayedStatus: RunStatus;
  text: TimelineText;
  nowMs: number | null;
}

function toTimelineStage(stage: StageRecord, { run, displayedStatus, text, nowMs }: StageContext): TimelineStage {
  const isCursorStage = run.cursor?.stageNumber === stage.number;
  return {
    id: stage.stageId,
    label: text.runs.stages[stage.stageId],
    status: stageStatus(stage, displayedStatus === 'running', isCursorStage),
    steps: stage.steps.map((record) => toTimelineStep(record, text, nowMs)),
    costLabel: stage.costUsd > 0 || stage.outcome.status === 'delivered' ? formatUsd(stage.costUsd, text.locale) : undefined,
  };
}

/** run.json stages grouped by PRD 7.1 phase, in canonical order (design/telas/08). */
export function buildTimeline(
  run: RunFile,
  displayedStatus: RunStatus,
  text: TimelineText,
  clock: TimelineClock = { nowMs: null },
): TimelinePhase[] {
  // A running step only counts on while the run itself is running (not paused or interrupted).
  const nowMs = displayedStatus === 'running' ? clock.nowMs : null;
  const context: StageContext = { run, displayedStatus, text, nowMs };
  return PhaseIdSchema.options
    .map((phaseId) => ({
      id: phaseId,
      label: text.runs.phases[phaseId],
      stages: run.stages.filter((stage) => stage.phaseId === phaseId).map((stage) => toTimelineStage(stage, context)),
    }))
    .filter((phase) => phase.stages.length > 0);
}

export interface TimelinePosition {
  stageId: string;
  stepId: string;
}

/** Where the run is: now.json while a watcher writes it, else the run's resume cursor. */
export function currentPosition(run: RunFile, now: NowFile | null): TimelinePosition | undefined {
  if (now !== null) return { stageId: now.stageId, stepId: now.step };
  if (run.cursor !== null) return { stageId: run.cursor.stageId, stepId: run.cursor.step };
  return undefined;
}
