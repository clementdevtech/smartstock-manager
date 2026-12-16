import test from "node:test";
import assert from "node:assert/strict";
import {
  getVisualCollectionKey,
  rankLocalVisualMatches,
} from "./visualSearchService.js";

test("visual collection keys are isolated by administrator and store", () => {
  const storage = new Map([
    ["storeId", "store/one"],
    ["user", JSON.stringify({ adminId: "admin one" })],
  ]);
  const adapter = { getItem: (key) => storage.get(key) || null };
  assert.equal(getVisualCollectionKey(adapter), "admin%20one:store%2Fone");
  storage.set("storeId", "store-two");
  assert.equal(getVisualCollectionKey(adapter), "admin%20one:store-two");
});

test("visual search ranks only local records with valid embeddings", () => {
  const matches = rankLocalVisualMatches([1, 0], [
    { id: "local-1", name: "Near match", embedding: [0.8, 0.2], imageDataUrl: "data:image/jpeg;base64,AA==" },
    { id: "local-2", name: "Distant match", embedding: [0, 1], imageDataUrl: "data:image/jpeg;base64,BB==" },
    { id: "invalid", name: "Missing embedding", imageDataUrl: "https://example.com/image.jpg" },
  ]);
  assert.deepEqual(matches.map(({ item }) => item.id), ["local-1", "local-2"]);
  assert.ok(matches[0].similarity > matches[1].similarity);
  assert.equal(matches[0].item.imageDataUrl, "data:image/jpeg;base64,AA==");
});

test("visual search rejects unusable collection scope and limits", () => {
  assert.throws(() => getVisualCollectionKey({ getItem: () => null }), /Select a store/);
  assert.deepEqual(rankLocalVisualMatches([1], [], 0), []);
});
