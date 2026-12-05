import { defineMiddleware } from "astro:middleware";
import { fill } from "./lib/fill.ts";
import { loadOperator } from "./lib/operator.ts";
import { tokens } from "./lib/tokens.ts";

const values = tokens(loadOperator(process.env));

// Fills the operator tokens in every prerendered text response: HTML, Markdown and llms.txt.
// JSON and binary responses pass untouched, because fill has no JSON escaping.
export const onRequest = defineMiddleware(async (_context, next) => {
  const response = await next();
  const type = response.headers.get("content-type") ?? "";
  if (!type.startsWith("text/")) return response;
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  const body = fill(await response.text(), type, values);
  return new Response(body, { status: response.status, statusText: response.statusText, headers });
});
