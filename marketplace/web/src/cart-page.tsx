import { useCallback } from "react";
import type { SavedCartItem } from "./cart";
import { formatPrice, productLink } from "./product-card";
import { quoteCart } from "./purchase-api";
import { RequestError } from "./request-error";
import { useResource } from "./resource";

/** Shows the selected offers with their current seller, price, and availability. */
export function CartPage({
  items,
  onRemove,
}: {
  items: readonly SavedCartItem[];
  onRemove: (offerId: number) => void;
}) {
  const load = useCallback(
    (signal: AbortSignal) => quoteCart(items, signal),
    [items],
  );
  const { resource, retry } = useResource(load);

  if (!items.length) {
    return (
      <>
        <h1 className="page-title">Cart</h1>
        <div className="notice">
          <p role="status">Your cart is empty.</p>
          <a className="button button-primary" href="/store">
            Browse games
          </a>
        </div>
      </>
    );
  }
  if (resource.status === "loading") {
    return (
      <>
        <h1 className="page-title">Cart</h1>
        <p role="status">Loading your cart…</p>
      </>
    );
  }
  if (resource.status === "unavailable") {
    return (
      <>
        <h1 className="page-title">Cart</h1>
        <RequestError message="Could not load cart offers." retry={retry} />
      </>
    );
  }

  // Match each saved ID to the server quote, regardless of response order.
  const lines = items.map((item) => {
    return {
      item,
      quote: resource.data.items.find(
        ({ offerId }) => offerId === item.offerId,
      ),
    };
  });
  const hasUnavailableOffers = lines.some(
    ({ quote }) => !quote?.available || quote.priceCents === null,
  );

  return (
    <>
      <h1 className="page-title">Cart</h1>
      <div className="cart-layout">
        <ul className="cart-list" aria-label="Cart items">
          {lines.map(({ item, quote }) => (
            <li className="cart-row" key={item.offerId}>
              <div>
                <h2>
                  {quote?.title ? (
                    <a
                      href={productLink(quote.productSlug || item.productSlug)}
                    >
                      {quote.title}
                    </a>
                  ) : (
                    "Game unavailable"
                  )}
                </h2>
                {quote?.sellerName ? (
                  <p>{quote.sellerName}</p>
                ) : (
                  <p>Offer unavailable</p>
                )}
                <p className="cart-quantity">
                  Quantity {item.quantity}
                  {quote && !quote.available ? " · Out of stock" : ""}
                </p>
              </div>
              <div className="cart-line-actions">
                {quote?.priceCents !== null &&
                  quote?.priceCents !== undefined && (
                    <strong className="offer-price">
                      {formatPrice(quote.priceCents)}
                    </strong>
                  )}
                <button
                  type="button"
                  className="button button-secondary"
                  aria-label={`Remove ${quote?.title || "unavailable game"}${quote?.sellerName ? ` from ${quote.sellerName}` : ""}`}
                  onClick={() => onRemove(item.offerId)}
                >
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
        <aside className="cart-summary" aria-label="Cart summary">
          <div className="cart-subtotal">
            <h2>Subtotal</h2>
            <strong>{formatPrice(resource.data.totalCents)}</strong>
          </div>
          {hasUnavailableOffers && (
            <p>Subtotal includes available offers only.</p>
          )}
          {hasUnavailableOffers ? (
            <button className="button button-primary" type="button" disabled>
              Checkout
            </button>
          ) : (
            <a className="button button-primary" href="/checkout">
              Checkout
            </a>
          )}
          <a className="button button-primary" href="/store">
            Continue shopping
          </a>
        </aside>
      </div>
    </>
  );
}
