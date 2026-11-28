import {
  BriefingJobIdSchema,
  BriefingViewSchema,
  RequestBriefingRequestSchema,
  type BriefingView,
  type RequestBriefingRequest,
} from '@studio/shared/briefings';
import { browserTransport, checkedBody, requestJson, type ApiTransport } from '@/lib/api';

/**
 * The URL briefing calls of "Criar vídeo". `request` asks the watcher to read the source address
 * and write a briefing; `get` reads the job until it ends. The api checks the address again and
 * never fetches it itself.
 */
export interface BriefingsApi {
  request(request: RequestBriefingRequest): Promise<BriefingView>;
  get(jobId: string): Promise<BriefingView>;
}

function createBriefingsApi(transport: ApiTransport): BriefingsApi {
  return {
    request: (request) =>
      requestJson(
        transport,
        { method: 'POST', path: '/briefings', body: { kind: 'json', value: checkedBody(RequestBriefingRequestSchema, request) } },
        BriefingViewSchema,
      ),
    get: (jobId) => requestJson(transport, { method: 'GET', path: `/briefings/${BriefingJobIdSchema.parse(jobId)}` }, BriefingViewSchema),
  };
}

/** The briefing client for client components (same-origin BFF). */
export const browserBriefingsApi: BriefingsApi = createBriefingsApi(browserTransport);
