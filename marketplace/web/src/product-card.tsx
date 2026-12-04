import type { Product } from "./catalog-api";

const euros = new Intl.NumberFormat("en-IE", {
  style: "currency",
  currency: "EUR",
});

const coverPositions = new Map([
  ["lunar-circuit", "0% 0%"],
  ["crystal-harbor", "50% 0%"],
  ["paper-orbit", "100% 0%"],
  ["echo-summit", "0% 100%"],
  ["ember-atlas", "50% 100%"],
  ["tidal-vault", "100% 100%"],
]);

/** Formats an API price, given in euro cents, for the English storefront. */
export function formatPrice(cents: number): string {
  return euros.format(cents / 100);
}

/** Builds the public product route from its API slug. */
export function productLink(slug: string): string {
  return `/products/${encodeURIComponent(slug)}`;
}

/** Shows the product cover or its local artwork when a cover path is missing. */
export function ProductArt({ product }: { product: Product }) {
  const path = product.coverUrl?.replace(/^\/+/, "");
  const source =
    path && !path.includes(":") && !path.includes("\\") ? `/${path}` : null;
  const position = coverPositions.get(product.slug);

  return (
    <div className="product-art" aria-hidden="true">
      {source ? (
        <img src={source} alt="" />
      ) : (
        position && (
          <span
            className="product-art-sheet"
            style={{ backgroundPosition: position }}
          />
        )
      )}
    </div>
  );
}

/** Displays product cards consistently in the homepage and catalog. */
export function ProductGrid({
  products,
  nested = false,
}: {
  products: Product[];
  nested?: boolean;
}) {
  const Heading = nested ? "h3" : "h2";
  return (
    <ul className="catalog-grid">
      {products.map((product) => (
        <li key={product.id}>
          <article className="product-summary">
            <ProductArt product={product} />
            <div className="product-summary-body">
              <p className="product-meta">
                <span>{product.platform}</span>
                <span>{product.region}</span>
              </p>
              <Heading>
                <a href={productLink(product.slug)}>{product.title}</a>
              </Heading>
              {product.minPriceCents == null ? (
                <p className="stock-status stock-status-muted">Out of stock</p>
              ) : (
                <p className="card-price">
                  <span>From</span>{" "}
                  <strong>{formatPrice(product.minPriceCents)}</strong>
                </p>
              )}
            </div>
          </article>
        </li>
      ))}
    </ul>
  );
}
