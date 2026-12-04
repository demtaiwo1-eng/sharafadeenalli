const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizePhone, extractMessageText, signatureIsValid } = require("./whatsapp");

test("normalizes only E.164 phone numbers", () => {
  assert.equal(normalizePhone("+234 801-234-5678"), "+2348012345678");
  assert.equal(normalizePhone("2348012345678"), "+2348012345678");
  assert.equal(normalizePhone("08012345678"), null);
  assert.equal(normalizePhone("+012345678"), null);
});

test("extracts text and labels non-text messages without exposing media URLs", () => {
  assert.equal(extractMessageText({ type: "text", text: { body: "Hello CampTech" } }), "Hello CampTech");
  assert.equal(extractMessageText({ type: "image", image: { link: "https://example.test/private.jpg" } }), "[Image received]");
});

test("validates Meta webhook HMAC signatures", () => {
  const crypto = require("node:crypto");
  const raw = Buffer.from('{"object":"whatsapp_business_account"}');
  const secret = "test-meta-secret";
  const signature = "sha256=" + crypto.createHmac("sha256", secret).update(raw).digest("hex");
  assert.equal(signatureIsValid(raw, signature, secret), true);
  assert.equal(signatureIsValid(raw, signature, "wrong-secret"), false);
  assert.equal(signatureIsValid(raw, "sha256=invalid", secret), false);
});
