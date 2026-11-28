/** Whole seconds that cover the narration; the picture must not end before the audio. */
export function compositionLengthS(narrationS: number): number {
  return Math.max(1, Math.ceil(narrationS));
}
