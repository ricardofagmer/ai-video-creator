import { type AssetKind, type AssetStatus, type Sensitivity } from '../catalog/asset-kind';
import { type CompositionConflict, type SingleSlotKind } from '../recipes/composition-rules';
import { resolveOrder, rolesFrom, singleUseRoles, type OrderConflict, type OrderExclusion, type OrderRole, type OrderRoleChoices } from './video-order';

/**
 * The order as screens hold it (cart, checkout, wizard): rows with their default role, plus the
 * owner's role choices. Every routing answer a screen shows comes from here, which calls
 * `resolveOrder` (ADR 0013 phase 2); screens never test status or sensitivity themselves.
 */

/** One picked version as a screen keeps it; `role` is the version's default role, set when it was added. */
export interface OrderListItem {
  ref: string;
  kind: AssetKind;
  status: AssetStatus;
  sensitivity: Sensitivity;
  /** The page link of a website reference. */
  siteUrl?: string;
  /** A voice model. */
  voice?: boolean;
  role?: OrderRole;
}

/** The default role of a row; rows saved before roles were kept fall back on their kind. */
export function defaultRoleOf(item: OrderListItem): OrderRole {
  if (item.role !== undefined) return item.role;
  switch (item.kind) {
    case 'ai-model':
      return item.voice === true ? 'voice' : 'model';
    case 'reference':
      return item.siteUrl === undefined ? 'style-reference' : 'site';
    case 'image':
      return 'visual';
    case 'sfx':
      return 'sound';
    default:
      return item.kind;
  }
}

/** The roles the owner may give this row, the default first. */
export function rolesOfItem(item: OrderListItem): readonly OrderRole[] {
  return rolesFrom(defaultRoleOf(item));
}

/** The row's role: the owner's choice when the row allows it, else its default. */
export function roleOfItem(item: OrderListItem, choices: OrderRoleChoices = {}): OrderRole {
  const chosen = choices[item.ref];
  return chosen !== undefined && rolesOfItem(item).includes(chosen) ? chosen : defaultRoleOf(item);
}

export type SingleUseRole = 'template' | 'voice' | 'brand-kit' | 'music';

export interface OrderRouting {
  /** Each included row with its role, in order. */
  included: { ref: string; role: OrderRole }[];
  /** Rows left out, with the reason. */
  excluded: { ref: string; reason: OrderExclusion }[];
  /** Single-use roles held more than once: the order cannot become a video until one is removed. */
  conflicts: OrderConflict[];
  /** Single-use roles held by exactly one active row: the recipe pins them. */
  pins: Partial<Record<SingleUseRole, string>>;
  /** Included rows not pinned: the run takes them as references, each still required (D7). */
  references: string[];
  /** Included rows that may ride as run references at all (every one but a biometric voice). */
  referenceable: string[];
}

const BIOMETRIC: OrderExclusion = 'biometric';

function isSingleUse(role: OrderRole): role is SingleUseRole {
  return singleUseRoles.includes(role);
}

/** Where every row goes, by the one rule of `resolveOrder`. */
export function routeOrder(items: readonly OrderListItem[], choices: OrderRoleChoices = {}): OrderRouting {
  const resolved = resolveOrder(items.map((item) => ({ ...item, role: roleOfItem(item, choices) })));
  const included = resolved.items.flatMap((entry) => (entry.status === 'included' ? [entry.item] : []));
  const excluded = resolved.items.flatMap((entry) => (entry.status === 'excluded' ? [{ ref: entry.item.ref, reason: entry.reason }] : []));
  const pins: Partial<Record<SingleUseRole, string>> = {};
  for (const role of singleUseRoles) {
    if (!isSingleUse(role)) continue;
    const holders = included.filter((item) => item.role === role);
    const only = holders.length === 1 ? holders[0] : undefined;
    // A draft version cannot be pinned in a saved recipe; it still enters the order as a reference.
    if (only !== undefined && only.status === 'active') pins[role] = only.ref;
  }
  const pinned = new Set(Object.values(pins));
  // A biometric voice reaches the run only as the voice pin: its bytes never ride as a reference.
  const unpinnedBiometric = included.filter((item) => item.sensitivity === 'biometric' && !pinned.has(item.ref));
  const kept = included.filter((item) => !unpinnedBiometric.includes(item));
  return {
    included: kept.map((item) => ({ ref: item.ref, role: item.role })),
    excluded: [...excluded, ...unpinnedBiometric.map((item) => ({ ref: item.ref, reason: BIOMETRIC }))],
    conflicts: resolved.conflicts,
    pins,
    references: kept.filter((item) => !pinned.has(item.ref)).map((item) => item.ref),
    referenceable: kept.filter((item) => item.sensitivity !== 'biometric').map((item) => item.ref),
  };
}

const kindOfSingleUseRole: Readonly<Record<SingleUseRole, SingleSlotKind>> = {
  template: 'template',
  voice: 'ai-model',
  'brand-kit': 'brand-kit',
  music: 'music',
};

/** The order's conflicts in the shape the conflict list of every screen shows. */
export function orderCompositionConflicts(conflicts: readonly OrderConflict[]): CompositionConflict[] {
  return conflicts.flatMap((conflict) =>
    isSingleUse(conflict.role) ? [{ rule: 'duplicate-kind', kind: kindOfSingleUseRole[conflict.role], refs: conflict.refs }] : [],
  );
}
