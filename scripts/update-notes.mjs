import assert from "node:assert/strict";
import { fromMarkdown } from "mdast-util-from-markdown";

// The desktop updater renders plain text. Preserve labels, never link targets.
function plain(node) {
  switch (node.type) {
    case "text":
    case "inlineCode":
    case "code":
      return node.value;
    case "break":
      return "\n";
    case "list":
      return node.children.map((item, i) => {
        const marker = node.ordered ? (node.start + i) + "." : "•";
        return marker + " " + plain(item).replaceAll("\n", "\n  ");
      }).join("\n");
    case "listItem":
    case "blockquote":
      return node.children.map(plain).filter(Boolean).join("\n");
    default:
      return node.children?.map(plain).join("") ?? "";
  }
}

export function updateNotes(markdown) {
  const blocks = [];
  for (const node of fromMarkdown(markdown).children) {
    if (node.type === "heading" && node.depth === 1 && !blocks.length) continue;
    const text = plain(node).trim();
    if (node.type === "heading" && node.depth === 2 && text.startsWith("下载")) break;
    if (text) blocks.push(text);
  }
  const notes = blocks.join("\n\n");
  assert(notes.length > 0 && notes.length <= 4000, "Expected 1–4000 characters of update notes");
  return notes;
}
