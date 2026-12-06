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

interface ProductList {
  items: Product[];
}

/** One server page and the totals for all matching products. */
export interface ProductPage extends ProductList {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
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

/** Picks supported filters, sorting, and page parameters from the URL. */
export function readCatalogParameters(
  source: URLSearchParams,
): URLSearchParams {
  const parameters = readCatalogFilters(source);
  const sort = source.get("sort");
  if (sort && catalogSortOptions.some(([mode]) => mode === sort)) {
    parameters.set("sort", sort);
  }
  const page = readPageNumber(source.get("page"), 2147483647);
  const pageSize = readPageNumber(source.get("pageSize"), 100);
  if (page > 1) parameters.set("page", String(page));
  if (pageSize > 0) parameters.set("pageSize", String(pageSize));
  return parameters;
}

/** Accepts bounded decimal integers from a shared catalog URL. */
function readPageNumber(raw: string | null, maximum: number): number {
  const text = raw ?? "";
  if (!/^\d+$/.test(text)) return 0;
  const number = Number(text);
  return number <= maximum ? number : 0;
}

/** Builds a catalog or API link from the current search and catalog parameters. */
export function catalogUrl(
  path: string,
  query: string,
  options: URLSearchParams,
): string {
  const parameters = readCatalogParameters(options);
  if (query) parameters.set("q", query);
  const search = parameters.toString();
  return search ? `${path}?${search}` : path;
}

/** Reads a page using the current title, filters, and sort order. */
export async function listProducts(
  signal: AbortSignal,
  query = "",
  options = new URLSearchParams(),
): Promise<ProductPage> {
  const page = await readProductList<ProductPage>(
    catalogUrl("/api/v1/products", query, options),
    signal,
  );
  if (
    ![page.page, page.pageSize].every(
      (value) => Number.isSafeInteger(value) && value > 0,
    ) ||
    ![page.total, page.totalPages].every(
      (value) => Number.isSafeInteger(value) && value >= 0,
    )
  ) {
    throw new Error("Catalog response contains invalid pagination metadata.");
  }
  return page;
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
export async function listBestsellers(signal: AbortSignal): Promise<Product[]> {
  return (await readProductList("/api/v1/home/bestsellers", signal)).items;
}

/** Reads the live homepage deals in their configured order. */
export async function listHomepageDeals(
  signal: AbortSignal,
): Promise<Product[]> {
  return (await readProductList("/api/v1/home/deals", signal)).items;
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

/** Reads a catalog or homepage list and validates its product array. */
async function readProductList<T extends ProductList>(
  path: string,
  signal: AbortSignal,
): Promise<T> {
  const catalog = await readJson<T>(await fetch(path, { signal }));
  if (!Array.isArray(catalog?.items)) {
    throw new Error("Catalog response is missing its product list.");
  }
  return catalog;
}

/** Parses the JSON body of a successful API response. */
async function readJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new Error(`Catalog request returned HTTP ${response.status}.`);
  }

  return response.json();
}
