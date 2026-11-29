'use client';

import { Badge, Button, Icon, textLinkClassName, type BadgeTone } from '@studio/ui';
import Link from 'next/link';
import { type ReactElement } from 'react';
import { useWebMessages } from '@/lib/i18n/client';
import { StudioGlyph } from '@/features/common/components/StudioGlyph';
import { type CartGroup, type CartPlacement } from '../cart-bindings';
import { cartKindArtwork } from '../cart-kind-artwork';
import { catalogHrefOf } from '../cart-item';
import { cartActions, type CartItem } from '../cart-store';
import styles from './CartItemTile.module.css';

const toneClasses = {
  sunset: styles.toneSunset,
  flame: styles.toneFlame,
  magenta: styles.toneMagenta,
  violet: styles.toneViolet,
  dusk: styles.toneDusk,
} as const;

const tagTones: Record<CartGroup, BadgeTone> = {
  pin: 'active',
  item: 'info',
  excluded: 'neutral',
};

interface CartItemTileProps {
  item: CartItem;
  placement: CartPlacement | undefined;
  /** Closes the cart when the owner follows the link to the catalog page. */
  onNavigate: () => void;
}

/** One cart item as a compact poster tile: kind, name, its place in the order and the remove button. */
export function CartItemTile({ item, placement, onNavigate }: CartItemTileProps): ReactElement {
  const t = useWebMessages();
  const texts = t.cart;
  const tag = placement?.group ?? null;
  const artwork = cartKindArtwork[item.kind];
  // The tooltip names the role, or why the item is left out.
  const hint = placement === undefined ? '' : placement.group === 'excluded' ? texts.exclusions[placement.reason] : texts.roles[placement.role];
  return (
    <li className={`${styles.tile} ${toneClasses[artwork.tone]}`}>
      <div className={styles.head}>
        <span className={styles.lens} aria-hidden="true">
          <StudioGlyph name={artwork.glyph} className={styles.lensGlyph} />
        </span>
        <span className={`overline ${styles.kind}`}>{t.catalog.kinds[item.kind]}</span>
      </div>
      <Link href={catalogHrefOf(item.ref)} onClick={onNavigate} title={item.name} className={textLinkClassName(styles.name)}>
        {item.name}
      </Link>
      <div className={styles.foot}>
        {tag !== null && (
          <span className={styles.tag} title={hint}>
            <Badge tone={tagTones[tag]} className={styles.tagBadge}>
              {texts.tags[tag]}
            </Badge>
            <span className="visually-hidden">{hint}</span>
          </span>
        )}
        <Button
          variant="ghost"
          size="sm"
          className={styles.remove}
          onClick={() => cartActions.remove(item.ref)}
          aria-label={texts.removeHidden(item.name)}
          title={texts.removeHidden(item.name)}
        >
          <Icon name="trash" size="sm" />
        </Button>
      </div>
    </li>
  );
}
