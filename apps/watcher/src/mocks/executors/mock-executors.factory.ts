import type { StageExecutorPort } from '@studio/shared/ports';
import { agentReviewBehaviour, qaBehaviour } from './delivery.behaviours';
import { MockStageExecutor, type MockExecutorDependencies } from './mock-stage-executor';
import { type MockStageBehaviour } from './mock-stage-behaviour';
import { packageBehaviour } from './package.behaviour';
import { captionsBehaviour, compositionBehaviour, fadesBehaviour, musicBehaviour } from './post.behaviours';
import { planBehaviour, researchBehaviour, scriptBehaviour, verifyBehaviour } from './pre-production.behaviours';
import { captureBehaviour, narrationBehaviour, scenesBehaviour } from './production.behaviours';
import { sessionBehaviour } from './session.behaviour';

/** One behaviour per stage of SPEC 0002 A5, in canonical order. */
const mockBehaviours: readonly MockStageBehaviour[] = [
  planBehaviour,
  researchBehaviour,
  verifyBehaviour,
  sessionBehaviour,
  scriptBehaviour,
  captureBehaviour,
  scenesBehaviour,
  narrationBehaviour,
  compositionBehaviour,
  captionsBehaviour,
  fadesBehaviour,
  musicBehaviour,
  qaBehaviour,
  agentReviewBehaviour,
  packageBehaviour,
];

/** The mock stage executors (fourteen plus `session`) bound to `STAGE_EXECUTORS` in mock mode. */
export function createMockStageExecutors(dependencies: MockExecutorDependencies): StageExecutorPort[] {
  return mockBehaviours.map((behaviour) => new MockStageExecutor(behaviour, dependencies));
}
