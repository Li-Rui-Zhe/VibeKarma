import type { DiaryEntry } from "../types";
import { formatDiaryDate } from "./format";

export type DiaryVariant = "reward" | "correction" | "plain";

function diaryVariant(diary: DiaryEntry): DiaryVariant {
  if (diary.kind.includes("奖励")) return "reward";
  if (diary.kind.includes("挨打")) return "correction";
  return "plain";
}

interface DiarySheet {
  type: "diary";
  id: string;
  diary: DiaryEntry;
  body: string;
  partIndex: number;
  hasNextPart: boolean;
  variant: DiaryVariant;
  pageNumber: number;
}

interface BlankSheet {
  type: "blank";
  id: string;
}

type BookSheet = DiarySheet | BlankSheet;

const DIARY_PAGE_CHAR_LIMIT = 330;
const PARAGRAPH_LAYOUT_COST = 8;
const MIN_PAGE_FRAGMENT = 18;
const PAGE_FOOTER_CLEARANCE = 12;
const measuredPaginationCache = new Map<string, string[]>();
let diaryFonts: Promise<void> | undefined;

function prepareDiaryFonts() {
  diaryFonts ??= document.fonts.load('22px "CEF Fonts CJK"', "反省日记")
    .then(() => undefined, () => undefined);
  return diaryFonts;
}

export async function prepareDiaryBook(diaries: DiaryEntry[]) {
  await prepareDiaryFonts();
  for (const diary of diaries) paginateDiaryForRenderedPage(diary);
}

export interface BookLayout {
  sheets: BookSheet[];
  latestPage: number;
  openSpreadLeftPage: number;
  contentPageCount: number;
  physicalPageCount: number;
  key: string;
}

export function getDiarySpread(layout: BookLayout, id: string): number | null {
  const index = layout.sheets.findIndex(sheet => sheet.type === "diary" && sheet.diary.id === id);
  return index < 0 ? null : index - index % 2 + 1;
}

export function buildBookSheets(
  diaries: DiaryEntry[],
  paginator: (diary: DiaryEntry) => string[] = (diary) => paginateDiaryBody(diary.body),
): BookLayout {
  if (!diaries.length) {
    return {
      sheets: [] as BookSheet[],
      latestPage: 1,
      openSpreadLeftPage: 1,
      contentPageCount: 0,
      physicalPageCount: 4,
      key: "empty",
    };
  }

  const groups = diaries.map((diary) => {
    const parts = paginator(diary);
    const variant = diaryVariant(diary);
    return parts.map<DiarySheet>((body, partIndex) => ({
      type: "diary",
      id: `${diary.id}-part-${partIndex}`,
      diary,
      body,
      partIndex,
      hasNextPart: partIndex < parts.length - 1,
      variant,
      pageNumber: 0,
    }));
  });

  const latestGroupIndex = groups.length - 1;
  let latestSheetIndex = groups
    .slice(0, latestGroupIndex)
    .reduce((total, group) => total + group.length, 0);
  const sheets: BookSheet[] = groups.flat();

  // 封面是第 0 页；展开后奇数页在左、偶数页在右。
  // 若最新日记原本会落在左侧，只在整本日记最前面加一张扉页。
  // 这样既能让上一篇在左、刚写的日记在右，也不会在最近日记之间夹空白页。
  if ((latestSheetIndex + 1) % 2 !== 0) {
    sheets.unshift({
      type: "blank",
      id: `front-flyleaf-${diaries.at(-1)?.id ?? "diary"}`,
    });
    latestSheetIndex += 1;
  }

  let contentPageCount = 0;
  for (const sheet of sheets) {
    if (sheet.type === "diary") {
      contentPageCount += 1;
      sheet.pageNumber = contentPageCount;
    }
  }

  // showCover 只会在封底位于奇数物理索引时把它单独合上。
  // 正文张数为奇数时补一张不编号的后衬页，避免封底与最后一页正文并排出现。
  if (sheets.length % 2 !== 0) {
    sheets.push({
      type: "blank",
      id: `back-flyleaf-${diaries.at(-1)?.id ?? "diary"}`,
    });
  }

  const latestPage = latestSheetIndex + 1;
  return {
    sheets,
    latestPage,
    openSpreadLeftPage: Math.max(1, latestPage - 1),
    contentPageCount,
    physicalPageCount: sheets.length + 2,
    key: diaries.map((diary) => `${diary.id}:${diary.generatedByCodex}`).join("-") + "-" + sheets.map((sheet) => (
      sheet.type === "diary" ? sheet.body.length : "blank"
    )).join("-"),
  };
}

