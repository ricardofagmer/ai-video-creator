import { CompositionLookSchema, DEFAULT_COMPOSITION_LOOK, type CompositionLook, type LookFont, type LookTextAnimation, type LookTextPosition, type LookTextSize } from '../agents/composition-look';
import { HYPERFRAMES_BACKGROUND_FILE } from './constants';

/*
 * The studio's own HyperFrames composition, built in code from the director's look (no template).
 * Safety rests on three things: every model-written text is HTML-escaped and only ever placed as
 * element content; every value that reaches the CSS is a closed enum mapped here, a hex color the
 * schema re-checks, or a number this module computed; and the finished folder passes the same
 * self-contained lint a catalog template must pass (no script, no remote or parent reference).
 */

export interface GeneratedSceneText {
  text: string;
  startS: number;
  endS: number;
}

export interface GeneratedCompositionInput {
  canvas: { width: number; height: number };
  fps: number;
  /** Whole seconds, at least the narration length. */
  lengthS: number;
  /** Re-checked against the schema here; an invalid look renders as the default look. */
  look: CompositionLook;
  title: string;
  disclosure: string;
  scenes: readonly GeneratedSceneText[];
  /** True when the render writes the run's picture to `HYPERFRAMES_BACKGROUND_FILE`. */
  withBackground: boolean;
}

export interface GeneratedFile {
  path: string;
  text: string;
}

const MAX_TITLE_CHARS = 120;
const MAX_SCENE_CHARS = 200;
const CLOSING_FADE_S = 0.8;

const fontStacks: Readonly<Record<LookFont, string>> = {
  sans: '-apple-system, "Helvetica Neue", Arial, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  mono: 'Menlo, Monaco, "Courier New", monospace',
  rounded: '"SF Pro Rounded", "Arial Rounded MT Bold", -apple-system, sans-serif',
  condensed: '"Avenir Next Condensed", "Arial Narrow", sans-serif-condensed, sans-serif',
};

/** Scene text size as a share of the frame's short side (112 px on a 1080 px side for large). */
const sceneTextShare: Readonly<Record<LookTextSize, number>> = { small: 0.067, medium: 0.085, large: 0.104 };

/** The scene box as shares of the frame height; all end above the band the captions stage burns into. */
const stageBox: Readonly<Record<LookTextPosition, { top: number; height: number }>> = {
  top: { top: 0.17, height: 0.3 },
  center: { top: 0.29, height: 0.38 },
  bottom: { top: 0.48, height: 0.3 },
};

const sceneKeyframes: Readonly<Record<LookTextAnimation, string>> = {
  rise: '0% { opacity: 0; transform: translateY(40px); } 8%, 94% { opacity: 1; transform: translateY(0); } 100% { opacity: 0; transform: translateY(-24px); }',
  fade: '0% { opacity: 0; } 10%, 92% { opacity: 1; } 100% { opacity: 0; }',
  pop: '0% { opacity: 0; transform: scale(0.85); } 8%, 94% { opacity: 1; transform: scale(1); } 100% { opacity: 0; transform: scale(1.04); }',
  slide: '0% { opacity: 0; transform: translateX(-60px); } 8%, 94% { opacity: 1; transform: translateX(0); } 100% { opacity: 0; transform: translateX(60px); }',
  none: '0% { opacity: 0; } 0.1%, 99.9% { opacity: 1; } 100% { opacity: 0; }',
};

/** The director's look when it is valid, else the default look with the brand accent when that is a valid color. */
export function resolveLook(look: unknown, brandAccent: string | null): CompositionLook {
  const parsed = CompositionLookSchema.safeParse(look);
  if (parsed.success) return parsed.data;
  const accent = brandAccent !== null && /^#[0-9a-fA-F]{6}$/.test(brandAccent) ? brandAccent : DEFAULT_COMPOSITION_LOOK.palette.accent;
  return { ...DEFAULT_COMPOSITION_LOOK, palette: { ...DEFAULT_COMPOSITION_LOOK.palette, accent } };
}

export function generatedCompositionFiles(input: GeneratedCompositionInput): GeneratedFile[] {
  const look = resolveLook(input.look, null);
  return [
    { path: 'index.html', text: indexHtml(input, look) },
    { path: 'style.css', text: styleCss(input, look) },
  ];
}


