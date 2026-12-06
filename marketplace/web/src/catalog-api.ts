/** A product summary returned by the marketplace catalog API. */
export interface Product {
  id: number;
  slug: string;
  title: string;
  platform: string;
  region: string;
  coverUrl?: string;
  minPriceCents: number | null;
}

/** The active campaign returned for the homepage banner. */
export interface HomepageBanner {
  headline: string;
  body: string;
  imageUrl: string;
  ctaLabel: string;
  ctaHref: string;
}

/** A selectable listing from one seller, priced in euro cents. */
export interface Offer {
  id: number;
  sellerId: number;
  sellerName: string;
  priceCents: number;
  available: boolean;
}

/** Details and offers for a single product. */
export interface ProductDetail extends Product {
  description: string;
  offers: Offer[];
}

/** The product filters accepted by the public catalog API. */
export const catalogFilterNames = [
  "platform",
  "region",
  "minPriceCents",
  "maxPriceCents",
] as const;

/** Picks supported filters for the catalog, search form, and API. */
export function readCatalogFilters(source: URLSearchParams): URLSearchParams {
  const filters = new URLSearchParams();
  for (const name of catalogFilterNames) {
    const value = source.get(name);
    if (value) filters.set(name, value);
  }
  return filters;
}

/** The sort modes accepted by the API and their storefront labels. */
export const catalogSortOptions = [
  ["", "Default order"],
  ["relevance", "Relevance"],
  ["popular", "Popularity"],
  ["price_asc", "Price low to high"],
  ["price_desc", "Price high to low"],
] as const;

/** Picks supported filters and a recognized sort order from the URL. */
export function readCatalogParameters(
  source: URLSearchParams,
): URLSearchParams {
  const parameters = readCatalogFilters(source);
  const sort = source.get("sort");
  if (sort && catalogSortOptions.some(([mode]) => mode === sort)) {
    parameters.set("sort", sort);
  }
  return parameters;
}

/** Builds a catalog or API link with the supplied title, filters, and sort. */
export function catalogUrl(
  path: string,
  query: string,
  options = new URLSearchParams(),
): string {
  const parameters = readCatalogParameters(options);
  if (query) parameters.set("q", query);
  const search = parameters.toString();
  return search ? `${path}?${search}` : path;
}

/** Reads the catalog using the current title, filters, and sort order. */
export function listProducts(
  signal: AbortSignal,
  query = "",
  options = new URLSearchParams(),
): Promise<Product[]> {
  return readProducts(catalogUrl("/api/v1/products", query, options), signal);
}

/** Reads the active campaign or null when the banner is inactive. */
export async function getHomepageBanner(
  signal: AbortSignal,
): Promise<HomepageBanner | null> {
  const page = await readJson<{ item: HomepageBanner | null }>(
    await fetch("/api/v1/home/banner", { signal }),
  );
  const item = page?.item;
  if (item === null) return null;
  if (
    !item ||
    ![
      item.headline,
      item.body,
      item.imageUrl,
      item.ctaLabel,
      item.ctaHref,
    ].every((value) => typeof value === "string")
  ) {
    throw new Error("Homepage banner response contains an invalid campaign.");
  }
  return item;
}

/** Reads the homepage selection in its configured order. */
export function listBestsellers(signal: AbortSignal): Promise<Product[]> {
  return readProducts("/api/v1/home/bestsellers", signal);
}

/** Reads the live homepage deals in their configured order. */
export function listHomepageDeals(signal: AbortSignal): Promise<Product[]> {
  return readProducts("/api/v1/home/deals", signal);
}

/** Reads one product and returns null for an unknown slug. */
export async function getProduct(
  slug: string,
  signal: AbortSignal,
): Promise<ProductDetail | null> {
  const response = await fetch(`/api/v1/products/${encodeURIComponent(slug)}`, {
    signal,
  });
  if (response.status === 404) {
    return null;
  }
  const product = await readJson<ProductDetail>(response);
  if (!Array.isArray(product?.offers)) {
    throw new Error("Product response is missing its seller offers.");
  }
  return product;
}

/** Reads a list response and returns its product summaries. */
async function readProducts(
  path: string,
  signal: AbortSignal,
): Promise<Product[]> {
  const catalog = await readJson<{ items: Product[] }>(
    await fetch(path, { signal }),
  );
  if (!Array.isArray(catalog?.items)) {
    throw new Error("Catalog response is missing its product list.");
  }
  return catalog.items;
}

/** Parses the JSON body of a successful API response. */
async function readJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new Error(`Catalog request returned HTTP ${response.status}.`);
  }

  return response.json();
}
