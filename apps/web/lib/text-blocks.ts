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
// An element whose contents are not text, up to its close or the end; linear, so it runs before the cap.
const NON_TEXT = /<(svg|style|script|noscript|template)(?=[\s/>])[^<>]*(?<!\/)>[\s\S]*?(?:<\/\1\s*>|$)/gi;

/**
 * Plain text for a short Markdown preview: SVG, style, script, noscript and template contents go, HTML
 * tags go (block tags leave a space), setext underlines and heading markers go but any other "#" stays (C#), an image or link keeps its text (images first, so a linked
 * image keeps its alt text), a backslash escape keeps its character, and `*_` and backticks go.
 */
export function previewText(markdown: string): string {
  return markdown
    .replace(NON_TEXT, " ")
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
