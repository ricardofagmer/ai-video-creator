import { randomBytes } from 'node:crypto';
import { type Dirent } from 'node:fs';
import { mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { writeJsonAtomic } from '../../run-files/atomic-write';
import { RunFileWriteError, hasErrorCode } from '../../run-files/errors';
import { readOptionalJsonFile, type OptionalFile } from '../../run-files/read';
import { BRIEFING_FOLDER_NAME, BriefingJobFileSchema, BriefingJobIdSchema, type BriefingJobFile, type BriefingJobId } from '../briefing';

/** Job folders hold page-derived text; only the owner's account reads them. */
const BRIEFING_FOLDER_MODE = 0o700;
const JOB_FILE_NAME = 'job.json';
const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

export function newBriefingJobId(): BriefingJobId {
  const bytes = randomBytes(20);
  let suffix = '';
  for (const byte of bytes) suffix += ID_ALPHABET[byte % ID_ALPHABET.length];
  return BriefingJobIdSchema.parse(`brf_${suffix}`);
}

export function briefingsRoot(dataHomeRoot: string): string {
  return join(dataHomeRoot, BRIEFING_FOLDER_NAME);
}

/** `<data home>/briefings/<jobId>/job.json`; the id is re-validated so it is always one segment. */
function jobFilePath(dataHomeRoot: string, jobId: BriefingJobId): string {
  return join(briefingsRoot(dataHomeRoot), BriefingJobIdSchema.parse(jobId), JOB_FILE_NAME);
}

export async function readBriefingJob(dataHomeRoot: string, jobId: BriefingJobId): Promise<OptionalFile<BriefingJobFile>> {
  return readOptionalJsonFile(jobFilePath(dataHomeRoot, jobId), BriefingJobFileSchema);
}

/** Writes `job.json` atomically, creating the job folder (mode 0700) when missing. */
export async function writeBriefingJob(dataHomeRoot: string, file: BriefingJobFile): Promise<void> {
  const filePath = jobFilePath(dataHomeRoot, file.jobId);
  const directory = join(briefingsRoot(dataHomeRoot), file.jobId);
  try {
    await mkdir(directory, { recursive: true, mode: BRIEFING_FOLDER_MODE });
  } catch (error) {
    throw new RunFileWriteError(directory, { cause: error });
  }
  await writeJsonAtomic(filePath, BriefingJobFileSchema, BriefingJobFileSchema.parse(file));
}

/** Every readable job, oldest request first; folders that are not job ids or hold a bad file are skipped. */
export async function listBriefingJobs(dataHomeRoot: string): Promise<BriefingJobFile[]> {
  let entries: Dirent[];
  try {
    entries = await readdir(briefingsRoot(dataHomeRoot), { withFileTypes: true });
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT')) return [];
    throw error;
  }
  const jobs: BriefingJobFile[] = [];
  for (const entry of entries) {
    const parsedId = BriefingJobIdSchema.safeParse(entry.name);
    if (!entry.isDirectory() || !parsedId.success) continue;
    try {
      const job = await readBriefingJob(dataHomeRoot, parsedId.data);
      if (job.status === 'present') jobs.push(job.value);
    } catch {
      // A half-written or foreign file is not a job; the folder stays for the owner to inspect.
    }
  }
  return jobs.sort((left, right) => left.requestedAt.localeCompare(right.requestedAt));
}
