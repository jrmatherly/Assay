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

// A card shows about 300 characters; the cap also bounds the link regexes, which rescan on every unmatched "[".
const PREVIEW_CHARS = 1000;
// [text](url), where text and url may hold backslash escapes such as \] and \( (turndown writes them).
const IMAGE = /!\[((?:\\.|[^\]\\])*)\]\((?:\\.|[^)\\])*\)/g;
const LINK = /\[((?:\\.|[^\]\\])*)\]\((?:\\.|[^)\\])*\)/g;

/**
 * Plain text for a short Markdown preview: an image or link keeps its text (images first, so a linked
 * image keeps its alt text), a backslash escape keeps its character, and `#*_` and backticks go.
 */
export function previewText(markdown: string): string {
  return markdown
    .slice(0, PREVIEW_CHARS)
    .replace(IMAGE, "$1")
    .replace(LINK, "$1")
    .replace(/(\\.)|[#*_`]/g, (_, escaped?: string) => (escaped ? escaped.charAt(1) : ""));
}
