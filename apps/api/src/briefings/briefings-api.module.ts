import { Module } from '@nestjs/common';
import { PathsModule } from '@studio/core/paths';
import { BriefingsController } from './briefings.controller';

/** URL briefings: the api writes only the `requested` job file; the watcher owns every later state. */
@Module({
  imports: [PathsModule],
  controllers: [BriefingsController],
})
export class BriefingsApiModule {}
