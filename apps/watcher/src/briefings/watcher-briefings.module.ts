import { Module, type DynamicModule } from '@nestjs/common';
import { PathsModule } from '@studio/core/paths';
import { ToolRunner } from '../stages/process/tool-runner.client';
import { STAGE_SETTINGS, type StageSettings } from '../stages/shared/stage-settings';
import { BriefingStep } from './briefing-step';
import { BRIEFING_TOOL_RUNNER, BRIEFINGS_STOP } from './briefings.tokens';

export interface WatcherBriefingsModuleOptions {
  /** The daemon's shutdown signal (`installShutdownSignals`). */
  stop: AbortSignal;
  /**
   * The daemon's `WatcherModule` registration object, imported as-is so the step shares its
   * `STAGE_SETTINGS` and `URL_BRIEFING_WRITER` (core `UrlBriefingWriterService`) instances.
   */
  ports: DynamicModule;
}

/** The watcher's URL briefing step; exports only the step, which the daemon loop calls when idle. */
@Module({})
export class WatcherBriefingsModule {
  static register(options: WatcherBriefingsModuleOptions): DynamicModule {
    return {
      module: WatcherBriefingsModule,
      imports: [options.ports, PathsModule],
      providers: [
        { provide: BRIEFINGS_STOP, useValue: options.stop },
        { provide: BRIEFING_TOOL_RUNNER, useFactory: (settings: StageSettings) => new ToolRunner(settings), inject: [STAGE_SETTINGS] },
        BriefingStep,
      ],
      exports: [BriefingStep],
    };
  }
}
