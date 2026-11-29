import { SessionManifestSchema, SessionReportSchema, SessionScriptSchema } from '@studio/shared/orders';
import { bytesWrite, jsonWrite, mockMediaBytes, stageOutput, zeroEstimate, type MockStageBehaviour } from './mock-stage-behaviour';

const JSON_MIME = 'application/json';

/**
 * ADR 0013 `session` in the fixture world: the same declared outputs as the real executor, a
 * report that accounts for every bound item, and no CLI. The real executor's own mock mode builds
 * the package; this one only proves the engine carries a session run to `review`.
 */
export const sessionBehaviour: MockStageBehaviour = {
  stageId: 'session',
  provider: 'claude',
  estimate: zeroEstimate,
  outputs: (location) => [
    stageOutput(location, 'session-video', 'final.mp4', 'video/mp4'),
    stageOutput(location, 'session-report', 'report.json', JSON_MIME),
    stageOutput(location, 'session-script', 'script.json', JSON_MIME),
    stageOutput(location, 'session-manifest', 'manifest.json', JSON_MIME),
    { ...stageOutput(location, 'session-narration', 'narration.wav', 'audio/wav'), optional: true },
  ],
  produce: async (context) => {
    const refs = [...new Set(context.stageBrief.bindings.map((binding) => binding.ref))];
    return [
      bytesWrite('session-video', mockMediaBytes('session')),
      jsonWrite('session-report', SessionReportSchema, { format: 1, renderEngine: 'mock', used: refs.map((ref) => ({ ref, how: 'Simulado.' })), unused: [], notes: 'Simulado.' }),
      jsonWrite('session-script', SessionScriptSchema, { format: 1, scenes: [{ sceneId: 'scene-1', narration: context.brief.topic, visual: 'Simulado.', refs }] }),
      jsonWrite('session-manifest', SessionManifestSchema, {
        format: 1,
        runId: context.runId,
        items: refs.map((ref) => ({ ref, kind: 'image' as const, role: 'visual' as const, name: ref, files: [], instruction: 'Simulado.' })),
        analyses: [],
      }),
    ];
  },
  summary: 'Sessão Claude Code simulada.',
};
