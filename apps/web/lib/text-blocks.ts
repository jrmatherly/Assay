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

/** Plain text for a short Markdown preview: a link or image keeps its text, and `#*_` and backticks go. */
export function previewText(markdown: string): string {
  return markdown.replace(/!?\[([^\]]*)\]\([^)\s]*\)/g, "$1").replace(/[#*_`]/g, "");
}
