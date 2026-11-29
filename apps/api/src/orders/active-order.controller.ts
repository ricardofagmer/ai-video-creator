import { Body, Controller, Get, Put } from '@nestjs/common';
import { SaveActiveOrderRequestSchema, type ActiveOrder, type SaveActiveOrderRequest } from '@studio/shared/orders';
import { apiRouteSegments } from '@studio/shared/api';
import { ZodValidationPipe } from '../platform/zod-validation.pipe';
import { ActiveOrderStore } from './active-order.store';

/**
 * `GET` and `PUT /orders/active` (ADR 0013 phase 1). Behind the global session guard; the PUT also
 * passes the `Origin` allowlist of `HostOriginMiddleware`. The body is the whole order (at most 50
 * items, the checkout texts), checked at the boundary; nothing of it reaches a log.
 */
@Controller(apiRouteSegments.activeOrder)
export class ActiveOrderController {
  constructor(private readonly store: ActiveOrderStore) {}

  @Get()
  read(): Promise<ActiveOrder> {
    return this.store.read();
  }

  @Put()
  save(@Body(new ZodValidationPipe(SaveActiveOrderRequestSchema)) body: SaveActiveOrderRequest): Promise<ActiveOrder> {
    return this.store.save(body, new Date());
  }
}
