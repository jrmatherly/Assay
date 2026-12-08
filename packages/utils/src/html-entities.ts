/**
 * The named entities seen in job titles, companies and locations. Upper-case letters have their
 * own entries; any other name also matches in any case ("&AMP;").
 */
const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  hellip: "…",
  eacute: "é",
  egrave: "è",
  uuml: "ü",
  ouml: "ö",
  auml: "ä",
  ocirc: "ô",
  ccedil: "ç",
  Eacute: "É",
  Egrave: "È",
  Uuml: "Ü",
  Ouml: "Ö",
  Auml: "Ä",
  Ocirc: "Ô",
  Ccedil: "Ç",
  reg: "®",
  trade: "™",
  copy: "©",
};

const ENTITY = /&(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]{1,31});/gi;
/** Non-global, so `test` keeps no `lastIndex` between calls. */
const HAS_ENTITY = new RegExp(ENTITY.source, "i");

function decodeEntity(match: string, body: string): string {
  if (body[0] !== "#") return NAMED_ENTITIES[body] ?? NAMED_ENTITIES[body.toLowerCase()] ?? match;
  const hex = body[1] === "x" || body[1] === "X";
  const code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
}

/**
 * Decode the HTML entities some sources leave in plain text ("R&amp;D" → "R&D"). Unknown names
 * stay as written. A second pass runs only when the first changed the text and the result still
 * holds an entity, for double-escaped text ("&amp;amp;"); what the first pass left as written,
 * the second leaves too. Never use it on HTML or Markdown that is rendered later:
 * it would turn escaped `&lt;script&gt;` text into markup.
 */
export function decodeHtmlEntities(text: string): string {
  if (!text.includes("&")) return text;
  const once = text.replace(ENTITY, decodeEntity);
  return once !== text && HAS_ENTITY.test(once) ? once.replace(ENTITY, decodeEntity) : once;
}
