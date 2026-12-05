import type { SavedCartItem } from "./cart";

/** Public identity for the account bound to the session cookie. */
export interface Account {
  id: number;
  email: string;
}

/** One server-priced cart line. */
export interface QuoteLine {
  offerId: number;
  quantity: 1;
  productSlug: string;
  title: string;
  platform: string;
  region: string;
  sellerName: string;
  priceCents: number | null;
  available: boolean;
}

/** Current cart prices and availability calculated by the server. */
export interface CartQuote {
  items: QuoteLine[];
  totalCents: number;
  currency: "EUR";
}

/** A private order summary returned to its owner. */
export interface OrderSummary {
  id: number;
  totalCents: number;
  currency: "EUR";
  createdAt: string;
}

/** A purchased item with the key issued to the buyer. */
export interface PurchasedLine {
  offerId: number;
  quantity: 1;
  title: string;
  platform: string;
  region: string;
  sellerName: string;
  priceCents: number;
  key: string;
}

/** A private order and its immutable purchased items. */
export interface OrderDetail extends OrderSummary {
  items: PurchasedLine[];
}

/** A display-safe API failure identified by its stable machine code. */
export class PurchaseApiError extends Error {
  readonly status: number;
  readonly code: string;

  /** Stores the HTTP status and API code without retaining request data. */
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "PurchaseApiError";
    this.status = status;
    this.code = code;
  }
}

/** Creates an account and starts its server-side session. */
export function register(email: string, password: string): Promise<Account> {
  return sendJSON("/api/v1/auth/register", { email, password });
}

/** Starts a server-side session for an existing account. */
export function login(email: string, password: string): Promise<Account> {
  return sendJSON("/api/v1/auth/login", { email, password });
}

/** Invalidates the current server-side session. */
export async function logout(): Promise<void> {
  const response = await fetch("/api/v1/auth/logout", { method: "POST" });
  if (!response.ok) await throwResponse(response);
}

/** Reads the current account and returns null for an anonymous browser. */
export async function getCurrentAccount(): Promise<Account | null> {
  const response = await fetch("/api/v1/auth/me", {
    headers: { Accept: "application/json" },
  });
  if (response.status === 401) return null;
  return readResponse<Account>(response);
}

/** Requests current prices and stock for the persisted cart. */
export function quoteCart(
  items: readonly SavedCartItem[],
  signal?: AbortSignal,
): Promise<CartQuote> {
  return sendJSON(
    "/api/v1/cart/quote",
    { items: items.map(({ offerId, quantity }) => ({ offerId, quantity })) },
    undefined,
    signal,
  );
}

/** Commits the quoted cart using a retry-safe purchase identifier. */
export function checkout(
  items: readonly QuoteLine[],
  idempotencyKey: string,
): Promise<{ orderId: number }> {
  return sendJSON(
    "/api/v1/checkout",
    {
      payment: "success",
      items: items.map(({ offerId, quantity, priceCents }) => ({
        offerId,
        quantity,
        priceCents,
      })),
    },
    { "Idempotency-Key": idempotencyKey },
  );
}

/** Lists orders owned by the current account. */
export async function listOrders(signal: AbortSignal): Promise<OrderSummary[]> {
  const response = await fetch("/api/v1/orders", {
    signal,
    headers: { Accept: "application/json" },
  });
  return (await readResponse<{ items: OrderSummary[] }>(response)).items;
}

/** Reads one order owned by the current account. */
export async function getOrder(
  id: number,
  signal: AbortSignal,
): Promise<OrderDetail> {
  return readResponse<OrderDetail>(
    await fetch(`/api/v1/orders/${id}`, {
      signal,
      headers: { Accept: "application/json" },
    }),
  );
}

/** Sends one bounded JSON request and parses its successful response. */
async function sendJSON<T>(
  path: string,
  body: unknown,
  headers?: Record<string, string>,
  signal?: AbortSignal,
): Promise<T> {
  return readResponse<T>(
    await fetch(path, {
      method: "POST",
      signal,
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );
}

/** Parses a successful JSON response or raises its safe API error. */
async function readResponse<T>(response: Response): Promise<T> {
  if (!response.ok) await throwResponse(response);
  return response.json() as Promise<T>;
}

/** Raises a stable API failure without retaining private request values. */
async function throwResponse(response: Response): Promise<never> {
  const fallback = { code: "request_failed", message: "Please try again." };
  const data: unknown = await response.json().catch(() => null);
  const failure =
    data !== null && typeof data === "object"
      ? (data as Partial<typeof fallback>)
      : fallback;
  throw new PurchaseApiError(
    response.status,
    typeof failure.code === "string" ? failure.code : fallback.code,
    typeof failure.message === "string" ? failure.message : fallback.message,
  );
}
