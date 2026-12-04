import { useCallback, useState } from "react";
import type { SavedCartItem } from "./cart";
import { formatPrice } from "./product-card";
import {
  checkout,
  type Account,
  type CartQuote,
  PurchaseApiError,
  quoteCart,
} from "./purchase-api";
import { RequestError } from "./request-error";
import { useResource } from "./resource";

const pendingStorageKey = "keyharbor.checkout.v1";

/** Quotes the cart on the server and commits its successful simulated payment. */
export function CheckoutPage({
  account,
  items,
  onComplete,
}: {
  account: Account;
  items: readonly SavedCartItem[];
  onComplete: (offerIds: readonly number[]) => void;
}) {
  const [pending, setPending] = useState<PendingPurchase | undefined>(() =>
    readPendingPurchase(account.id),
  );
  const load = useCallback(
    (signal: AbortSignal) =>
      pending ? Promise.resolve(pending.quote) : quoteCart(items, signal),
    [items, pending],
  );
  const { resource, retry } = useResource(load);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();

  /** Uses one stable request identifier until this exact quote succeeds or is rejected. */
  async function buy(quote: CartQuote) {
    setBusy(true);
    setFailure(undefined);
    const attempt = pending ?? savePendingPurchase(account.id, quote);
    setPending(attempt);
    try {
      const { orderId } = await checkout(attempt.quote.items, attempt.key);
      clearPendingKey();
      onComplete(attempt.quote.items.map(({ offerId }) => offerId));
      window.location.assign(`/orders/${orderId}`);
    } catch (error) {
      if (
        error instanceof PurchaseApiError &&
        [409, 422].includes(error.status)
      ) {
        clearPendingKey();
        setPending(undefined);
      }
      setFailure(checkoutMessage(error));
      setBusy(false);
    }
  }

  if (!items.length && !pending) {
    return (
      <div className="notice">
        <h1>Checkout</h1>
        <p role="status">Your cart is empty.</p>
        <a className="button button-primary" href="/store">
          Browse games
        </a>
      </div>
    );
  }
  if (resource.status === "loading")
    return <p role="status">Calculating your total…</p>;
  if (resource.status === "unavailable") {
    return (
      <RequestError message="Could not calculate your cart." retry={retry} />
    );
  }

  const unavailable = resource.data.items.some(
    (item) => !item.available || item.priceCents === null,
  );
  return (
    <>
      <div className="route-heading">
        <p className="eyebrow">Simulated payment</p>
        <h1>Checkout</h1>
        <p>No real money or payment details are used.</p>
      </div>
      <div className="cart-layout">
        <ul className="cart-list" aria-label="Cart items">
          {resource.data.items.map((item) => (
            <li className="cart-row" key={item.offerId}>
              <div>
                <h2>{item.title || "Offer unavailable"}</h2>
                <p>{item.sellerName || "This offer no longer exists"}</p>
                <p className="cart-quantity">Quantity {item.quantity}</p>
              </div>
              <strong className="offer-price">
                {item.priceCents === null
                  ? "Unavailable"
                  : formatPrice(item.priceCents)}
              </strong>
            </li>
          ))}
        </ul>
        <aside className="cart-summary" aria-label="Order total">
          <div className="cart-subtotal">
            <h2>Total</h2>
            <strong>{formatPrice(resource.data.totalCents)}</strong>
          </div>
          {unavailable && (
            <p role="alert">Remove unavailable offers before checkout.</p>
          )}
          {failure && <p role="alert">{failure}</p>}
          {failure && (
            <button
              className="button button-secondary"
              type="button"
              onClick={retry}
            >
              Recalculate total
            </button>
          )}
          <button
            className="button button-primary"
            type="button"
            disabled={busy || unavailable}
            onClick={() => void buy(resource.data)}
          >
            {busy ? "Completing purchase…" : "Complete purchase"}
          </button>
        </aside>
      </div>
    </>
  );
}

/** A recoverable purchase keeps the exact payload and key used by its first request. */
interface PendingPurchase {
  accountId: number;
  key: string;
  quote: CartQuote;
}

/** Saves the exact confirmed quote before its request can have an uncertain result. */
function savePendingPurchase(
  accountId: number,
  quote: CartQuote,
): PendingPurchase {
  const pending = { accountId, key: crypto.randomUUID(), quote };
  try {
    sessionStorage.setItem(pendingStorageKey, JSON.stringify(pending));
  } catch {
    // The request can still complete, though a reload cannot safely replay it.
  }
  return pending;
}

/** Restores only a well-formed attempt owned by the active account. */
function readPendingPurchase(accountId: number): PendingPurchase | undefined {
  try {
    const value = JSON.parse(
      sessionStorage.getItem(pendingStorageKey) ?? "null",
    ) as unknown;
    if (!isPendingPurchase(value) || value.accountId !== accountId) {
      sessionStorage.removeItem(pendingStorageKey);
      return undefined;
    }
    return value;
  } catch {
    clearPendingKey();
    return undefined;
  }
}

/** Checks the bounded fields needed to replay an exact checkout request. */
function isPendingPurchase(value: unknown): value is PendingPurchase {
  if (typeof value !== "object" || value === null) return false;
  const pending = value as Partial<PendingPurchase>;
  return (
    Number.isSafeInteger(pending.accountId) &&
    typeof pending.key === "string" &&
    /^[0-9a-f-]{36}$/i.test(pending.key) &&
    isQuote(pending.quote)
  );
}

/** Validates the server quote subset retained in browser session storage. */
function isQuote(value: unknown): value is CartQuote {
  if (typeof value !== "object" || value === null) return false;
  const quote = value as Partial<CartQuote>;
  return (
    quote.currency === "EUR" &&
    Number.isSafeInteger(quote.totalCents) &&
    Array.isArray(quote.items) &&
    quote.items.length > 0 &&
    quote.items.length <= 30 &&
    quote.items.every(
      (item) =>
        typeof item === "object" &&
        item !== null &&
        Number.isSafeInteger((item as { offerId?: unknown }).offerId) &&
        (item as { quantity?: unknown }).quantity === 1 &&
        (item as { available?: unknown }).available === true &&
        Number.isSafeInteger((item as { priceCents?: unknown }).priceCents),
    )
  );
}

/** Removes a finished or definitively rejected purchase attempt. */
function clearPendingKey() {
  try {
    sessionStorage.removeItem(pendingStorageKey);
  } catch {
    // Storage failure must not change the server result shown to the buyer.
  }
}

/** Maps checkout outcomes to a recoverable buyer-facing message. */
function checkoutMessage(error: unknown): string {
  if (!(error instanceof PurchaseApiError)) {
    return "The result is uncertain. Try again to safely resume this purchase.";
  }
  switch (error.code) {
    case "price_changed":
      return "A price changed. Recalculate the total before trying again.";
    case "offer_unavailable":
      return "An offer is no longer available. Review your cart.";
    case "payment_declined":
      return "The simulated payment was declined. Your cart is unchanged.";
    case "idempotency_conflict":
      return "This purchase attempt no longer matches the cart. Recalculate the total.";
    default:
      return error.message;
  }
}
