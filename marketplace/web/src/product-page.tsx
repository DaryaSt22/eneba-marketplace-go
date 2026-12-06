import { useCallback } from "react";
import type { SavedCartItem } from "./cart";
import { getProduct } from "./catalog-api";
import { formatPrice, ProductArt } from "./product-card";
import { RequestError } from "./request-error";
import { useResource } from "./resource";

/** Shows a product and lets the visitor choose a specific seller offer. */
export function ProductPage({
  slug,
  cart,
  onChoose,
}: {
  slug: string;
  cart: readonly SavedCartItem[];
  onChoose: (offerId: number, slug: string, moveFocusToCart: boolean) => void;
}) {
  const load = useCallback(
    (signal: AbortSignal) => getProduct(slug, signal),
    [slug],
  );
  const { resource, retry } = useResource(load);

  if (resource.status === "loading") {
    return <p role="status">Loading product…</p>;
  }
  if (resource.status === "unavailable") {
    return (
      <RequestError message="Could not load this product." retry={retry} />
    );
  }
  const product = resource.data;
  if (!product) {
    return (
      <div className="notice">
        <h1>Game not found</h1>
        <a className="text-link" href="/store">
          Back to catalog
        </a>
      </div>
    );
  }

  return (
    <>
      <a className="text-link back-link" href="/store">
        <span aria-hidden="true">←</span> Catalog
      </a>
      <section className="product-intro" aria-labelledby="product-title">
        <ProductArt product={product} />
        <div className="product-info">
          <p className="product-meta">
            <span>{product.platform}</span>
            <span>{product.region}</span>
          </p>
          <h1 id="product-title">{product.title}</h1>
          <p>{product.description}</p>
          {product.minPriceCents == null ? (
            <p className="stock-status stock-status-muted">Out of stock</p>
          ) : (
            <p className="card-price">
              <span>From</span>{" "}
              <strong>{formatPrice(product.minPriceCents)}</strong>
            </p>
          )}
        </div>
      </section>
      <section className="offer-section" aria-labelledby="offers-title">
        <div className="section-heading">
          <h2 id="offers-title">Seller offers</h2>
        </div>
        {product.offers.length === 0 ? (
          <p role="status">No seller offers yet.</p>
        ) : (
          <ul className="offer-list" aria-label="Seller offers">
            {product.offers.map((offer) => {
              const selected = cart.some((item) => item.offerId === offer.id);
              return (
                <li className="offer-row" key={offer.id}>
                  <div>
                    <h3>{offer.sellerName}</h3>
                    <p
                      className={
                        offer.available
                          ? "stock-status"
                          : "stock-status stock-status-muted"
                      }
                    >
                      {offer.available ? "In stock" : "Out of stock"}
                    </p>
                  </div>
                  <strong className="offer-price">
                    {formatPrice(offer.priceCents)}
                  </strong>
                  <button
                    className="button button-primary"
                    type="button"
                    disabled={selected || !offer.available}
                    onClick={(event) =>
                      onChoose(offer.id, product.slug, event.detail === 0)
                    }
                  >
                    {selected
                      ? "In cart"
                      : offer.available
                        ? "Add to cart"
                        : "Unavailable"}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}
