import { useState, type FormEvent } from "react";
import { catalogFilterNames, catalogUrl } from "./catalog-api";

const maximumPriceCents = 9223372036854775807n;
const filterLabels = {
  platform: "Platform",
  region: "Region",
  minPriceCents: "Min",
  maxPriceCents: "Max",
};

/** Shows the catalog filters in a desktop panel and a mobile disclosure. */
export function CatalogFilterPanel({
  path,
  query,
  filters,
  sort,
  pageSize,
}: {
  path: string;
  query: string;
  filters: URLSearchParams;
  sort: string;
  pageSize: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState("");
  const priceErrorId = error ? "catalog-price-error" : undefined;

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const minimum = readEuroPrice(String(fields.get("minimum")));
    const maximum = readEuroPrice(String(fields.get("maximum")));
    if (minimum === null || maximum === null) {
      setError("Enter a valid euro price with up to two decimal places.");
      return;
    }
    if (minimum && maximum && BigInt(minimum) > BigInt(maximum)) {
      setError("Minimum price must be no higher than maximum price.");
      return;
    }

    const next = new URLSearchParams({
      platform: String(fields.get("platform")).trim(),
      region: String(fields.get("region")).trim(),
      minPriceCents: minimum,
      maxPriceCents: maximum,
      sort,
      pageSize,
    });
    window.location.assign(catalogUrl(path, query, next));
  }

  return (
    <div className="catalog-controls">
      <button
        type="button"
        className="button button-secondary catalog-filter-toggle"
        aria-controls="catalog-filters"
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
      >
        Filters
      </button>
      <form
        id="catalog-filters"
        className="notice catalog-filter-form"
        aria-label="Catalog filters"
        data-expanded={expanded}
        onSubmit={apply}
      >
        <h2 className="catalog-filter-heading">Filters</h2>
        <label>
          Platform
          <input
            type="text"
            name="platform"
            list="catalog-platforms"
            defaultValue={filters.get("platform") ?? ""}
          />
        </label>
        <datalist id="catalog-platforms">
          <option value="Steam" />
          <option value="GOG" />
        </datalist>
        <label>
          Region
          <input
            type="text"
            name="region"
            list="catalog-regions"
            defaultValue={filters.get("region") ?? ""}
          />
        </label>
        <datalist id="catalog-regions">
          <option value="EU" />
          <option value="NA" />
        </datalist>
        <label>
          Minimum price (€)
          <input
            type="text"
            inputMode="decimal"
            name="minimum"
            defaultValue={priceForInput(filters.get("minPriceCents"))}
            aria-describedby={priceErrorId}
          />
        </label>
        <label>
          Maximum price (€)
          <input
            type="text"
            inputMode="decimal"
            name="maximum"
            defaultValue={priceForInput(filters.get("maxPriceCents"))}
            aria-describedby={priceErrorId}
          />
        </label>
        {error && (
          <p id="catalog-price-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="button button-primary">
          Apply filters
        </button>
      </form>
    </div>
  );
}

/** Keeps the active filters and their reset link visible above the results. */
export function ActiveCatalogFilters({
  filters,
  clearHref,
}: {
  filters: URLSearchParams;
  clearHref: string;
}) {
  return (
    <div className="catalog-filter-summary">
      <ul aria-label="Active filters" role="list">
        {catalogFilterNames.map((name) => {
          const value = filters.get(name);
          return (
            value && (
              <li key={name}>
                {filterLabels[name]}{" "}
                {name.endsWith("PriceCents")
                  ? `€${priceForInput(value)}`
                  : value}
              </li>
            )
          );
        })}
      </ul>
      <a className="text-link" href={clearHref}>
        Clear filters
      </a>
    </div>
  );
}

/** Converts editable EUR to the exact integer cents accepted by the API. */
function readEuroPrice(value: string): string | null {
  const text = value.trim();
  if (!text) return "";
  if (!/^(?:\d+(?:[.,]\d{0,2})?|[.,]\d{1,2})$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(/[.,]/);
  const cents = BigInt(`${whole}${fraction.padEnd(2, "0")}`);
  return cents > maximumPriceCents ? null : cents.toString();
}

/** Displays cents as EUR and keeps a malformed URL value editable. */
function priceForInput(cents: string | null): string {
  if (cents === null || !/^\d+$/.test(cents)) return cents ?? "";
  const digits = cents.replace(/^0+(?=\d)/, "").padStart(3, "0");
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}
