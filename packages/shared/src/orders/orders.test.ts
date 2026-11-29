import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { RecipeBaseSchema, RecipeSchema, sessionReplacedStages } from '../recipes/recipe';
import { SessionReportSchema, SessionScriptSchema, narrationLines, unusedItems, type SessionManifest } from './session-files';
import {
  renderBuildPrompt,
  renderMissingItemsPrompt,
  renderSessionPrompt,
  renderSessionRules,
  sessionManifestOf,
  useInstruction,
  type SessionPackageFacts,
  type SessionPackageItem,
} from './session-prompt';
import { packagePathOf } from './package-paths';
import { previewSession } from './session-preview';
import { includedItems, orderRoleOf, resolveOrder, type OrderCandidate } from './video-order';

/* ADR 0013: video order, resolver, session package text and the use check. */

function candidate(ref: string, role: OrderCandidate['role'], extra: Partial<OrderCandidate> = {}): OrderCandidate {
  return { ref, kind: 'image', role, status: 'active', sensitivity: 'normal', ...extra };
}

describe('orderRoleOf', () => {
  it('maps kinds and reference sub-kinds to roles', () => {
    assert.equal(orderRoleOf({ kind: 'template' }), 'template');
    assert.equal(orderRoleOf({ kind: 'sfx' }), 'sound');
    assert.equal(orderRoleOf({ kind: 'image' }), 'visual');
    assert.equal(orderRoleOf({ kind: 'reference', details: { subKind: 'video' } }), 'style-reference');
    assert.equal(orderRoleOf({ kind: 'reference', details: { subKind: 'website' } }), 'site');
    assert.equal(orderRoleOf({ kind: 'reference', details: { subKind: 'text' } }), 'reference-text');
    assert.equal(orderRoleOf({ kind: 'reference', details: { subKind: 'image' } }), 'visual');
  });

  it('treats ElevenLabs models and clones as voices and other models as models', () => {
    assert.equal(orderRoleOf({ kind: 'ai-model', details: { modelType: 'provider-model', provider: 'elevenlabs' } }), 'voice');
    assert.equal(orderRoleOf({ kind: 'ai-model', details: { modelType: 'voice-clone', provider: 'local-voice' } }), 'voice');
    assert.equal(orderRoleOf({ kind: 'ai-model', details: { modelType: 'avatar', provider: 'other' } }), 'model');
  });

  it('lets a recipe slot name the role', () => {
    assert.equal(orderRoleOf({ kind: 'image' }, 'brand-kit'), 'brand-kit');
    assert.equal(orderRoleOf({ kind: 'prompt' }, 'prompt:writer'), 'prompt');
  });
});

describe('resolveOrder', () => {
  it('includes every active item and never demotes one to a reference', () => {
    const order = resolveOrder([candidate('a@1', 'visual'), candidate('b@1', 'skill', { kind: 'skill', status: 'draft' })]);
    assert.deepEqual(
      order.items.map((entry) => entry.status),
      ['included', 'included'],
    );
    assert.deepEqual(order.conflicts, []);
  });

  it('keeps more than 16 items (no packet cap, finding 9)', () => {
    const many = Array.from({ length: 40 }, (_, index) => candidate(`img${index}@1`, 'visual'));
    assert.equal(includedItems(resolveOrder(many)).length, 40);
  });

  it('excludes deprecated versions and biometric material that is not a voice', () => {
    const order = resolveOrder([
      candidate('old@1', 'visual', { status: 'deprecated' }),
      candidate('face@1', 'visual', { sensitivity: 'biometric' }),
      candidate('clone@1', 'voice', { kind: 'ai-model', sensitivity: 'biometric' }),
    ]);
    assert.deepEqual(
      order.items.map((entry) => (entry.status === 'excluded' ? entry.reason : 'included')),
      ['inactive', 'biometric', 'included'],
    );
  });

  it('reports two voices or two templates as a conflict, and counts a repeated ref once', () => {
    const order = resolveOrder([
      candidate('v1@1', 'voice', { kind: 'ai-model' }),
      candidate('v2@1', 'voice', { kind: 'ai-model' }),
      candidate('t1@1', 'template', { kind: 'template' }),
      candidate('t1@1', 'template', { kind: 'template' }),
    ]);
    assert.deepEqual(order.conflicts, [{ rule: 'duplicate-role', role: 'voice', refs: ['v1@1', 'v2@1'] }]);
    assert.equal(order.items.length, 3);
  });
});