export function getBookProgress(layout: BookLayout, physicalPage: number) {
  const backCoverPage = layout.physicalPageCount - 1;
  if (layout.contentPageCount === 0 || physicalPage <= 0 || physicalPage >= backCoverPage) {
    return null;
  }

  const visibleNumbers = [physicalPage, physicalPage + 1]
    .map((page) => layout.sheets[page - 1])
    .filter((sheet): sheet is DiarySheet => sheet?.type === "diary")
    .map((sheet) => sheet.pageNumber);
  if (!visibleNumbers.length) return null;

  return {
    current: Math.max(...visibleNumbers),
    total: layout.contentPageCount,
  };
}

export function getFirstContentSpreadPage(layout: BookLayout) {
  const sheetIndex = layout.sheets.findIndex((sheet) => sheet.type === "diary");
  if (sheetIndex < 0) return null;

  const physicalPage = sheetIndex + 1;
  return physicalPage % 2 === 0 ? physicalPage - 1 : physicalPage;
}

export function getLastContentSpreadPage(layout: BookLayout) {
  let sheetIndex = layout.sheets.length - 1;
  while (sheetIndex >= 0 && layout.sheets[sheetIndex]?.type !== "diary") {
    sheetIndex -= 1;
  }
  if (sheetIndex < 0) return null;

  const physicalPage = sheetIndex + 1;
  return physicalPage % 2 === 0 ? physicalPage - 1 : physicalPage;
}

export function paginateDiaryBody(body: string): string[] {
  const paragraphs = body
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  if (!paragraphs.length) return [body.trim()];

  const pages: string[] = [];
  let current: string[] = [];
  let currentCost = 0;

  const flush = () => {
    if (!current.length) return;
    pages.push(current.join("\n\n"));
    current = [];
    currentCost = 0;
  };

  for (const originalParagraph of paragraphs) {
    let paragraph = originalParagraph;
    while (paragraph) {
      const paragraphCost = countVisibleChars(paragraph);
      const separatorCost = current.length ? PARAGRAPH_LAYOUT_COST : 0;
      const available = DIARY_PAGE_CHAR_LIMIT - currentCost - separatorCost;

      if (paragraphCost <= available) {
        current.push(paragraph);
        currentCost += paragraphCost + separatorCost;
        break;
      }

      if (current.length && available < MIN_PAGE_FRAGMENT) {
        flush();
        continue;
      }

      const [chunk, rest] = takePageChunk(paragraph, Math.max(available, 1));
      current.push(chunk);
      flush();
      paragraph = rest;
    }
  }

  flush();
  return pages.length ? pages : [body.trim()];
}

function takePageChunk(text: string, limit: number): [string, string] {
  let visible = 0;
  let hardBreak = text.length;
  let softBreak = -1;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (!/\s/.test(character)) visible += 1;
    if (visible >= Math.max(1, limit - 18) && /[。！？!?；;]/.test(character)) {
      softBreak = index + 1;
    }
    if (visible >= limit) {
      hardBreak = index + 1;
      break;
    }
  }

  const breakAt = softBreak > 0 ? softBreak : hardBreak;
  return [text.slice(0, breakAt).trim(), text.slice(breakAt).trim()];
}

function countVisibleChars(text: string) {
  return text.replace(/\s/g, "").length;
}

