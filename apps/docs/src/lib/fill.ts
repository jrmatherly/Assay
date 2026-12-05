const TOKEN = /@@([A-Z_]+)@@/g;
// A list token in HTML must be a paragraph of its own, which the list then replaces.
const LIST_PARAGRAPH = /<p>\s*@@([A-Z_]+)@@\s*<\/p>/g;

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** Replaces every `@@KEY@@` token in a response body with its value, escaped for HTML bodies. */
export function fill(text: string, contentType: string, values: Record<string, string | string[]>): string {
  const html = contentType.startsWith("text/html");
  const value = (key: string) => {
    if (!Object.hasOwn(values, key)) throw new Error(`Unknown token @@${key}@@`);
    return values[key]!;
  };
  if (html)
    text = text.replace(LIST_PARAGRAPH, (match, key: string) => {
      const v = value(key);
      return Array.isArray(v) ? `<ul>${v.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>` : match;
    });
  return text.replace(TOKEN, (_, key: string) => {
    const v = value(key);
    if (!Array.isArray(v)) return html ? escapeHtml(v) : v;
    if (html) throw new Error(`List token @@${key}@@ must be a paragraph of its own`);
    return v.map((item) => `- ${item}`).join("\n");
  });
}
