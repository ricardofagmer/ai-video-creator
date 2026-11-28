/** The daemon's shutdown signal, as seen by the briefing step. */
export const BRIEFINGS_STOP = Symbol('BRIEFINGS_STOP');
/** The `ToolRunner` the step reads pages with, built on the shared stage settings. */
export const BRIEFING_TOOL_RUNNER = Symbol('BRIEFING_TOOL_RUNNER');
/** Core's `UrlBriefingWriterService`, bound by `WatcherPortsModule` under core agents. */
export const URL_BRIEFING_WRITER = Symbol('URL_BRIEFING_WRITER');
