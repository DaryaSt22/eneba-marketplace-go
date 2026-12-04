import type { SavedCartItem } from "./cart";

const legacyStorageKey = "keyharbor.cart.v1";
const offerKeyPrefix = `${legacyStorageKey}.offer.`;

/** Reads the saved cart, including selections from the original storage format. */
export function loadCart(): readonly SavedCartItem[] {
  try {
    // Load the original snapshot before applying independently saved offers.
    const items = new Map<number, SavedCartItem>();
    for (const item of readLegacyItems()) {
      if (!items.has(item.offerId)) {
        items.set(item.offerId, item);
      }
    }

    // Overlay offer-level updates and removals from every tab.
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(offerKeyPrefix)) {
        continue;
      }
      const offerId = Number(key.slice(offerKeyPrefix.length));
      const stored = parseEntry(localStorage.getItem(key));
      if (stored === null) {
        items.delete(offerId);
      } else if (isSavedItem(stored) && stored.offerId === offerId) {
        items.set(offerId, stored);
      }
    }
    return [...items.values()];
  } catch {
    return [];
  }
}

/** Saves one offer independently of the other selections in the cart. */
export function saveCartItem(item: SavedCartItem): boolean {
  try {
    localStorage.setItem(
      `${offerKeyPrefix}${item.offerId}`,
      JSON.stringify(item),
    );
    return true;
  } catch {
    return false;
  }
}

/** Removes one offer and records the removal if the original snapshot still includes it. */
export function removeCartItem(offerId: number): boolean {
  try {
    const key = `${offerKeyPrefix}${offerId}`;
    if (readLegacyItems().some((item) => item.offerId === offerId)) {
      localStorage.setItem(key, "null");
    } else {
      localStorage.removeItem(key);
    }
    return true;
  } catch {
    return false;
  }
}

/** Refreshes the cart after a change from another tab or a return from browser history. */
export function watchCart(refresh: () => void): () => void {
  /** Refreshes after a relevant write, removal, or full storage clear. */
  function onStorage({ key }: StorageEvent) {
    if (
      key === null ||
      key === legacyStorageKey ||
      key.startsWith(offerKeyPrefix)
    ) {
      refresh();
    }
  }

  window.addEventListener("storage", onStorage);
  window.addEventListener("pageshow", refresh);
  refresh();
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("pageshow", refresh);
  };
}

/** Reads valid selections from the original cart snapshot. */
function readLegacyItems(): SavedCartItem[] {
  const stored = parseEntry(localStorage.getItem(legacyStorageKey));
  return Array.isArray(stored) ? stored.filter(isSavedItem) : [];
}

/** Reads one entry without letting malformed JSON hide other saved offers. */
function parseEntry(value: string | null): unknown {
  try {
    return value === null ? undefined : JSON.parse(value);
  } catch {
    return undefined;
  }
}

/** Checks the fields required to read a saved listing from the API. */
function isSavedItem(value: unknown): value is SavedCartItem {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const { offerId, quantity, productSlug } = value as Partial<SavedCartItem>;
  return (
    typeof offerId === "number" &&
    Number.isSafeInteger(offerId) &&
    offerId > 0 &&
    quantity === 1 &&
    typeof productSlug === "string" &&
    productSlug.trim().length > 0
  );
}
