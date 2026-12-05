import { test } from "node:test";
import assert from "node:assert/strict";
import { loadOperator } from "./operator.ts";

const ok = {
  NEXT_PUBLIC_APP_URL: "https://assay.example.com",
  NEXT_PUBLIC_APP_NAME: undefined,
  NEXT_PUBLIC_HUST_PAYMENTS_ENABLED: undefined,
  DOCS_OPERATOR_NAME: "Example Operator",
  DOCS_CONTACT_EMAIL: "ops@example.com",
  DOCS_GOVERNING_LAW: "Example State, USA",
  DOCS_DATA_LOCATION: "servers in the United States",
  DOCS_DATA_SERVICES: "smtp,supabase",
  DOCS_SMTP_PROVIDER: "Example Mail",
  DOCS_LEGAL_EFFECTIVE_DATE: "2026-01-01",
  SOURCE_URL: "https://github.com/example/assay",
};

test("names every missing required variable", () => {
  assert.throws(() => loadOperator({}), /NEXT_PUBLIC_APP_URL, DOCS_OPERATOR_NAME, DOCS_CONTACT_EMAIL, DOCS_GOVERNING_LAW, DOCS_DATA_LOCATION, DOCS_DATA_SERVICES, DOCS_LEGAL_EFFECTIVE_DATE, SOURCE_URL/);
});
test("treats a blank value as missing", () => {
  assert.throws(() => loadOperator({ ...ok, DOCS_OPERATOR_NAME: "  " }), /DOCS_OPERATOR_NAME/);
});
test("refuses an app URL that is not an https origin", () => {
  for (const url of ["http://assay.example.com", "https://assay.example.com/app", "assay.example.com"])
    assert.throws(() => loadOperator({ ...ok, NEXT_PUBLIC_APP_URL: url }), /NEXT_PUBLIC_APP_URL/);
});
test("refuses an effective date that is not YYYY-MM-DD", () => {
  assert.throws(() => loadOperator({ ...ok, DOCS_LEGAL_EFFECTIVE_DATE: "Dec 5" }), /DOCS_LEGAL_EFFECTIVE_DATE/);
});
test("refuses a contact address without an @", () => {
  assert.throws(() => loadOperator({ ...ok, DOCS_CONTACT_EMAIL: "support" }), /DOCS_CONTACT_EMAIL/);
});
test("refuses a source URL that is not an http(s) URL", () => {
  for (const url of ["github.com/example/assay", "ftp://example.com/assay", "https://github.com/example/assay?tab=x"])
    assert.throws(() => loadOperator({ ...ok, SOURCE_URL: url }), /SOURCE_URL/);
});
test("requires the mail provider only when smtp is listed", () => {
  assert.throws(() => loadOperator({ ...ok, DOCS_DATA_SERVICES: "smtp,supabase", DOCS_SMTP_PROVIDER: " " }), /DOCS_SMTP_PROVIDER/);
  assert.equal(loadOperator({ ...ok, DOCS_DATA_SERVICES: "supabase", DOCS_SMTP_PROVIDER: undefined }).smtpProvider, undefined);
  assert.equal(loadOperator({ ...ok, DOCS_SMTP_PROVIDER: "Example Mail" }).smtpProvider, "Example Mail");
});
test("reads the values", () => {
  const op = loadOperator({ ...ok, NEXT_PUBLIC_APP_URL: "https://assay.example.com/", DOCS_DATA_SERVICES: " smtp, supabase ,", SOURCE_URL: "https://github.com/o/r" });
  assert.equal(op.appUrl, "https://assay.example.com");
  assert.equal(op.appHost, "assay.example.com");
  assert.equal(op.appName, "Assay");
  assert.deepEqual(op.services, ["smtp", "supabase"]);
  assert.equal(op.sourceRepo, "github.com/o/r");
});
test("turns payments on only for the exact string true", () => {
  for (const v of [undefined, "", "TRUE", "1", "yes"])
    assert.equal(loadOperator({ ...ok, NEXT_PUBLIC_HUST_PAYMENTS_ENABLED: v }).paymentsEnabled, false);
  assert.equal(loadOperator({ ...ok, NEXT_PUBLIC_HUST_PAYMENTS_ENABLED: "true" }).paymentsEnabled, true);
});
