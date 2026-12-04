import { useCallback } from "react";
import { listBestsellers, listProducts } from "./catalog-api";
import { ProductGrid } from "./product-card";
import { RequestError } from "./request-error";
import { useResource } from "./resource";

/** Shows the storefront introduction and the selection supplied by the Go API. */
export function Home() {
  const { resource, retry } = useResource(listBestsellers);

  return (
    <>
      <section className="hero">
        <div className="hero-content">
          <h1>Find your next game.</h1>
          <p>Discover PC games and compare offers from different sellers.</p>
          <a className="button button-primary" href="/store">
            Browse games <span aria-hidden="true">→</span>
          </a>
        </div>
      </section>
      <section className="featured" aria-labelledby="featured-title">
        <div className="section-heading">
          <h2 id="featured-title">Bestsellers</h2>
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
            <ProductGrid products={resource.data} nested />
          ) : (
            <p role="status">No bestsellers yet.</p>
          ))}
      </section>
    </>
  );
}

/** Shows the catalog or the results for the current search query. */
export function Catalog({ query }: { query: string }) {
  const load = useCallback(
    (signal: AbortSignal) => listProducts(signal, query),
    [query],
  );
  const { resource, retry } = useResource(load);

  return (
    <section aria-labelledby="catalog-title">
      <div className="route-heading">
        <h1 id="catalog-title">{query ? "Search results" : "Game catalog"}</h1>
        {query && <p>Results for “{query}”</p>}
      </div>
      {resource.status === "loading" && <p role="status">Loading products…</p>}
      {resource.status === "unavailable" && (
        <RequestError
          message="Could not load products. Refresh to try again."
          retry={retry}
        />
      )}
      {resource.status === "ready" &&
        (resource.data.length ? (
          <>
            <p className="result-count" role="status">
              {resource.data.length}{" "}
              {resource.data.length === 1 ? "game" : "games"}
            </p>
            <ProductGrid products={resource.data} />
          </>
        ) : (
          <div className="notice">
            <p role="status">
              {query ? "No games match this search." : "No products yet."}
            </p>
            {query && (
              <a className="text-link" href="/store">
                View all games
              </a>
            )}
          </div>
        ))}
    </section>
  );
}
