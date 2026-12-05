import { test } from "node:test";
import assert from "node:assert/strict";
import { loadOperator } from "./operator.ts";
import { tokens } from "./tokens.ts";

const op = loadOperator({
  NEXT_PUBLIC_APP_URL: "https://assay.example.com",
  DOCS_OPERATOR_NAME: "Example Operator",
  DOCS_CONTACT_EMAIL: "ops@example.com",
  DOCS_GOVERNING_LAW: "Example State, USA",
  DOCS_DATA_LOCATION: "servers in the United States",
  DOCS_DATA_SERVICES: "smtp,supabase",
  DOCS_SMTP_PROVIDER: "Example Mail",
  DOCS_LEGAL_EFFECTIVE_DATE: "2026-01-01",
  SOURCE_URL: "https://github.com/example/assay",
});

test("defines every token the pages may use", () => {
  assert.deepEqual(Object.keys(tokens(op)).sort(), ["APP_HOST", "APP_NAME", "CONTACT_EMAIL", "DATA_LOCATION", "DATA_RECIPIENTS", "GOVERNING_LAW", "LEGAL_EFFECTIVE_DATE", "OPERATOR_NAME", "PRICING_PLANS", "PRICING_STATUS", "SOURCE_REPO"]);
});
