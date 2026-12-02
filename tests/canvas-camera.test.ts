import { test } from "node:test";
import assert from "node:assert/strict";
import {
  fitCamera,
  zoomCamera,
  validCamera,
} from "../src/prototypes/canvas-camera.js";
const camera = {
  x: 100,
  y: 80,
  zoom: 0.5,
  width: 1440,
  height: 900,
  dragging: false,
};
test("zoom preserves the world point under the cursor and clamps extreme factors", () => {
  const anchor = { x: 420, y: 300 };
  const next = zoomCamera(camera, 1.2, anchor);
  assert.equal(
    (anchor.x - next.x) / next.zoom,
    (anchor.x - camera.x) / camera.zoom,
  );
  assert.equal(
    (anchor.y - next.y) / next.zoom,
    (anchor.y - camera.y) / camera.zoom,
  );
  assert.equal(zoomCamera(camera, 100, anchor).zoom, 2);
  assert.equal(zoomCamera(camera, 0.01, anchor).zoom, 0.2);
  assert.equal(next.width, 1440);
  assert.equal(next.height, 900);
});
test("fit centers the fixed artboard in uncovered canvas without changing its viewport", () => {
  const area = { x: 234, y: 32, width: 720, height: 780 },
    fit = fitCamera(camera, area);
  assert.equal(fit.x + (fit.width * fit.zoom) / 2, area.x + area.width / 2);
  assert.equal(fit.y + (fit.height * fit.zoom) / 2, area.y + area.height / 2);
  assert(fit.width * fit.zoom <= area.width);
  assert(fit.height * fit.zoom <= area.height);
  assert(validCamera(fit));
  for (const bad of [
    { ...fit, zoom: NaN },
    { ...fit, width: 1e8 },
    { ...fit, x: Infinity },
    { ...fit, dragging: "yes" },
  ])
    assert(!validCamera(bad as any));
});
