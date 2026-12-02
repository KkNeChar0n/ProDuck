import { test } from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { previewCookieBootstrap } from "../src/prototypes/preview-environment.js";
function preview() {
  const document = Object.create({
    get cookie() {
      throw new Error("opaque origin");
    },
  });
  runInNewContext(previewCookieBootstrap, { document, Date });
  return document;
}
test("opaque-origin cookie shim supports reads, encoded values and overwrite without native cookies", () => {
  const document = preview();
  assert.equal(document.cookie, "");
  document.cookie = "name=hello%20world; path=/";
  document.cookie = "token=mock=value; SameSite=Lax; Secure";
  assert.equal(document.cookie, "name=hello%20world; token=mock=value");
  document.cookie = "name=updated";
  assert.equal(document.cookie, "name=updated; token=mock=value");
  assert.equal(preview().cookie, "", "reload/projects never share cookies");
});
test("cookie expiry, max-age precedence and js-cookie-style remove", () => {
  const document = preview();
  document.cookie = "name=demo; expires=Wed, 01 Jan 2099 00:00:00 GMT";
  document.cookie = "name=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
  assert.equal(document.cookie, "");
  document.cookie =
    "name=demo; expires=Thu, 01 Jan 1970 00:00:00 GMT; max-age=60";
  assert.equal(document.cookie, "name=demo");
  document.cookie = "name=demo; max-age=0";
  assert.equal(document.cookie, "");
  document.cookie = "invalid";
  assert.equal(document.cookie, "");
});
