import test from "node:test";
import assert from "node:assert/strict";
import {
  parseHudAddOnPayload,
  shouldUseHudAddOnPrefill,
} from "./hud-add-on-prefill";

test("parseHudAddOnPayload keeps fee/count normalized for HUD add-on drafts", () => {
  assert.deepEqual(parseHudAddOnPayload("105.00|2"), {
    fee: "105.00",
    count: 2,
  });
  assert.equal(parseHudAddOnPayload("0|2"), null);
});

test("shouldUseHudAddOnPrefill only accepts positive fee text", () => {
  assert.equal(shouldUseHudAddOnPrefill("105.00"), true);
  assert.equal(shouldUseHudAddOnPrefill("0.00"), false);
  assert.equal(shouldUseHudAddOnPrefill(""), false);
});