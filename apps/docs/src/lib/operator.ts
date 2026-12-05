export interface Operator {
  appUrl: string;
  appHost: string;
  appName: string;
  operatorName: string;
  contactEmail: string;
  governingLaw: string;
  dataLocation: string;
  legalEffectiveDate: string;
  services: string[];
  smtpProvider?: string;
  paymentsEnabled: boolean;
  sourceUrl: string;
  sourceRepo: string;
}

const REQUIRED = [
  "NEXT_PUBLIC_APP_URL",
  "DOCS_OPERATOR_NAME",
  "DOCS_CONTACT_EMAIL",
  "DOCS_GOVERNING_LAW",
  "DOCS_DATA_LOCATION",
  "DOCS_DATA_SERVICES",
  "DOCS_LEGAL_EFFECTIVE_DATE",
  "SOURCE_URL",
] as const;

/** Reads the operator's details from the build environment and fails on a missing or malformed one. */
export function loadOperator(env: Record<string, string | undefined>): Operator {
  const get = (key: string) => env[key]?.trim() || undefined;
  const missing = REQUIRED.filter((key) => !get(key));
  if (missing.length) throw new Error(`Missing docs build variables: ${missing.join(", ")}`);
  const req = (key: (typeof REQUIRED)[number]) => get(key)!;

  const bad = (key: string, why: string) => new Error(`${key} ${why}`);
  const url = URL.parse(req("NEXT_PUBLIC_APP_URL"));
  if (!url || url.protocol !== "https:" || url.href !== `${url.origin}/`)
    throw bad("NEXT_PUBLIC_APP_URL", "must be an https origin, such as https://assay.example.com");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(req("DOCS_LEGAL_EFFECTIVE_DATE"))) throw bad("DOCS_LEGAL_EFFECTIVE_DATE", "must be YYYY-MM-DD");
  if (!/^[^@\s]+@[^@\s]+$/.test(req("DOCS_CONTACT_EMAIL"))) throw bad("DOCS_CONTACT_EMAIL", "must be an email address");

  const services = req("DOCS_DATA_SERVICES").split(",").map((s) => s.trim()).filter(Boolean);
  const smtpProvider = get("DOCS_SMTP_PROVIDER");
  if (services.includes("smtp") && !smtpProvider) throw bad("DOCS_SMTP_PROVIDER", "is required when DOCS_DATA_SERVICES lists smtp");

  const source = URL.parse(req("SOURCE_URL"));
  if (!source || !/^https?:$/.test(source.protocol) || source.search || source.hash)
    throw bad("SOURCE_URL", "must be an http(s) URL without a query or fragment");
  const sourceUrl = source.href.replace(/\/+$/, "");
  return {
    appUrl: url.origin,
    appHost: url.host,
    appName: get("NEXT_PUBLIC_APP_NAME") ?? "Assay",
    operatorName: req("DOCS_OPERATOR_NAME"),
    contactEmail: req("DOCS_CONTACT_EMAIL"),
    governingLaw: req("DOCS_GOVERNING_LAW"),
    dataLocation: req("DOCS_DATA_LOCATION"),
    legalEffectiveDate: req("DOCS_LEGAL_EFFECTIVE_DATE"),
    services,
    smtpProvider,
    // The app's own test (apps/web/lib/payments.ts): only the exact string "true" turns payments on.
    paymentsEnabled: env.NEXT_PUBLIC_HUST_PAYMENTS_ENABLED === "true",
    sourceUrl,
    sourceRepo: `${source.host}${source.pathname}`.replace(/\/+$/, ""),
  };
}
