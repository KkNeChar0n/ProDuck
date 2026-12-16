import { test } from "node:test";
import assert from "node:assert/strict";
import { promptImages } from "../src/contracts/prompt-images.js";
import { taskFeedback } from "../src/contracts/task-feedback.js";
test("image boundary validates MIME, base64, per-image size and count", () => {
  const image = {
    mediaType: "image/png",
    base64:
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jk1sAAAAASUVORK5CYII=",
  };
  assert.deepEqual(promptImages([image]), [image]);
  assert.throws(() => promptImages(Array(5).fill(image)));
  assert.throws(() => promptImages([{ ...image, mediaType: "text/html" }]));
  assert.throws(() =>
    promptImages([{ ...image, base64: "https://example.test/private" }]),
  );
  assert.throws(() =>
    promptImages([{ ...image, base64: image.base64 + "a".repeat(2800000) }]),
  );
  assert.deepEqual(promptImages(undefined), []);
});
test("long self-test diagnostics stay out of the plain language summary", () => {
  const raw =
    "自检未通过，已保留失败候选：" +
    "新增、编辑回显；".repeat(100) +
    "最多8个精确补丁";
  const summary = taskFeedback(raw);
  assert(summary.length < 100);
  assert.match(summary, /草稿已保留/);
  assert(!summary.includes("补丁"));
});
