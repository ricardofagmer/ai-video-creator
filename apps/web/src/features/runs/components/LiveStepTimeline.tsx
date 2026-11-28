'use client';

import { type RunFile, type RunStatus } from '@studio/shared/run-format';
import { StepTimeline, useI18n } from '@studio/ui';
import { useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { useWebMessages } from '@/lib/i18n/client';
import { usePageVisible } from '../hooks/usePageVisible';
import { buildTimeline, type TimelinePosition } from '../run-timeline';

const TICK_MS = 1000;

interface LiveStepTimelineProps {
  run: RunFile;
  displayedStatus: RunStatus;
  current?: TimelinePosition;
  currentStepContent?: ReactNode;
}

/** The browser clock, read once a second while `ticking` and the tab shows; null before mount. */
function useTickingNow(ticking: boolean): number | null {
  const visible = usePageVisible();
  const [nowMs, setNowMs] = useState<number | null>(null);
  useEffect(() => {
    setNowMs(Date.now());
    if (!ticking || !visible) return undefined;
    const timer = window.setInterval(() => setNowMs(Date.now()), TICK_MS);
    return () => window.clearInterval(timer);
  }, [ticking, visible]);
  return nowMs;
}

/**
 * The run timeline with the running step counting its seconds live from its recorded start. The
 * tick lives here so only the timeline re-renders each second, not the whole run page.
 */
export function LiveStepTimeline({ run, displayedStatus, current, currentStepContent }: LiveStepTimelineProps): ReactElement {
  const t = useWebMessages();
  const { locale } = useI18n();
  const nowMs = useTickingNow(displayedStatus === 'running');
  return (
    <StepTimeline
      phases={buildTimeline(run, displayedStatus, { runs: t.runs, locale }, { nowMs })}
      current={current}
      currentStepContent={currentStepContent}
    />
  );
}
