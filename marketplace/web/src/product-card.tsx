import demoCoversOne from "./assets/demo-covers-1.jpg";
import demoCoversTwo from "./assets/demo-covers-2.jpg";
import originalCovers from "./assets/game-covers.jpg";
import type { Product } from "./catalog-api";

const euros = new Intl.NumberFormat("en-IE", {
  style: "currency",
  currency: "EUR",
});

const atlases = [
  {
    image: originalCovers,
    rows: 2,
    aspectRatio: "1",
    slugs: [
      "lunar-circuit",
      "crystal-harbor",
      "paper-orbit",
      "echo-summit",
      "ember-atlas",
      "tidal-vault",
    ],
  },
  {
    image: demoCoversOne,
    rows: 3,
    aspectRatio: "3 / 2",
    slugs: [
      "aurora-relay",
      "brass-meridian",
      "canyon-signal",
      "clockwork-fen",
      "copper-dunes",
      "drift-observatory",
      "frostline-courier",
      "glasswood-trail",
      "hollow-voltage",
    ],
  },
  {
    image: demoCoversTwo,
    rows: 3,
    aspectRatio: "3 / 2",
    slugs: [
      "inkstone-isles",
      "lantern-transit",
      "mossbound-ruins",
      "neon-switchyard",
      "quartz-colony",
      "red-mesa-archive",
      "sable-skyway",
      "velvet-monsoon",
      "windmill-protocol",
    ],
  },
];

const coverStyles = new Map(
  atlases.flatMap(({ image, rows, aspectRatio, slugs }) =>
    slugs.map(
      (slug, index) =>
        [
          slug,
          {
            aspectRatio,
            backgroundImage: `url("${image}")`,
            backgroundSize: `300% ${rows * 100}%`,
            backgroundPosition: `${(index % 3) * 50}% ${(Math.floor(index / 3) * 100) / (rows - 1)}%`,
          },
        ] as const,
    ),
  ),
);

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
  const coverStyle = coverStyles.get(product.slug);

  return (
    <div className="product-art" aria-hidden="true">
      {source ? (
        <img src={source} alt="" />
      ) : (
        coverStyle && <span className="product-art-sheet" style={coverStyle} />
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
