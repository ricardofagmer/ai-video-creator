import { Module } from '@nestjs/common';
import { PathsModule } from '@studio/core/paths';
import { ActiveOrderController } from './active-order.controller';
import { ActiveOrderStore } from './active-order.store';

/** The active video order (ADR 0013 phase 1): one JSON file in the data home, api-written. */
@Module({
  imports: [PathsModule],
  controllers: [ActiveOrderController],
  providers: [ActiveOrderStore],
})
export class OrdersApiModule {}
