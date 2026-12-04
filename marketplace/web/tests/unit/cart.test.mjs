import assert from "node:assert/strict";
import { addOffer } from "../../src/cart.ts";
import { unitTest } from "./reporting.mjs";

/** D1-03 (EN-04 and EN-05): selecting an offer twice keeps one unit. */
unitTest("selecting the same offer twice keeps one cart item", (step) => {
  // Start with an empty cart and choose one seller offer.
  const firstSelection = step("Select the first offer", () => addOffer([], 11));

  // Select the same offer again.
  const cart = step("Select the same offer again", () =>
    addOffer(firstSelection, 11),
  );

  // The repeated selection keeps exactly one unit of the same offer.
  step("Check that the cart has one unit", () =>
    assert.deepEqual(cart, [{ offerId: 11, quantity: 1 }]),
  );
});

/** D1-03 (EN-04 and EN-05): different offer IDs represent separate items. */
unitTest("selecting a different offer adds a separate cart item", (step) => {
  // Start with the first seller offer already selected.
  const firstSelection = [{ offerId: 11, quantity: 1 }];

  // Select the second seller offer.
  const cart = step("Select the other seller's offer", () =>
    addOffer(firstSelection, 12),
  );

  // The cart keeps one unit of each offer.
  step("Check that both offers have separate cart lines", () =>
    assert.deepEqual(cart, [
      { offerId: 11, quantity: 1 },
      { offerId: 12, quantity: 1 },
    ]),
  );
});