function indexHtml(input: GeneratedCompositionInput, look: CompositionLook): string {
  const { width, height } = input.canvas;
  const length = seconds(input.lengthS);
  const scenes = input.scenes
    .map((scene, index) => `        <p class="scene scene-${index + 1}">${escapeHtml(clip(scene.text, MAX_SCENE_CHARS))}</p>`)
    .join('\n');
  const background =
    input.withBackground && look.background !== 'none'
      ? `      <video id="background" class="clip background" src="${HYPERFRAMES_BACKGROUND_FILE}" data-start="0" data-duration="${length}" muted playsinline></video>\n`
      : '';
  const scrim = background !== '' && look.background === 'dimmed' ? '      <div class="scrim" aria-hidden="true"></div>\n' : '';
  const accentBar = look.accentBar ? '      <div class="accent-bar" aria-hidden="true"></div>\n' : '';
  const title = look.showTitle && input.title.trim() !== '' ? `        <h1 class="title">${escapeHtml(clip(input.title, MAX_TITLE_CHARS))}</h1>\n` : '';
  return `<!doctype html>
<!-- Composed by the studio from the director's look; no template, no script, system fonts only. -->
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=${width}, height=${height}" />
    <title>Studio composition</title>
    <link rel="stylesheet" href="style.css" />
  </head>
  <body>
    <div
      id="studio-composition"
      class="card"
      data-composition-id="StudioComposition"
      data-start="0"
      data-duration="${length}"
      data-width="${width}"
      data-height="${height}"
      data-fps="${input.fps}"
      data-no-timeline
      data-composition-variables='[]'
    >
${background}${scrim}${accentBar}      <header class="header">
        <p class="disclosure">${escapeHtml(clip(input.disclosure, MAX_TITLE_CHARS))}</p>
${title}      </header>
      <main class="stage">
${scenes}
      </main>
    </div>
  </body>
</html>
`;
}

function styleCss(input: GeneratedCompositionInput, look: CompositionLook): string {
  const { width, height } = input.canvas;
  const short = Math.min(width, height);
  const pad = px(short * 0.089);
  const box = stageBox[look.textPosition];
  const { background, text, accent } = look.palette;
  const sceneRules = input.scenes
    .map((scene, index) => {
      const start = Math.max(0, scene.startS);
      const duration = Math.max(0.1, scene.endS - start);
      return `.scene-${index + 1} { animation-delay: ${seconds(start)}s; animation-duration: ${seconds(duration)}s; }`;
    })
    .join('\n');
  return `* { box-sizing: border-box; margin: 0; padding: 0; }

html, body { width: ${width}px; height: ${height}px; overflow: hidden; background: ${background}; }

.card {
  position: relative;
  width: ${width}px;
  height: ${height}px;
  color: ${text};
  font-family: ${fontStacks[look.font]};
  background: ${background};
  animation: card-out ${CLOSING_FADE_S}s ease-in forwards;
  animation-delay: ${seconds(Math.max(0, input.lengthS - CLOSING_FADE_S))}s;
}

.background { position: absolute; inset: 0; width: ${width}px; height: ${height}px; object-fit: cover; }

.scrim {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, ${rgba(background, 0.86)} 0%, ${rgba(background, 0.4)} 28%, ${rgba(background, 0.4)} 55%, ${rgba(background, 0.84)} 100%);
}

.accent-bar {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: ${px(short * 0.022)}px;
  background: ${accent};
  transform-origin: left center;
  transform: scaleX(0);
  animation: bar-in 0.9s cubic-bezier(0.22, 1, 0.36, 1) 0.1s forwards;
}

.header {
  position: absolute;
  top: ${px(height * 0.046)}px;
  left: ${pad}px;
  right: ${pad}px;
  display: flex;
  flex-direction: column;
  gap: ${px(short * 0.018)}px;
  opacity: 0;
  animation: fade-in 0.6s ease-out 0.3s forwards;
}

.disclosure { font-size: ${px(short * 0.028)}px; line-height: 1.3; opacity: 0.72; }

.title { font-size: ${px(short * 0.044)}px; font-weight: 700; line-height: 1.15; opacity: 0.85; overflow-wrap: break-word; }

.stage { position: absolute; top: ${px(height * box.top)}px; left: ${pad}px; right: ${pad}px; height: ${px(height * box.height)}px; }

.scene {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  font-size: ${px(short * sceneTextShare[look.textSize])}px;
  font-weight: 800;
  line-height: 1.05;
  letter-spacing: -0.02em;
  overflow-wrap: break-word;
  text-shadow: 0 4px 28px ${rgba(background, 0.75)};
  opacity: 0;
  animation-name: scene-show;
  animation-timing-function: cubic-bezier(0.22, 1, 0.36, 1);
  animation-fill-mode: both;
}

.scene:empty { display: none; }

${sceneRules}

@keyframes scene-show { ${sceneKeyframes[look.textAnimation]} }
@keyframes bar-in { to { transform: scaleX(1); } }
@keyframes fade-in { to { opacity: 1; } }
@keyframes card-out { to { opacity: 0; } }
`;
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function clip(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

function px(value: number): number {
  return Math.round(value);
}

function seconds(value: number): string {
  return Number.isFinite(value) ? String(Math.round(value * 1000) / 1000) : '0';
}

/** `hex` is a schema-checked #rrggbb color. */
function rgba(hex: string, alpha: number): string {
  const channel = (offset: number): number => Number.parseInt(hex.slice(offset, offset + 2), 16);
  return `rgba(${channel(1)}, ${channel(3)}, ${channel(5)}, ${alpha})`;
}