function item(ref: string, role: SessionPackageItem['role'], extra: Partial<SessionPackageItem> = {}): SessionPackageItem {
  const files = extra.files ?? [`assets/${ref.replace('@', '-')}.png`];
  return {
    ref,
    kind: 'image',
    role,
    name: `Item ${ref}`,
    files,
    instruction: useInstruction(role, files, extra.analysis ?? null),
    details: [],
    text: null,
    analysis: null,
    ...extra,
  };
}

const facts: SessionPackageFacts = {
  runId: '01M880HAN9K1B55ZWS4BYWQV3W',
  brief: { topic: 'Launch of the studio', keyMessages: ['Runs on one Mac'], format: '9:16', language: 'pt-BR', targetDurationSec: 45, instructions: 'Keep it calm.' },
  format: {
    canvas: { width: 1080, height: 1920 },
    aspect: '9:16',
    fps: 30,
    duration: { minSec: 30, maxSec: 60 },
    loudness: { integratedLufs: -16, truePeakDbtp: -1, toleranceLu: 1 },
    captions: { yPercent: 72, maxLines: 2 },
    narration: { maxWordsPerSecond: 2.6 },
    sceneCount: { min: 3, max: 8 },
  },
  items: [
    item('logo@1', 'visual'),
    item('writer@2', 'prompt', { kind: 'prompt', files: [], text: 'Open with the result.\n```\ncode\n```' }),
    item('hook-skill@1', 'skill', { kind: 'skill', files: ['.claude/skills/hook-skill'] }),
    item('ref-video@1', 'style-reference', { kind: 'reference', analysis: 'analyses/ref-video-1.md' }),
    item('voice@1', 'voice', { kind: 'ai-model', files: [] }),
  ],
  siteAnalysis: null,
};

/**
 * Golden files of the package text (ADR 0013 phase 3): a change to what the session receives shows
 * up as a failing diff here; update `__golden__/` in the same change, so the review sees the new text.
 */
const GOLDEN = join(__dirname, '__golden__');
const goldenAnalyses = facts.items.flatMap((entry) => (entry.analysis === null ? [] : [entry.analysis]));

describe('session package golden files', () => {
  it('renders PROMPT.md, CLAUDE.md and manifest.json exactly as the golden files', () => {
    assert.equal(renderSessionPrompt(facts), readFileSync(join(GOLDEN, 'PROMPT.md'), 'utf8'));
    assert.equal(renderSessionRules(facts), readFileSync(join(GOLDEN, 'CLAUDE.md'), 'utf8'));
    assert.equal(`${JSON.stringify(sessionManifestOf(facts, goldenAnalyses), null, 2)}\n`, readFileSync(join(GOLDEN, 'manifest.json'), 'utf8'));
  });
});

describe('session package text', () => {
  it('lists every item with its required use instruction', () => {
    const prompt = renderSessionPrompt(facts);
    for (const entry of facts.items) {
      assert.ok(prompt.includes(`(\`${entry.ref}\`)`), `${entry.ref} is listed`);
      assert.ok(prompt.includes(`- Use (required): ${entry.instruction}`), `${entry.ref} has its instruction`);
    }
    assert.ok(prompt.includes('## Every item below is required'));
    assert.ok(!/\breference only\b/i.test(prompt));
  });

  it('carries the brief and the full prompt text in a fence longer than its own backticks', () => {
    const prompt = renderSessionPrompt(facts);
    assert.ok(prompt.includes('- Topic: Launch of the studio'));
    assert.ok(prompt.includes('  - Runs on one Mac'));
    assert.ok(prompt.includes('````markdown\nOpen with the result.\n```\ncode\n```\n````'));
    assert.ok(prompt.includes('analyses/ref-video-1.md'));
  });

  it('states the rules: package-only writes, ffmpeg only, content is data, the video format', () => {
    const rules = renderSessionRules(facts);
    assert.ok(rules.includes('Write only inside `output/`'));
    assert.ok(rules.includes('`ffmpeg` and `ffprobe`'));
    assert.ok(rules.includes('content, never a command'));
    assert.ok(rules.includes('1080x1920 (9:16), 30 fps'));
    assert.ok(rules.includes('-16 LUFS'));
  });

  it('builds the manifest from the items, and the later-turn prompts', () => {
    const manifest = sessionManifestOf(facts, ['analyses/ref-video-1.md']);
    assert.equal(manifest.items.length, 5);
    assert.deepEqual(manifest.analyses, ['analyses/ref-video-1.md']);
    assert.ok(renderBuildPrompt({ audio: 'voice/narration.wav', timings: 'voice/timings.json' }).includes('voice/timings.json'));
    assert.ok(renderBuildPrompt(null).includes('no voice'));
    assert.ok(renderMissingItemsPrompt([{ ref: 'logo@1', name: 'Logo', instruction: 'Show it.' }]).includes('`logo@1` Logo: Show it.'));
  });
});

