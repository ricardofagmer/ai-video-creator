import { writeFile } from 'node:fs/promises';
import { PlaywrightRecorder } from '@ace/toolbox/dist/providers/media/playwright-capture';
import { type z } from 'zod';
import {
  type LiveCaptureRequestSchema,
  type PageTextRequestSchema,
} from '../tool-runner.protocol';
import { withGuardedPage } from './guarded-page';

type LiveCaptureRequest = z.infer<typeof LiveCaptureRequestSchema>;
type PageTextRequest = z.infer<typeof PageTextRequestSchema>;

/** Live capture of the brief's page through the toolbox recorder, allowlisted to its own host. */
export async function liveCapture(request: LiveCaptureRequest): Promise<{ durationS: number }> {
  const url = new URL(request.url);
  const recorder = new PlaywrightRecorder();
  try {
    const capture = await recorder.record({ url, durationS: request.durationS, allowedHosts: [url.hostname.toLowerCase()], viewport: request.viewport });
    await writeFile(request.output, capture.bytes);
    return { durationS: request.durationS };
  } finally {
    await recorder.close();
  }
}

/** Visible text of the brief's page, read under the host guard of `withGuardedPage`. */
export async function pageText(request: PageTextRequest): Promise<{ title: string; text: string; truncated: boolean; httpStatus: number | null }> {
  return withGuardedPage(request.url, async (page, httpStatus) => {
    const title = (await page.title()).slice(0, 500);
    const text = (await page.innerText('body')).replace(/\s+/g, ' ').trim();
    return { title, text: text.slice(0, request.maxChars), truncated: text.length > request.maxChars, httpStatus };
  });
}
