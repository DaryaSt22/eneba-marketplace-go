import assert from "node:assert/strict";
import {
  loadCart,
  removeCartItem,
  saveCartItem,
  watchCart,
} from "../../src/cart-storage.ts";
import { unitTest } from "./reporting.mjs";

const snapshot = "keyharbor.cart.v1";
const offer = (id) => `${snapshot}.offer.${id}`;
const saved = (offerId, productSlug = "crystal-harbor") => ({
  offerId,
  quantity: 1,
  productSlug,
});
const story = { feature: "Cart", story: "Browser storage" };

function installGlobal(context, name, value) {
  const original = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  context.after(() => {
    if (original) Object.defineProperty(globalThis, name, original);
    else Reflect.deleteProperty(globalThis, name);
  });
}

function installStorage(context, entries) {
  const storage = Object.defineProperties(
    { ...entries },
    {
      getItem: { value: (key) => storage[key] ?? null },
      setItem: { value: (key, value) => (storage[key] = value) },
      removeItem: { value: (key) => Reflect.deleteProperty(storage, key) },
    },
  );
  installGlobal(context, "localStorage", storage);
  return storage;
}

unitTest(
  "overlays newer writes and keeps valid legacy offers",
  (_, context) => {
    const storage = installStorage(context, {
      [snapshot]: JSON.stringify([
        saved(1),
        saved(1, "duplicate"),
        saved(2),
        null,
        42,
        { ...saved(20), quantity: 2 },
      ]),
      [offer(1)]: JSON.stringify(saved(1, "new-title")),
      [offer(3)]: "{bad json",
      [offer(4)]: JSON.stringify(saved(40)),
      unrelated: "another feature",
    });
    assert.equal(saveCartItem(saved(5)), true);
    assert.equal(removeCartItem(2), true);
    assert.equal(storage.getItem(offer(2)), "null");
    assert.deepEqual(loadCart(), [saved(1, "new-title"), saved(5)]);
    assert.equal(removeCartItem(5), true);
    assert.equal(storage.getItem(offer(5)), null);
  },
  story,
);

unitTest(
  "storage failures leave the cart safe to display",
  (_, context) => {
    installGlobal(context, "localStorage", undefined);
    assert.deepEqual(loadCart(), []);
    assert.equal(saveCartItem(saved(1)), false);
    assert.equal(removeCartItem(1), false);
  },
  story,
);

unitTest(
  "refreshes only for cart, storage clear, and page restore events",
  (_, context) => {
    const browser = new EventTarget();
    installGlobal(context, "window", browser);
    const refresh = context.mock.fn();
    const stop = watchCart(refresh);
    function storageEvent(key) {
      const event = Object.assign(new Event("storage"), { key });
      browser.dispatchEvent(event);
    }
    storageEvent("unrelated");
    assert.equal(refresh.mock.callCount(), 1);
    storageEvent(snapshot);
    storageEvent(offer(4));
    storageEvent(null);
    browser.dispatchEvent(new Event("pageshow"));
    assert.equal(refresh.mock.callCount(), 5);
    stop();
    storageEvent(snapshot);
    browser.dispatchEvent(new Event("pageshow"));
    assert.equal(refresh.mock.callCount(), 5);
  },
  story,
);