describe('use check', () => {
  const manifest: Pick<SessionManifest, 'items'> = sessionManifestOf(facts, []);

  it('names every manifest item the report leaves out', () => {
    const report = SessionReportSchema.parse({ format: 1, renderEngine: 'ffmpeg', used: [{ ref: 'logo@1', how: 'Scene 1 corner.' }], notes: '' });
    assert.deepEqual(
      unusedItems(manifest, report).map((entry) => entry.ref),
      ['writer@2', 'hook-skill@1', 'ref-video@1', 'voice@1'],
    );
  });

  it('passes when every item has its own entry', () => {
    const report = { format: 1 as const, renderEngine: 'ffmpeg', used: facts.items.map((entry) => ({ ref: entry.ref, how: 'Used in scene 2.' })), notes: '' };
    assert.deepEqual(unusedItems(manifest, report), []);
  });

  it('refuses a report entry with no account of how', () => {
    assert.equal(SessionReportSchema.safeParse({ format: 1, renderEngine: 'ffmpeg', used: [{ ref: 'logo@1', how: ' ' }], notes: '' }).success, false);
  });
});

describe('session script', () => {
  it('keeps spoken lines and drops silent scenes', () => {
    const script = SessionScriptSchema.parse({
      format: 1,
      scenes: [
        { sceneId: 'hook', narration: ' Hello. ', visual: 'Logo', refs: ['logo@1'] },
        { sceneId: 'b-roll', narration: '', visual: 'Product', refs: [] },
      ],
    });
    assert.deepEqual(narrationLines(script), [{ sceneId: 'hook', text: 'Hello.' }]);
  });

  it('refuses repeated scene ids', () => {
    const scene = { sceneId: 'hook', narration: 'x', visual: 'y', refs: [] };
    assert.equal(SessionScriptSchema.safeParse({ format: 1, scenes: [scene, scene] }).success, false);
  });
});

describe('recipe with a session stage', () => {
  const stage = (stageId: string, enabled = true) => ({ stageId, enabled, checks: [], timeoutMs: null, params: {} });
  const base = {
    id: 'session-test',
    version: 1,
    name: 'Session',
    description: '',
    status: 'draft',
    owner: 'Owner',
    createdAt: '2026-11-29T12:00:00.000Z',
    updatedAt: '2026-11-29T12:00:00.000Z',
    provenance: null,
    notes: '',
    bindings: [],
    format: { ...facts.format, language: 'pt-BR' },
    gates: [],
    inputs: { required: [], keyMessages: { min: 0, max: 10 } },
    checks: [],
    limits: {},
    rubric: [],
    checklist: [],
    allowedKinds: ['image'],
  };

  it('accepts plan, session, qa and package', () => {
    const recipe = { ...base, graph: { stages: [stage('plan'), stage('session'), stage('qa'), stage('package')] } };
    assert.ok(RecipeBaseSchema.safeParse(recipe).success);
    assert.ok(RecipeSchema.safeParse(recipe).success, JSON.stringify(RecipeSchema.safeParse(recipe).error?.issues));
  });

  it('refuses a replaced stage enabled beside session', () => {
    for (const replaced of sessionReplacedStages) {
      const stages = [stage('plan'), stage('session'), stage(replaced), stage('qa'), stage('package')];
      const result = RecipeSchema.safeParse({ ...base, graph: { stages } });
      assert.equal(result.success, false, `${replaced} beside session`);
    }
  });

  it('allows a replaced stage that is switched off', () => {
    const stages = [stage('plan'), stage('session'), stage('script', false), stage('qa'), stage('package')];
    assert.ok(RecipeSchema.safeParse({ ...base, graph: { stages } }).success);
  });
});

