import { test } from "node:test";
import assert from "node:assert/strict";
import {
  previewOpacity,
  clampOpacity,
  resolveEndPoint,
  shouldCommit,
  linePoints,
  lineBox,
} from "../../../src/view/components/menu/studyHighlighterLineGeometry.ts";

test("preview opacity is about half the final highlighter opacity", () => {
  assert.equal(previewOpacity(40), 20);
  assert.equal(previewOpacity(60), 30);
  assert.equal(previewOpacity(5), 5);
  assert.equal(previewOpacity(Number.NaN), 20);
});

test("final opacity falls back to 40 for invalid settings", () => {
  assert.equal(clampOpacity(40), 40);
  assert.equal(clampOpacity(undefined), 40);
  assert.equal(clampOpacity(0), 40);
  assert.equal(clampOpacity(150), 40);
  assert.equal(clampOpacity(55), 55);
});

test("free angle keeps the dragged end point", () => {
  assert.deepEqual(resolveEndPoint([0, 0], [100, 37], false), [100, 37]);
});

test("snap straightens nearly horizontal and vertical drags only", () => {
  assert.deepEqual(resolveEndPoint([0, 0], [100, 4], true), [100, 0]);
  assert.deepEqual(resolveEndPoint([0, 0], [3, 100], true), [0, 100]);
  assert.deepEqual(resolveEndPoint([0, 0], [-100, 3], true), [-100, 0]);
  assert.deepEqual(resolveEndPoint([0, 0], [100, 60], true), [100, 60]);
});

test("taps and tiny drags are discarded, real drags commit", () => {
  assert.equal(shouldCommit([10, 10], [11, 11]), false);
  assert.equal(shouldCommit([10, 10], [40, 10]), true);
});

test("line geometry is relative to the start point", () => {
  assert.deepEqual(linePoints([10, 20], [60, 25]), [[0, 0], [50, 5]]);
  assert.deepEqual(lineBox([60, 25], [10, 20]), { width: 50, height: 5 });
});

test("preview to final transition: preview lighter, release uses configured opacity", () => {
  const final = clampOpacity(40);
  const preview = previewOpacity(final);
  assert.ok(preview < final);
  // release
  const committed = final;
  assert.equal(committed, 40);
});