export function paginateDiaryForRenderedPage(diary: DiaryEntry): string[] {
  const source = diary.body.replace(/\r\n?/g, "\n").trim();
  if (!source || typeof document === "undefined") return [source];
  const cacheKey = diary.id + "\u0000" + diary.title + "\u0000" + source;
  const cached = measuredPaginationCache.get(cacheKey);
  if (cached) return cached.slice();

  const variant = diaryVariant(diary);
  const page = document.createElement("article");
  page.className = "diary-page diary-page--" + variant + " diary-page--standard diary-page--measure";

  const header = document.createElement("header");
  header.className = "diary-page__header";
  const accent = document.createElement("span");
  accent.className = "diary-page__header-accent";
  const metadata = document.createElement("div");
  const kind = document.createElement("p");
  kind.textContent = diary.kind;
  const time = document.createElement("time");
  time.textContent = formatDiaryDate(diary.createdAt);
  metadata.append(kind, time);
  header.append(accent, metadata);

  const title = document.createElement("h2");
  const body = document.createElement("div");
  body.className = "diary-page__body";
  const footer = document.createElement("footer");
  const author = document.createElement("span");
  author.textContent = diary.generatedByCodex ? "Codex 亲笔" : "本地记录";
  const pageNumber = document.createElement("strong");
  pageNumber.textContent = "88";
  footer.append(author, pageNumber);
  page.append(header, title, body, footer);
  document.body.append(page);

  const pages: string[] = [];
  let remaining = source;
  let partIndex = 0;

  try {
    while (remaining) {
      title.textContent = diary.title + (partIndex > 0 ? "（续）" : "");
      let low = 1;
      let high = remaining.length;
      let best = 0;

      while (low <= high) {
        const middle = Math.floor((low + high) / 2);
        const candidate = remaining.slice(0, middle).trimEnd();
        const hasNextPart = remaining.slice(middle).trim().length > 0;
        renderMeasuredDiaryBody(body, candidate, hasNextPart);

        const footerTop = footer.getBoundingClientRect().top;
        const bodyBottom = body.getBoundingClientRect().bottom;
        if (bodyBottom <= footerTop - PAGE_FOOTER_CLEARANCE) {
          best = middle;
          low = middle + 1;
        } else {
          high = middle - 1;
        }
      }

      const maximumBreak = Math.max(1, best);
      const breakAt = best >= remaining.length
        ? remaining.length
        : findNearbyReadingBreak(remaining, maximumBreak);
      pages.push(remaining.slice(0, breakAt).trim());
      remaining = remaining.slice(breakAt).trim();
      partIndex += 1;
    }
  } finally {
    page.remove();
  }

  const result = pages.length ? pages : [source];
  measuredPaginationCache.set(cacheKey, result);
  return result.slice();
}

function renderMeasuredDiaryBody(container: HTMLDivElement, text: string, hasNextPart: boolean) {
  container.replaceChildren();
  container.classList.toggle("diary-page__body--has-continuation", hasNextPart);

  const paragraphs = text
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  for (const paragraph of paragraphs) {
    const element = document.createElement("p");
    element.textContent = paragraph;
    container.append(element);
  }

  if (hasNextPart) {
    const continuation = document.createElement("span");
    continuation.className = "diary-page__continue";
    const label = document.createElement("span");
    label.textContent = "还有后续";
    const dots = document.createElement("b");
    dots.textContent = "…";
    continuation.append(label, dots);
    container.append(continuation);
  }
}

function findNearbyReadingBreak(text: string, maximum: number) {
  const minimum = Math.max(1, maximum - 14);
  for (let index = maximum; index >= minimum; index -= 1) {
    if (/[。！？!?；;]/.test(text[index - 1] ?? "")) return index;
  }
  for (let index = maximum; index >= minimum; index -= 1) {
    if (/\s/.test(text[index - 1] ?? "")) return index;
  }
  return maximum;
}
