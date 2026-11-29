import { join } from 'node:path';
import { Injectable } from '@nestjs/common';
import { DataHome } from '@studio/core/paths';
import { ActiveOrderSchema, emptyActiveOrder, type ActiveOrder, type SaveActiveOrderRequest } from '@studio/shared/orders';
import { readOptionalJsonFile, writeJsonAtomic } from '@studio/shared/run-files';

/** `<data home>/orders/active.json`, written atomically by the api only (ADR 0013 phase 1). */
export const ACTIVE_ORDER_FILE = join('orders', 'active.json');

/**
 * The studio's one active video order. The api is its only writer; a missing file is the empty
 * order. A file that no longer validates reads as empty instead of breaking the catalog screens,
 * and the next save replaces it.
 */
@Injectable()
export class ActiveOrderStore {
  constructor(private readonly dataHome: DataHome) {}

  private path(): string {
    return join(this.dataHome.root, ACTIVE_ORDER_FILE);
  }

  async read(): Promise<ActiveOrder> {
    try {
      const file = await readOptionalJsonFile(this.path(), ActiveOrderSchema);
      return file.status === 'present' ? file.value : emptyActiveOrder;
    } catch {
      return emptyActiveOrder;
    }
  }

  async save(order: SaveActiveOrderRequest, now: Date): Promise<ActiveOrder> {
    const saved: ActiveOrder = { format: 1, ...order, updatedAt: now.toISOString() };
    await writeJsonAtomic(this.path(), ActiveOrderSchema, saved);
    return saved;
  }
}
