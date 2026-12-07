import { useCallback, type FormEvent } from "react";
import {
  catalogSortOptions,
  catalogUrl,
  getHomepageBanner,
  listBestsellers,
  listHomepageDeals,
  listProducts,
  readCatalogFilters,
  type ProductPage,
} from "./catalog-api";
import { ActiveCatalogFilters, CatalogFilterPanel } from "./catalog-filters";
import { ProductGrid } from "./product-card";
import { RequestError } from "./request-error";
import { useResource } from "./resource";

const defaultCatalogPageSize = "9";

/** Displays the active campaign, bestsellers, and deals. */
export function Home() {
  const banner = useResource(getHomepageBanner);
  const { resource, retry } = useResource(listBestsellers);
  const deals = useResource(listHomepageDeals);
  const campaign =
    banner.resource.status === "ready" ? banner.resource.data : null;
  const FeaturedHeading = campaign ? "h2" : "h1";

  return (
    <>
      {banner.resource.status === "loading" && (
        <p role="status">Loading banner…</p>
      )}
      {banner.resource.status === "unavailable" && (
        <RequestError message="Could not load banner." retry={banner.retry} />
      )}
      {campaign && (
        <section className="hero" aria-labelledby="homepage-banner-title">
          <img className="hero-image" src={campaign.imageUrl} alt="" />
          <div className="hero-content">
            <h1 id="homepage-banner-title">{campaign.headline}</h1>
            <p>{campaign.body}</p>
            <a className="button button-primary" href={campaign.ctaHref}>
              {campaign.ctaLabel} <span aria-hidden="true">→</span>
            </a>
          </div>
        </section>
      )}
      <section className="featured" aria-labelledby="featured-title">
        <div className="section-heading">
          <FeaturedHeading id="featured-title">Bestsellers</FeaturedHeading>
          <a className="text-link" href="/store">
            View catalog <span aria-hidden="true">→</span>
          </a>
        </div>
        {resource.status === "loading" && <p role="status">Loading games…</p>}
        {resource.status === "unavailable" && (
          <RequestError message="Could not load bestsellers." retry={retry} />
        )}
        {resource.status === "ready" &&
          (resource.data.length ? (
            <ProductGrid products={resource.data} nested={Boolean(campaign)} />
          ) : (
            <p role="status">No bestsellers yet.</p>
          ))}
      </section>
      <section className="featured" aria-labelledby="deals-title">
        <div className="section-heading">
          <h2 id="deals-title">Deals</h2>
        </div>
        {deals.resource.status === "loading" && (
          <p role="status">Loading deals…</p>
        )}
        {deals.resource.status === "unavailable" && (
          <RequestError message="Could not load deals." retry={deals.retry} />
        )}
        {deals.resource.status === "ready" &&
          (deals.resource.data.length ? (
            <ProductGrid products={deals.resource.data} nested />
          ) : (
            <p role="status">No deals yet.</p>
          ))}
      </section>
    </>
  );
}

/** Shows catalog results with their applied filters and server order. */
export function Catalog({
  path,
  query,
  parameterQuery,
}: {
  path: string;
  query: string;
  parameterQuery: string;
}) {
  const parameters = new URLSearchParams(parameterQuery);
  const filters = readCatalogFilters(parameters);
  const hasFilters = filters.size > 0;
  const sort = parameters.get("sort") ?? "";
  const pageSize = parameters.get("pageSize") ?? "";
  const load = useCallback(
    (signal: AbortSignal) => {
      const request = new URLSearchParams(parameterQuery);
      request.set(
        "pageSize",
        request.get("pageSize") ?? defaultCatalogPageSize,
      );
      return listProducts(signal, query, request);
    },
    [query, parameterQuery],
  );
  const { resource, retry } = useResource(load);
  const result = resource.status === "ready" ? resource.data : null;

  function pageHref(page: number) {
    const next = new URLSearchParams(parameters);
    next.set("page", String(page));
    return catalogUrl(path, query, next);
  }

  function applySort(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const next = new URLSearchParams(parameters);
    next.set("sort", String(new FormData(form).get("sort")));
    next.delete("page");
    // Keep the old selection if the browser restores this page from history.
    form.reset();
    window.location.assign(catalogUrl(path, query, next));
  }

  return (
    <section aria-labelledby="catalog-title">
      <div className="route-heading catalog-heading">
        <div>
          <h1 id="catalog-title">
            {query ? "Search results" : "Game catalog"}
          </h1>
          {query && <p>Results for “{query}”</p>}
        </div>
        <form className="catalog-sort" onSubmit={applySort}>
          <label htmlFor="catalog-sort">Sort by</label>
          <span className="catalog-sort-select">
            <select id="catalog-sort" name="sort" defaultValue={sort}>
              {catalogSortOptions.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </span>
          <button type="submit" className="button button-secondary">
            Apply sort
          </button>
        </form>
      </div>
      <div className="catalog-summary">
        {result && result.items.length > 0 && (
          <p className="result-count" role="status">
            {result.total} {result.total === 1 ? "game" : "games"}
          </p>
        )}
        {hasFilters && (
          <ActiveCatalogFilters
            filters={filters}
            clearHref={catalogUrl(
              path,
              query,
              new URLSearchParams({ sort, pageSize }),
            )}
          />
        )}
      </div>
      <div className="catalog-layout">
        <CatalogFilterPanel
          path={path}
          query={query}
          filters={filters}
          sort={sort}
          pageSize={pageSize}
        />
        <div>
          {resource.status === "loading" && (
            <p role="status">Loading products…</p>
          )}
          {resource.status === "unavailable" && (
            <RequestError
              message="Could not load products. Refresh to try again."
              retry={retry}
            />
          )}
          {result && (
            <CatalogResults
              result={result}
              hasFilters={hasFilters}
              query={query}
              pageHref={pageHref}
            />
          )}
        </div>
      </div>
    </section>
  );
}

/** Shows catalog products, pagination, and empty results. */
function CatalogResults({
  result,
  hasFilters,
  query,
  pageHref,
}: {
  result: ProductPage;
  hasFilters: boolean;
  query: string;
  pageHref: (page: number) => string;
}) {
  if (!result.items.length) {
    const missingPage = result.total > 0;
    return (
      <div className="notice">
        <p role="status">
          {missingPage
            ? "This page has no games."
            : hasFilters
              ? "No games match these filters."
              : query
                ? "No games match this search."
                : "No products yet."}
        </p>
        {missingPage ? (
          <a className="text-link" href={pageHref(1)}>
            Go to first page
          </a>
        ) : (
          query && (
            <a className="text-link" href="/store">
              View all games
            </a>
          )
        )}
      </div>
    );
  }

  return (
    <>
      <ProductGrid products={result.items} />
      {result.totalPages > 1 && (
        <nav className="catalog-pagination" aria-label="Catalog pagination">
          {result.page > 1 && (
            <a
              className="button button-secondary"
              href={pageHref(result.page - 1)}
            >
              Previous page
            </a>
          )}
          <span aria-current="page">
            Page {result.page} of {result.totalPages}
          </span>
          {result.page < result.totalPages && (
            <a
              className="button button-secondary"
              href={pageHref(result.page + 1)}
            >
              Next page
            </a>
          )}
        </nav>
      )}
    </>
  );
}
