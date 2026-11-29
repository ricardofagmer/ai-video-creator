import { Body, Controller, Get, Put } from '@nestjs/common';
import {
  SaveActiveOrderRequestSchema,
  SaveOrderDraftRequestSchema,
  type ActiveOrder,
  type SaveActiveOrderRequest,
  type SaveOrderDraftRequest,
} from '@studio/shared/orders';
import { apiRouteSegments } from '@studio/shared/api';
import { ZodValidationPipe } from '../platform/zod-validation.pipe';
import { ActiveOrderStore } from './active-order.store';

/**
 * `GET` and `PUT /orders/active`, `PUT /orders/active/draft` (ADR 0013 phase 1). Behind the global
 * session guard; the PUTs also pass the `Origin` allowlist of `HostOriginMiddleware`. The cart PUT
 * carries the items and checkout texts, the draft PUT the wizard's answers; each keeps the other's
 * part. Bodies are checked at the boundary; nothing of them reaches a log.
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

  @Put('draft')
  saveDraft(@Body(new ZodValidationPipe(SaveOrderDraftRequestSchema)) body: SaveOrderDraftRequest): Promise<ActiveOrder> {
    return this.store.saveDraft(body.draft, new Date());
  }
}
