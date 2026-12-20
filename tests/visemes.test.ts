import test from "node:test";
import assert from "node:assert/strict";
import { buildMouthTimeline, mouthAt, readAlignment } from "../lib/voice/visemes";

function aligned(text: string) {
  const characters = [...text];
  return { characters, character_start_times_seconds: characters.map((_, i) => i / 10), character_end_times_seconds: characters.map((_, i) => (i + 1) / 10) };
}
test("speech timing maps different consonant and vowel groups and returns to rest", () => {
  const timeline = buildMouthTimeline(aligned("my feet thought boo"));
  assert.equal(mouthAt(timeline, 0.05), "closed");
  assert.equal(mouthAt(timeline, 0.15), "wide");
  assert.equal(mouthAt(timeline, 0.25), "rest");
  assert.equal(mouthAt(timeline, 0.35), "fv");
  assert.equal(mouthAt(timeline, 0.45), "wide");
  assert.equal(mouthAt(timeline, 0.55), "wide");
  assert.equal(mouthAt(timeline, 0.85), "th");
  assert.equal(mouthAt(timeline, 1.05), "round");
  assert.equal(mouthAt(timeline, 1.65), "closed");
  assert.equal(mouthAt(timeline, 1.75), "round");
  assert.equal(mouthAt(timeline, 9), "rest");
  assert.equal(mouthAt(timeline, -1), "rest");
});
test("malformed and missing alignment data safely falls back", () => {
  assert.equal(readAlignment(null), undefined);
  assert.equal(readAlignment({ ...aligned("hello"), character_end_times_seconds: [0] }), undefined);
  assert.equal(readAlignment({ ...aligned("a"), character_start_times_seconds: [-1] }), undefined);
  assert.deepEqual(readAlignment(aligned("hello")), aligned("hello"));
});
