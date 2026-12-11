export type TextBlock = { type: "paragraph"; text: string } | { type: "list"; items: string[] };

const LIST_ITEM = /^\s*[-*•]\s+/;

/**
 * Splits model-written plain text into paragraphs and bullet lists, for text shown without a
 * Markdown renderer (an evaluation's recommendation). A blank line ends a paragraph; each line
 * starting with "- ", "* " or "• " is a list item; other lines join their paragraph.
 */
export function textBlocks(text: string): TextBlock[] {
  const blocks: TextBlock[] = [];
  let lines: string[] = [];
  const endParagraph = () => {
    if (lines.length > 0) blocks.push({ type: "paragraph", text: lines.join(" ") });
    lines = [];
  };

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      endParagraph();
    } else if (LIST_ITEM.test(line)) {
      endParagraph();
      const item = line.replace(LIST_ITEM, "");
      const last = blocks[blocks.length - 1];
      if (last?.type === "list") last.items.push(item);
      else blocks.push({ type: "list", items: [item] });
    } else {
      lines.push(line);
    }
  }
  endParagraph();
  return blocks;
}

// A card shows about 300 characters; the cap also bounds the tag and link regexes, which rescan on every unmatched "<" or "[".
const PREVIEW_CHARS = 1000;
// [text](url), where text and url may hold backslash escapes such as \] and \( (turndown writes them).
const IMAGE = /!\[((?:\\.|[^\]\\])*)\]\((?:\\.|[^)\\])*\)/g;
const LINK = /\[((?:\\.|[^\]\\])*)\]\((?:\\.|[^)\\])*\)/g;

// Element names only, so generics (List<String>, Promise<void>) stay. <br> and block tags leave a space so
// paragraphs don't join; a name must end in whitespace, "/" or ">", so "<3" and <jobs@acme.test> are not tags.
const BLOCK_NAMES =
  "br|address|article|aside|blockquote|caption|center|col|colgroup|dd|details|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|legend|li|main|nav|ol|p|pre|section|summary|table|tbody|td|tfoot|th|thead|tr|ul";
const INLINE_NAMES =
  "a|abbr|b|bdi|bdo|big|button|cite|code|del|dfn|em|font|i|iframe|img|input|ins|kbd|label|mark|q|s|samp|script|small|span|strike|strong|style|sub|sup|svg|time|tt|u|var|wbr";
const BREAK_OR_BLOCK_TAG = new RegExp(`</?(?:${BLOCK_NAMES})(?=[\\s/>])[^<>]*>`, "gi");
const TAG = new RegExp(`</?(?:${INLINE_NAMES})(?=[\\s/>])[^<>]*>`, "gi");
const SETEXT_UNDERLINE = /^[ \t]*(?:={3,}|-{3,})[ \t]*(?:\n|$)/gm;
const HEADING_MARKER = /^#{1,6}[ \t]+/gm;
// The opening tag of an element whose contents are not text.
const NON_TEXT_OPEN = /<(svg|style|script|noscript|template)(?=[\s/>])([^<>]*)(?<!\/)>/gi;
const MARKUP_NEXT = /\s*</y;

/**
 * Drops each svg, style, script, noscript and template element with its contents, up to its close. An
 * unclosed one that looks like markup (attributes, or a tag right after it: a truncated SVG) runs to the
 * end; a bare unclosed tag ("experience with <svg> and canvas") drops alone, so prose keeps its text.
 * Linear: the next close of each name is searched forward only, so it runs on the whole description.
 */
function dropNonText(text: string): string {
  const lower = text.toLowerCase();
  const nextClose = new Map<string, { at: number; end: number } | null>();
  const closeAfter = (name: string, from: number) => {
    let found = nextClose.get(name);
    if (found === null || (found && found.at >= from)) return found;
    const close = new RegExp(`</${name}\\s*>`, "y");
    for (let at = lower.indexOf(`</${name}`, from); ; at = lower.indexOf(`</${name}`, at + 1)) {
      close.lastIndex = at;
      if (at === -1 || close.test(lower)) {
        found = at === -1 ? null : { at, end: close.lastIndex };
        break;
      }
    }
    nextClose.set(name, found);
    return found;
  };
  let out = "";
  let from = 0;
  NON_TEXT_OPEN.lastIndex = 0;
  for (let open; (open = NON_TEXT_OPEN.exec(text)); ) {
    const end = NON_TEXT_OPEN.lastIndex;
    out += text.slice(from, open.index) + " ";
    const close = closeAfter(open[1]!.toLowerCase(), end);
    MARKUP_NEXT.lastIndex = end;
    if (!close && (open[2]!.trim() || MARKUP_NEXT.test(text))) return out;
    from = NON_TEXT_OPEN.lastIndex = close ? close.end : end;
  }
  return out + text.slice(from);
}

/**
 * Plain text for a short Markdown preview: SVG, style, script, noscript and template contents go, HTML
 * tags go (block tags leave a space), setext underlines and heading markers go but any other "#" stays (C#), an image or link keeps its text (images first, so a linked
 * image keeps its alt text), a backslash escape keeps its character, and `*_` and backticks go.
 */
export function previewText(markdown: string): string {
  return dropNonText(markdown)
    .slice(0, PREVIEW_CHARS)
    .replace(BREAK_OR_BLOCK_TAG, " ")
    .replace(TAG, "")
    .replace(SETEXT_UNDERLINE, "")
    .replace(HEADING_MARKER, "")
    .replace(IMAGE, "$1")
    .replace(LINK, "$1")
    .replace(/(\\.)|[*_`]/g, (_, escaped?: string) => (escaped ? escaped.charAt(1) : ""))
    .replace(/ {2,}/g, " ")
    .trim();
}
