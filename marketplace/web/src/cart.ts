/** Represents one selected seller offer in the MVP cart. */
export interface CartItem {
  readonly offerId: number;
  readonly quantity: 1;
}

/** Stores the product reference needed to resolve current offer details. */
export interface SavedCartItem extends CartItem {
  readonly productSlug: string;
}

/** Adds one unit of offerId to cart. An already selected offer keeps its position. */
export function addOffer(
  cart: readonly CartItem[],
  offerId: number,
): readonly CartItem[] {
  return addItem(cart, { offerId, quantity: 1 });
}

/** Adds an offer and its product reference for restoring the cart. */
export function addProductOffer(
  cart: readonly SavedCartItem[],
  item: SavedCartItem,
): readonly SavedCartItem[] {
  return addItem(cart, item);
}

/** Appends the item once by offer ID and preserves the original type. */
function addItem<T extends CartItem>(
  cart: readonly T[],
  item: T,
): readonly T[] {
  if (cart.some((selected) => selected.offerId === item.offerId)) {
    return cart;
  }

  return [...cart, item];
}
