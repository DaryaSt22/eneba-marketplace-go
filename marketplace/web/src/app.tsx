import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AuthPage } from "./auth-page";
import { CartPage } from "./cart-page";
import { CheckoutPage } from "./checkout-page";
import {
  loadCart,
  removeCartItem,
  saveCartItem,
  watchCart,
} from "./cart-storage";
import { addProductOffer, type SavedCartItem } from "./cart";
import { Catalog, Home } from "./catalog";
import { catalogFilterNames, readCatalogParameters } from "./catalog-api";
import { ProductPage } from "./product-page";
import { OrderPage, OrdersPage } from "./orders-page";
import { getCurrentAccount, logout, type Account } from "./purchase-api";

/** Renders the shared navigation and the requested storefront route. */
export function App() {
  const [cart, setCart] = useState(loadCart);
  const [storageFailed, setStorageFailed] = useState(false);
  const [account, setAccount] = useState<Account | null | undefined>();
  const [signOutFailed, setSignOutFailed] = useState(false);
  const cartLink = useRef<HTMLAnchorElement>(null);
  const focusCartAfterAdd = useRef(false);
  const location = new URL(window.location.href);
  const path = location.pathname.replace(/\/$/, "") || "/";
  const query = location.searchParams.get("q")?.trim() ?? "";
  const productSlug = readProductSlug(path);
  const onCatalog = path === "/store" || path === "/search";
  const catalogParameters = onCatalog
    ? readCatalogParameters(location.searchParams)
    : new URLSearchParams();
  const onCart = path === "/cart";
  const onCheckout = path === "/checkout";
  const onOrders = path === "/orders";
  const orderId = readOrderId(path);

  useEffect(() => watchCart(() => setCart(loadCart())), []);
  useLayoutEffect(() => {
    if (focusCartAfterAdd.current) {
      focusCartAfterAdd.current = false;
      cartLink.current?.focus();
    }
  }, [cart]);
  useEffect(() => {
    let active = true;
    void getCurrentAccount().then(
      (current) => active && setAccount(current),
      () => active && setAccount(null),
    );
    return () => {
      active = false;
    };
  }, []);

  /** Shows the latest shared cart or the local selection when a write fails. */
  function updateCart(saved: boolean, localCart: readonly SavedCartItem[]) {
    setCart(saved ? loadCart() : localCart);
    setStorageFailed(!saved);
  }

  /** Adds the named offer without rewriting listings saved by other tabs. */
  function chooseOffer(
    offerId: number,
    productSlug: string,
    moveFocusToCart: boolean,
  ) {
    focusCartAfterAdd.current = moveFocusToCart;
    const item: SavedCartItem = { offerId, productSlug, quantity: 1 };
    updateCart(saveCartItem(item), addProductOffer(cart, item));
  }

  /** Removes only the selected offer from the shared cart. */
  function removeOffer(offerId: number) {
    updateCart(
      removeCartItem(offerId),
      cart.filter((item) => item.offerId !== offerId),
    );
  }

  /** Removes only offers committed in the completed order. */
  function completeOffers(offerIds: readonly number[]) {
    let saved = true;
    for (const offerId of offerIds) saved = removeCartItem(offerId) && saved;
    updateCart(
      saved,
      cart.filter(({ offerId }) => !offerIds.includes(offerId)),
    );
  }

  /** Ends the current session before returning to the storefront. */
  async function signOut() {
    setSignOutFailed(false);
    try {
      await logout();
      window.location.replace("/");
    } catch {
      setSignOutFailed(true);
    }
  }

  // Keep the shared search and cart controls available on every storefront screen.
  return (
    <>
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <header className="site-header">
        <div className="shell header-layout">
          <a className="brand" href="/" aria-label="KeyHarbor home">
            <span className="brand-mark" aria-hidden="true">
              K
            </span>
            <span>KeyHarbor</span>
          </a>
          <form
            className="search-form"
            role="search"
            action="/search"
            method="get"
          >
            <label className="visually-hidden" htmlFor="storefront-search">
              Search games
            </label>
            <input
              id="storefront-search"
              name="q"
              type="search"
              placeholder="Search games"
              defaultValue={query}
            />
            {[...catalogFilterNames, "sort", "pageSize"].map((name) => {
              const value = catalogParameters.get(name);
              return (
                value && (
                  <input key={name} name={name} type="hidden" value={value} />
                )
              );
            })}
            <button type="submit" className="button button-primary">
              Search
            </button>
          </form>
          <nav className="header-nav" aria-label="Main">
            <a href="/store" aria-current={onCatalog ? "page" : undefined}>
              Catalog
            </a>
            {account ? (
              <>
                <a
                  href="/orders"
                  aria-current={onOrders || orderId ? "page" : undefined}
                >
                  Orders
                </a>
                <button
                  className="nav-button"
                  type="button"
                  onClick={() => void signOut()}
                >
                  Sign out
                </button>
              </>
            ) : account === null ? (
              <a href="/login">Sign in</a>
            ) : null}
            <a
              ref={cartLink}
              className="cart-link"
              href="/cart"
              aria-current={onCart ? "page" : undefined}
            >
              <span className="cart-label">Cart</span>
              <span className="cart-count">
                <span>{cart.length}</span>
              </span>
            </a>
          </nav>
        </div>
      </header>
      <main className="shell page-shell" id="main-content">
        {storageFailed && (
          <p role="alert">Your cart could not be saved in this browser.</p>
        )}
        {signOutFailed && <p role="alert">Could not sign out. Try again.</p>}
        {path === "/" ? (
          <Home />
        ) : onCatalog ? (
          <Catalog
            path={path}
            query={query}
            parameterQuery={catalogParameters.toString()}
          />
        ) : onCart ? (
          <CartPage items={cart} onRemove={removeOffer} />
        ) : path === "/login" ? (
          <AuthPage mode="login" />
        ) : path === "/register" ? (
          <AuthPage mode="register" />
        ) : onCheckout ? (
          <PrivateScreen account={account} returnTo="/checkout">
            {(current) => (
              <CheckoutPage
                account={current}
                items={cart}
                onComplete={completeOffers}
              />
            )}
          </PrivateScreen>
        ) : onOrders ? (
          <PrivateScreen account={account} returnTo="/orders">
            {() => <OrdersPage />}
          </PrivateScreen>
        ) : orderId ? (
          <PrivateScreen account={account} returnTo={`/orders/${orderId}`}>
            {() => <OrderPage orderId={orderId} />}
          </PrivateScreen>
        ) : productSlug ? (
          <ProductPage slug={productSlug} cart={cart} onChoose={chooseOffer} />
        ) : (
          <div className="notice">
            <h1>Page not found</h1>
            <a className="text-link" href="/store">
              Back to catalog
            </a>
          </div>
        )}
      </main>
      <footer className="site-footer">
        <div className="shell footer-layout">
          <a className="text-link" href="/">
            KeyHarbor
          </a>
          <span>Demo game marketplace</span>
        </div>
      </footer>
    </>
  );
}

/** Waits for session discovery and redirects guests to a safe sign-in return route. */
function PrivateScreen({
  account,
  returnTo,
  children,
}: {
  account: Account | null | undefined;
  returnTo: string;
  children: (account: Account) => ReactNode;
}) {
  const redirect = useCallback(() => {
    window.location.replace(`/login?${new URLSearchParams({ returnTo })}`);
  }, [returnTo]);
  useEffect(() => {
    if (account === null) redirect();
  }, [account, redirect]);
  if (account === undefined) return <p role="status">Checking your session…</p>;
  if (account === null) return <p role="status">Opening sign in…</p>;
  return children(account);
}

/** Returns the decoded slug for a product path, or null for other paths. */
function readProductSlug(path: string): string | null {
  const slug = /^\/products\/([^/]+)$/.exec(path)?.[1];
  if (!slug) {
    return null;
  }
  try {
    return decodeURIComponent(slug);
  } catch {
    return null;
  }
}

/** Returns the positive order ID for an order route, or null otherwise. */
function readOrderId(path: string): number | null {
  const id = Number(/^\/orders\/(\d+)$/.exec(path)?.[1]);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}
