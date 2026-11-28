/**
 * Node-only file helpers of URL briefings (`@studio/shared/briefings/files`): the job file under
 * `<data home>/briefings/<jobId>/` and the DNS check of a source host. Browser code imports
 * `@studio/shared/briefings` only.
 */
export { briefingsRoot, listBriefingJobs, newBriefingJobId, readBriefingJob, writeBriefingJob } from './briefing-files';
export { isPublicAddress, resolvesToPublicAddresses } from './public-address';
