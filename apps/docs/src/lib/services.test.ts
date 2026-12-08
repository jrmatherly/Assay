import { test } from "node:test";
import assert from "node:assert/strict";
import { recipients, SERVICES } from "./services.ts";

const op = { smtpProvider: "Apple (iCloud Mail)" };

test("returns one sentence per service, in the order given", () => {
  const [mail, files] = recipients(["smtp", "supabase"], op);
  assert.match(mail!, /Apple \(iCloud Mail\)/);
  assert.equal(files, SERVICES.supabase);
});
test("refuses an id with no sentence, and says where to add one", () => {
  assert.throws(() => recipients(["smtp", "nope"], op), /nope.*services\.ts/);
  assert.throws(() => recipients(["posthog"], op), /posthog.*services\.ts/);
});
test("refuses smtp without a provider", () => {
  assert.throws(() => recipients(["smtp"], {}), /DOCS_SMTP_PROVIDER/);
});
test("refuses an empty list", () => {
  assert.throws(() => recipients([], op), /DOCS_DATA_SERVICES/);
});
test("has a sentence for the owner's seven ids and the three likeliest others", () => {
  assert.deepEqual(Object.keys(SERVICES).sort(), ["anthropic", "cloudflare", "google-maps", "langfuse-self-hosted", "openrouter", "pocket-id", "resend", "smtp", "stripe", "supabase"]);
});
test("google-maps draws the map and receives typed filter text, never job addresses (the sync geocodes from GeoNames)", () => {
  const sentence = SERVICES["google-maps"] as string;
  assert.match(sentence, /draws the job map/);
  assert.match(sentence, /location text you type/);
  assert.doesNotMatch(sentence, /address/);
});
