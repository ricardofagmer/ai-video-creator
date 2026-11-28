import { z } from 'zod';

/*
 * The look of a video the studio composes itself (no template): the director picks it from the
 * preset's prompts, the brand kit and the site analysis, and the composition stage turns it into
 * a HyperFrames composition in code. Every field is a closed choice or a hex color, so no text the
 * model writes ever reaches the composition's markup or styles as code.
 */

const HexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const LookFontSchema = z.enum(['sans', 'serif', 'mono', 'rounded', 'condensed']);
export type LookFont = z.infer<typeof LookFontSchema>;

export const LookTextPositionSchema = z.enum(['top', 'center', 'bottom']);
export type LookTextPosition = z.infer<typeof LookTextPositionSchema>;

export const LookTextSizeSchema = z.enum(['small', 'medium', 'large']);
export type LookTextSize = z.infer<typeof LookTextSizeSchema>;

export const LookTextAnimationSchema = z.enum(['rise', 'fade', 'pop', 'slide', 'none']);
export type LookTextAnimation = z.infer<typeof LookTextAnimationSchema>;

/** How the run's picture (captures, chosen images) sits behind the text. */
export const LookBackgroundSchema = z.enum(['full', 'dimmed', 'none']);
export type LookBackground = z.infer<typeof LookBackgroundSchema>;

export const CompositionLookSchema = z
  .object({
    palette: z.object({ background: HexColorSchema, text: HexColorSchema, accent: HexColorSchema }).strict(),
    font: LookFontSchema,
    textPosition: LookTextPositionSchema,
    textSize: LookTextSizeSchema,
    textAnimation: LookTextAnimationSchema,
    background: LookBackgroundSchema,
    /** A thin accent bar across the top of the frame. */
    accentBar: z.boolean(),
    /** The script title as a small header for the whole video. */
    showTitle: z.boolean(),
  })
  .strict();
export type CompositionLook = z.infer<typeof CompositionLookSchema>;

/** The look when the director gives none: dark, readable, the picture dimmed behind the text. */
export const DEFAULT_COMPOSITION_LOOK: CompositionLook = {
  palette: { background: '#0b0b0f', text: '#f5f5f7', accent: '#f97316' },
  font: 'sans',
  textPosition: 'center',
  textSize: 'large',
  textAnimation: 'rise',
  background: 'dimmed',
  accentBar: true,
  showTitle: true,
};

/** Camera moves and transitions the studio composition offers the director when no template sets them. */
export const STUDIO_CAMERA_MOVES = ['static', 'slow-zoom-in', 'slow-zoom-out', 'pan-left', 'pan-right'] as const;
export const STUDIO_TRANSITIONS = ['cut', 'fade', 'slide'] as const;
