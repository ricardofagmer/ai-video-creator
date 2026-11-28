import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { DataHome } from '@studio/core/paths';
import {
  BRIEFING_OPEN_JOBS_MAX,
  BriefingJobParamsSchema,
  RequestBriefingRequestSchema,
  briefingViewOf,
  isOpenBriefingStatus,
  publicUrlProblem,
  type BriefingJobFile,
  type BriefingView,
  type RequestBriefingRequest,
} from '@studio/shared/briefings';
import { listBriefingJobs, newBriefingJobId, readBriefingJob, resolvesToPublicAddresses, writeBriefingJob } from '@studio/shared/briefings/files';
import { type z } from 'zod';
import { ApiError } from '../platform/api.errors';
import { ZodValidationPipe } from '../platform/zod-validation.pipe';

type BriefingJobParams = z.output<typeof BriefingJobParamsSchema>;

/** The address is not a public https page (scheme, port, credentials, IP literal, local name or private DNS). */
class BriefingUrlRefusedError extends ApiError {
  readonly statusCode = 422;
  readonly code = 'validation';

  constructor() {
    super('The source address is not a public https page');
    this.name = 'BriefingUrlRefusedError';
  }
}

class BriefingQueueFullError extends ApiError {
  readonly statusCode = 409;
  readonly code = 'conflict';

  constructor() {
    super('Too many briefings are open; wait for one to end');
    this.name = 'BriefingQueueFullError';
  }
}

class BriefingNotFoundError extends ApiError {
  readonly statusCode = 404;
  readonly code = 'not_found';

  constructor() {
    super('No briefing with this id');
    this.name = 'BriefingNotFoundError';
  }
}

/**
 * URL briefings of "Criar vídeo". The api checks the address (shape and DNS to public addresses
 * only) and writes the `requested` job; the watcher re-checks it, reads the page or repository and
 * runs the model. The api never fetches the URL. Both routes sit behind the global session guard;
 * the POST also behind the `Origin` allowlist. Nothing here logs the URL.
 */
@Controller('briefings')
export class BriefingsController {
  constructor(@Inject(DataHome) private readonly dataHome: DataHome) {}

  /** 202 with the job; 422 refused address; 409 when `BRIEFING_OPEN_JOBS_MAX` jobs are open. */
  @Post()
  @HttpCode(202)
  async request(@Body(new ZodValidationPipe(RequestBriefingRequestSchema)) body: RequestBriefingRequest): Promise<BriefingView> {
    if (publicUrlProblem(body.sourceUrl) !== null) throw new BriefingUrlRefusedError();
    if (!(await resolvesToPublicAddresses(new URL(body.sourceUrl).hostname))) throw new BriefingUrlRefusedError();
    const open = (await listBriefingJobs(this.dataHome.root)).filter((job) => isOpenBriefingStatus(job.status));
    if (open.length >= BRIEFING_OPEN_JOBS_MAX) throw new BriefingQueueFullError();
    const job: BriefingJobFile = {
      format: 1,
      jobId: newBriefingJobId(),
      sourceUrl: new URL(body.sourceUrl).toString(),
      language: body.language,
      status: 'requested',
      requestedAt: new Date().toISOString(),
      claim: null,
      endedAt: null,
      sourceKind: null,
      briefing: null,
      mode: null,
      failure: null,
      usd: 0,
    };
    await writeBriefingJob(this.dataHome.root, job);
    return briefingViewOf(job);
  }

  @Get(':jobId')
  async get(@Param(new ZodValidationPipe(BriefingJobParamsSchema)) params: BriefingJobParams): Promise<BriefingView> {
    const job = await readBriefingJob(this.dataHome.root, params.jobId);
    if (job.status === 'absent') throw new BriefingNotFoundError();
    return briefingViewOf(job.value);
  }
}
