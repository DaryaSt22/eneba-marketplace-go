import { useCallback, useState } from "react";
import { formatPrice } from "./product-card";
import { getOrder, listOrders, type PurchasedLine } from "./purchase-api";
import { RequestError } from "./request-error";
import { useResource } from "./resource";

/** Shows order summaries owned by the signed-in buyer. */
export function OrdersPage() {
  const load = useCallback((signal: AbortSignal) => listOrders(signal), []);
  const { resource, retry } = useResource(load);
  if (resource.status === "loading")
    return <p role="status">Loading your orders…</p>;
  if (resource.status === "unavailable") {
    return <RequestError message="Could not load your orders." retry={retry} />;
  }
  return (
    <>
      <h1 className="page-title">Orders</h1>
      {!resource.data.length ? (
        <div className="notice">
          <p role="status">You have no orders yet.</p>
        </div>
      ) : (
        <ul className="order-list" aria-label="Order history">
          {resource.data.map((order) => (
            <li className="order-card" key={order.id}>
              <div>
                <h2>Order #{order.id}</h2>
                <p>{formatOrderDate(order.createdAt)}</p>
              </div>
              <strong>{formatPrice(order.totalCents)}</strong>
              <a
                className="button button-secondary"
                href={`/orders/${order.id}`}
              >
                View order #{order.id}
              </a>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Shows one private order and keeps each issued key concealed by default. */
export function OrderPage({ orderId }: { orderId: number }) {
  const load = useCallback(
    (signal: AbortSignal) => getOrder(orderId, signal),
    [orderId],
  );
  const { resource, retry } = useResource(load);
  if (resource.status === "loading")
    return <p role="status">Loading your order…</p>;
  if (resource.status === "unavailable") {
    return <RequestError message="Could not load this order." retry={retry} />;
  }
  return (
    <>
      <div className="route-heading">
        <p className="eyebrow">Completed</p>
        <h1>Order #{resource.data.id}</h1>
        <p>{formatOrderDate(resource.data.createdAt)}</p>
      </div>
      <ul className="order-list" aria-label="Purchased items">
        {resource.data.items.map((item) => (
          <OrderLine key={item.offerId} item={item} />
        ))}
      </ul>
      <div className="order-total">
        <span>Total</span>
        <strong>{formatPrice(resource.data.totalCents)}</strong>
      </div>
      <a className="text-link" href="/orders">
        Back to orders
      </a>
    </>
  );
}

/** Lets the owner deliberately reveal one key after the private screen loads. */
function OrderLine({ item }: { item: PurchasedLine }) {
  const [revealed, setRevealed] = useState(false);
  return (
    <li className="order-card order-line">
      <div>
        <h2>{item.title}</h2>
        <p>
          {item.sellerName} · {item.platform} · {item.region}
        </p>
        <p>Quantity {item.quantity}</p>
      </div>
      <strong>{formatPrice(item.priceCents)}</strong>
      <div className="key-panel">
        <span className="key-value" data-sensitive>
          {revealed ? item.key : "••••-••••-••••"}
        </span>
        <button
          className="button button-secondary"
          type="button"
          onClick={() => setRevealed(true)}
          disabled={revealed}
        >
          {revealed ? "Key revealed" : "Reveal key"}
        </button>
      </div>
    </li>
  );
}

/** Formats an API timestamp for the buyer's current locale. */
function formatOrderDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.valueOf())
    ? "Date unavailable"
    : date.toLocaleString();
}
