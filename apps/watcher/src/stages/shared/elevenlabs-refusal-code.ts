import { Logger } from '@nestjs/common';

/** Statuses on which ElevenLabs names why it refused (`quota_exceeded`, `invalid_api_key`, ...). */
const REFUSAL_STATUSES: ReadonlySet<number> = new Set([401, 403]);
/** The refusal JSON is a few hundred bytes; anything larger is not a refusal body. */
const MAX_REFUSAL_BYTES = 4096;
/** Only a short snake_case code leaves this module, never free text from the body. */
const REFUSAL_CODE = /^[a-z_]{1,40}$/;

const logger = new Logger('ElevenLabsRefusal');

/**
 * Reads ElevenLabs' refusal code (`detail.status`) from a 4xx response. Only a 401/403 code is
 * returned, so a spent quota is not reported as a bad key and other statuses classify as before.
 * Every 4xx logs its status and code (`voice_not_found`, `payment_required`, ...) so a
 * `rejected-request` can be traced to its cause. Reads at most 4 KB; the body itself is never
 * logged, stored or returned. A larger or malformed body, or a code of another shape, yields a
 * null code. The body is always consumed or cancelled.
 */
export async function elevenLabsRefusalCode(response: Response): Promise<string | null> {
  if (response.status < 400 || response.status > 499) {
    await response.body?.cancel();
    return null;
  }
  const text = await boundedText(response);
  const code = text === null ? null : refusalCodeOf(text);
  logger.warn({ event: 'elevenlabs.refused', status: response.status, code });
  return REFUSAL_STATUSES.has(response.status) ? code : null;
}

async function boundedText(response: Response): Promise<string | null> {
  const reader = response.body?.getReader();
  if (reader === undefined) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_REFUSAL_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

function refusalCodeOf(text: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
  if (typeof parsed !== 'object' || parsed === null || !('detail' in parsed)) return null;
  const { detail } = parsed;
  if (typeof detail !== 'object' || detail === null || !('status' in detail) || typeof detail.status !== 'string') return null;
  return REFUSAL_CODE.test(detail.status) ? detail.status : null;
}