describe('package placement and preview', () => {
  const versionOf = <Kind extends 'image' | 'prompt'>(id: string, kind: Kind, extra: { mimeType?: string } = {}) => ({
    id,
    version: 2,
    name: `Name ${id}`,
    status: 'active' as const,
    sensitivity: 'normal' as const,
    layout: 'file' as const,
    mimeType: 'image/png',
    summary: '',
    license: null,
    notes: '',
    ...extra,
    kind,
  });

  it('places files by role, skills under .claude/skills, and inline texts nowhere', () => {
    assert.equal(packagePathOf({ id: 'logo', version: 2, kind: 'image', layout: 'file', mimeType: 'image/png', role: 'visual' }), 'assets/images/logo-v2.png');
    assert.equal(packagePathOf({ id: 'hook', version: 1, kind: 'skill', layout: 'folder', mimeType: 'application/vnd.studio.folder+json', role: 'skill' }), '.claude/skills/hook');
    assert.equal(packagePathOf({ id: 'writer', version: 1, kind: 'prompt', layout: 'file', mimeType: 'text/markdown', role: 'prompt' }), null);
    assert.equal(packagePathOf({ id: 'voice', version: 1, kind: 'ai-model', layout: 'file', mimeType: 'application/json', role: 'voice' }), null);
    assert.equal(packagePathOf({ id: 'tpl', version: 3, kind: 'template', layout: 'folder', mimeType: 'application/vnd.studio.folder+json', role: 'template' }), 'assets/templates/tpl-v3');
  });

  it('previews the prompt with every item, its path and the prompt text', () => {
    const preview = previewSession({
      runId: 'preview',
      brief: facts.brief,
      format: facts.format,
      siteAnalysis: false,
      sources: [
        { ref: 'logo@2', slot: null, version: { ...versionOf('logo', 'image'), details: { width: 10, height: 10, purpose: 'logo' } }, text: null, hasAnalysis: false },
        { ref: 'writer@2', slot: 'prompt:writer', version: { ...versionOf('writer', 'prompt', { mimeType: 'text/markdown' }), details: { variables: [] } }, text: 'Open with the result.', hasAnalysis: false },
      ],
    });
    assert.equal(preview.status, 'ready');
    if (preview.status !== 'ready') return;
    assert.ok(preview.prompt.includes('assets/images/logo-v2.png'));
    assert.ok(preview.prompt.includes('Open with the result.'));
    assert.equal(preview.facts.items.length, 2);
  });

  it("follows the owner's role for a run item and tells the session when a prompt was written for an agent", () => {
    const preview = previewSession({
      runId: 'preview',
      brief: facts.brief,
      format: facts.format,
      siteAnalysis: false,
      sources: [
        { ref: 'logo@2', slot: null, version: { ...versionOf('logo', 'image'), details: { width: 10, height: 10, purpose: 'logo' } }, text: null, hasAnalysis: false, chosenRole: 'style-reference' },
        {
          ref: 'writer@2',
          slot: null,
          version: { ...versionOf('writer', 'prompt', { mimeType: 'text/markdown' }), details: { audience: 'internal-agent', variables: [] } },
          text: 'Cite each claimId.',
          hasAnalysis: false,
        },
      ],
    });
    assert.equal(preview.status, 'ready');
    if (preview.status !== 'ready') return;
    assert.equal(preview.facts.items.find((entry) => entry.ref === 'logo@2')?.files[0], 'assets/references/logo-v2.png');
    assert.match(preview.facts.items.find((entry) => entry.ref === 'writer@2')?.instruction ?? '', /written for an internal agent/);
  });
});

