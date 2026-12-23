import { forwardRef, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { PointerEvent } from "react";
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Feather,
  Text,
} from "lucide-react";
import HTMLFlipBook from "react-pageflip";
import ReactMarkdown from "react-markdown";
import diaryBackCover from "../assets/diary-cover-back.svg";
import diaryFrontCover from "../assets/diary-cover-front.svg";
import { formatDiaryDate } from "../lib/format";
import type { DiaryEntry } from "../types";

type DiaryFilter = "all" | "correction" | "reward";
type DiaryVariant = "reward" | "correction" | "plain";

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

export function prepareDiaryFonts() {
  diaryFonts ??= document.fonts.load('22px "CEF Fonts CJK"', "反省日记")
    .then(() => undefined, () => undefined);
  return diaryFonts;
}

export async function prepareDiaryBook(diaries: DiaryEntry[]) {
  await prepareDiaryFonts();
  for (const diary of diaries) paginateDiaryForRenderedPage(diary);
}

interface FlipBookHandle {
  pageFlip: () => {
    flipNext: (corner?: "top" | "bottom") => void;
    flipPrev: (corner?: "top" | "bottom") => void;
    turnToPage: (page: number) => void;
    getFlipController: () => {
      getCalculation: () => {
        getDirection: () => 0 | 1;
        getFlippingProgress: () => number;
        getPosition: () => { x: number; y: number } | undefined;
      } | null;
    };
  } | undefined;
}

interface BookLayout {
  sheets: BookSheet[];
  latestPage: number;
  openSpreadLeftPage: number;
  contentPageCount: number;
  physicalPageCount: number;
  key: string;
}

interface DiaryBookProps {
  diaries: DiaryEntry[];
  onBack: () => void;
}

export function DiaryBook({ diaries, onBack }: DiaryBookProps) {
  const [filter, setFilter] = useState<DiaryFilter>("all");
  // Below this size a fitted two-page spread would shrink the body below 11px.
  const [narrowQuery] = useState(() => window.matchMedia("(max-width: 760px), (max-height: 564px)"));
  const [narrow, setNarrow] = useState(narrowQuery.matches);
  const [preferSingle, setPreferSingle] = useState<boolean | null>(null);
  const [reduceMotion] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)"));
  // PageFlip keeps both covers display:none until their first turn. Warm the
  // SVGs while the reader is open so the first visible frame has artwork.
  useEffect(() => {
    const covers = [diaryFrontCover, diaryBackCover].map(src => {
      const image = new Image();
      image.src = src;
      void image.decode().catch(() => {});
      return image;
    });
    return () => covers.forEach(image => image.removeAttribute("src"));
  }, []);
  const [currentPage, setCurrentPage] = useState(1);
  const [flipState, setFlipState] = useState("read");
  const bookRef = useRef<FlipBookHandle | null>(null);
  const previousRef = useRef<HTMLButtonElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const renderRef = useRef<HTMLDivElement | null>(null);
  const filtered = useMemo(
    () =>
      diaries
        .filter((diary) => {
          if (filter === "reward") return diary.kind.includes("奖励");
          if (filter === "correction") return diary.kind.includes("挨打");
          return true;
        })
        .slice()
        .reverse(),
    [diaries, filter],
  );
  const [bookLayout, setBookLayout] = useState<BookLayout>();
  const progress = bookLayout && getBookProgress(bookLayout, currentPage);
  const firstContentPage = bookLayout ? getFirstContentSpreadPage(bookLayout) : null;
  const lastContentPage = bookLayout ? getLastContentSpreadPage(bookLayout) : null;
  const [destination, setDestination] = useState<{ id: string; visit: number }>();
  const targetPage = destination && filter === "all" && bookLayout
    ? getDiarySpread(bookLayout, destination.id) : null;
  const startPage = targetPage ?? bookLayout?.latestPage ?? 1;
  const initialLeftPage = targetPage ?? bookLayout?.openSpreadLeftPage ?? 1;
  const byId = useMemo(() => new Map(diaries.map(entry => [entry.id, entry])), [diaries]);
  const visitMemory = useCallback((id: string) => {
    setDestination(prev => ({ id, visit: (prev?.visit ?? 0) + 1 }));
    setFilter("all");
  }, []);
  const focusMemory = useCallback(() => {
    if (!destination) return;
    const entries = document.querySelectorAll<HTMLElement>(".book-column article, .flip-book article");
    const entry = Array.from(entries).find(el => el.dataset.diaryId === destination.id);
    entry?.focus({ preventScroll: true });
    if (entry?.closest(".book-column")) entry.scrollIntoView({ block: "start" });
  }, [destination]);
  const position = currentPage === 0 ? "front"
    : bookLayout && currentPage === bookLayout.physicalPageCount - 1 ? "back" : "spread";
  const singleColumn = preferSingle ?? narrow;
  const readingColumn = singleColumn && position === "spread";
  const coverResting = position !== "spread" && flipState === "read";
  const turning = flipState === "flipping";
  const coverTurning = position !== "spread" && turning;
  const canCloseFront = bookLayout !== undefined && currentPage === 1;
  const canCloseBack = bookLayout !== undefined && currentPage === bookLayout.physicalPageCount - 3;
  const front = position === "front";
  const guideDate = position === "spread" ? undefined : filtered.at(front ? 0 : -1)?.createdAt;
  const pageLabel = position === "front" ? "封面" : position === "back" ? "封底"
    : progress ? `${progress.current} / ${progress.total}` : "暂无正文";
  const pages = useMemo(() => [
    <DiaryPage variant="cover" key="front-cover">
      <DiaryCover side="front" />
    </DiaryPage>,
    ...(bookLayout?.sheets.length ? bookLayout.sheets.map((sheet) => (
      sheet.type === "blank" ? <DiaryPage variant="blank" key={sheet.id} /> : (
        <DiaryPage
          diary={sheet.diary}
          memory={sheet.diary.memoryId ? byId.get(sheet.diary.memoryId) : undefined}
          visitMemory={visitMemory}
          body={sheet.body}
          number={sheet.pageNumber}
          partIndex={sheet.partIndex}
          hasNextPart={sheet.hasNextPart}
          variant={sheet.variant}
          key={sheet.id}
        />
      )
    )) : [
      <DiaryPage variant="empty" key="empty-diary-page">
        <Feather size={32} />
        <h2>{filter === "all" ? "还没有日记" : filter === "reward" ? "还没有奖励日记" : "还没有挨打日记"}</h2>
        <p>{filter === "all" ? "回到首页，完成一次反馈就会留下第一篇日记。" : "选择「全部」查看所有日记。"}</p>
      </DiaryPage>,
      <DiaryPage variant="blank" key="empty-back-flyleaf" />,
    ]),
    <DiaryPage variant="back" key="back-cover">
      <DiaryCover side="back" />
    </DiaryPage>,
  ], [bookLayout, filter, byId, visitMemory]);

  useLayoutEffect(() => {
    setBookLayout(buildBookSheets(filtered, paginateDiaryForRenderedPage));
  }, [filtered]);

  useLayoutEffect(() => {
    setCurrentPage(initialLeftPage);
    setFlipState("read");
  }, [filter, initialLeftPage, bookLayout?.key, destination]);

  useEffect(() => {
    const resize = () => setNarrow(narrowQuery.matches);
    narrowQuery.addEventListener("change", resize);
    return () => narrowQuery.removeEventListener("change", resize);
  }, [narrowQuery]);

  // Resize the leaves in PageFlip's coordinate space. Only the printed content
  // scales from its fixed pagination size, so the hit area follows the paper.
  useLayoutEffect(() => {
    const render = renderRef.current;
    if (!render) return;
    const fit = () => render.style.setProperty("--print-scale", String(render.clientWidth / 800));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(render);
    return () => observer.disconnect();
  }, [bookLayout]);

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      if (event.defaultPrevented || event.isComposing || event.metaKey || event.altKey ||
          event.ctrlKey || event.shiftKey || document.querySelector("dialog[open], [aria-modal=true]")) return;
      if (event.target instanceof HTMLElement && event.target.closest("input, textarea, [contenteditable]")) return;
      event.preventDefault();
      const forward = event.key === "ArrowRight";
      if (event.target instanceof HTMLButtonElement && event.target.matches(".diary-filters button")) {
        const tabs = Array.from(event.target.parentElement!.querySelectorAll("button"));
        const next = tabs[(tabs.indexOf(event.target) + (forward ? 1 : -1) + tabs.length) % tabs.length];
        next.focus();
        next.click();
      } else if (flipState === "read" && !event.repeat) {
        (forward ? nextRef : previousRef).current?.click();
      }
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [flipState]);

  useLayoutEffect(() => {
    const render = renderRef.current;
    const controller = bookRef.current?.pageFlip()?.getFlipController();
    const dragging = flipState === "user_fold";
    const opening = position !== "spread";
    if ((!dragging && flipState !== "flipping") || (!opening && !canCloseFront && !canCloseBack) ||
        !render || !controller) return;

    let frame = 0;
    const updateCover = () => {
      const fold = controller.getCalculation();
      if (fold?.getPosition()) {
        // PageFlip reports 0 for forward and 1 for backward.
        const backwards = fold.getDirection() === 1;
        const side = opening ? position
          : backwards ? (canCloseFront ? "front" : null) : (canCloseBack ? "back" : null);
        if (side) {
          // Programmatic flips start 1/10 of the page height in from the corner.
          // Normalize that offset to avoid jumping straight to a partly open lid.
          const progress = Math.min(1, fold.getFlippingProgress() / 100);
          const inset = 520 / (10 * 800);
          const turn = dragging ? progress : smoothStep((progress - inset) / (1 - inset));
          const openness = opening ? turn : 1 - turn;
          render.dataset.coverMotion = side;
          // The engine rotates two separate leaves. Explicitly mask the far face,
          // since WebKit can still paint its perspective-transformed artwork.
          render.dataset.coverFace = openness < 0.5 ? "outside" : "inside";
          render.style.setProperty("--board-lift", String(Math.sin(Math.PI * turn)));
          render.style.setProperty("--cover-openness", String(openness));
          // Keep the block on the desk while the board lifts about the same spine.
          // Flatten the block before the inside face comes into view.
          const pose = smoothStep(1 - openness / 0.46);
          const edgeOn = Math.abs(2 * openness - 1);
          render.style.setProperty("--cover-pose", String(pose));
          render.style.setProperty("--board-print", String(smoothStep((edgeOn - 0.035) / 0.18)));
          render.style.setProperty("--board-projection", Math.max(0, Math.cos(Math.PI * openness)) * 100 + "%");
          render.style.setProperty("--board-shadow", String(smoothStep(openness / 0.09) * smoothStep((0.62 - openness) / 0.32)));
          // Use the same reversible curve for the rim, paper layers and contact shadow.
          render.style.setProperty("--board-contact", String(smoothStep((openness - 0.54) / 0.43)));

          const direction = side === "back" ? 1 : -1;
          // Make room for the turning leaf before it reaches the far side.
          const pan = smoothStep((0.78 - openness) / 0.72);
          if (dragging) {
            // Leave PageFlip's pointer coordinates in place. Move only the painted leaves.
            render.style.setProperty("--cover-drag-pan", String(direction * (pan - (opening ? 1 : 0))));
          } else {
            render.style.setProperty(opening ? "--cover-pan" : "--cover-close-pan", String(opening ? pan : direction * pan));
          }
        }
      }
      frame = window.requestAnimationFrame(updateCover);
    };
    updateCover();
    return () => {
      window.cancelAnimationFrame(frame);
      render.style.removeProperty("--cover-pan");
      render.style.removeProperty("--cover-pose");
      render.style.removeProperty("--cover-close-pan");
      render.style.removeProperty("--cover-drag-pan");
      render.style.removeProperty("--board-lift");
      render.style.removeProperty("--cover-openness");
      render.style.removeProperty("--board-projection");
      render.style.removeProperty("--board-shadow");
      render.style.removeProperty("--board-contact");
      render.style.removeProperty("--board-print");
      delete render.dataset.coverMotion;
      delete render.dataset.coverFace;
    };
  }, [flipState, canCloseFront, canCloseBack, position]);

  function turnPage(action: "next" | "previous" | "first" | "last") {
    const flip = bookRef.current?.pageFlip();
    // A second click can arrive before React commits disabled buttons.
    // PageFlip would finish the ongoing turn and immediately start another.
    if (!flip || !bookLayout || flip.getFlipController().getCalculation()) return;
    const forward = action === "next" || action === "first";
    if ((action === "first" && !front) || (action === "last" && position !== "back")) {
      const jumpTo = action === "first" ? firstContentPage : lastContentPage;
      if (jumpTo === null) return;
      flip.turnToPage(jumpTo);
      setCurrentPage(jumpTo);
    } else if (readingColumn) {
      const target = Math.max(0, Math.min(bookLayout.physicalPageCount - 1, currentPage + (forward ? 2 : -2)));
      flip.turnToPage(target);
    } else if (forward) flip.flipNext("top");
    else flip.flipPrev("top");
  }

  function tiltCover(event: PointerEvent<HTMLDivElement>) {
    if (!coverResting || event.pointerType !== "mouse" || reduceMotion.matches) return;
    const frame = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - frame.left) / (frame.width / 2) - (position === "front" ? 1 : 0);
    const y = (event.clientY - frame.top) / frame.height;
    event.currentTarget.style.setProperty("--cover-pointer-x", String(Math.min(1, Math.max(0, x))));
    event.currentTarget.style.setProperty("--cover-pointer-y", String(Math.min(1, Math.max(0, y))));
  }

  useLayoutEffect(() => {
    if (position === "spread" && !turning) releaseCoverPointer();
  }, [position, turning]);

  function releaseCoverPointer() {
    renderRef.current?.style.removeProperty("--cover-pointer-x");
    renderRef.current?.style.removeProperty("--cover-pointer-y");
  }

  return (
    <section className="diary-stage">
      <div className="book-shell">
        <header className="book-shell__toolbar">
          <button className="book-shell__back" type="button" onClick={onBack} title="返回" aria-label="返回">
            <ChevronLeft size={19} />
          </button>

          <strong className="book-shell__title">Codex 的反省日记</strong>

          <div className="book-shell__tools">
            <span className="book-shell__count">{filtered.length} 篇</span>
            <button
              className="book-shell__layout"
              type="button"
              disabled={turning || position !== "spread"}
              aria-label={singleColumn ? "切换到双页阅读" : "切换到单栏阅读"}
              title={singleColumn ? "双页阅读" : "单栏阅读"}
              onClick={() => setPreferSingle(!singleColumn)}
            >
              {singleColumn ? <BookOpen size={17} /> : <Text size={17} />}
            </button>
          </div>
          <div className="diary-filters" role="tablist" aria-label="日记筛选">
            {([
              ["all", "全部"],
              ["correction", "挨打"],
              ["reward", "奖励"],
            ] as const).map(([value, label]) => (
              <button
                className={filter === value ? "is-active" : ""}
                type="button"
                role="tab"
                aria-selected={filter === value}
                tabIndex={filter === value ? 0 : -1}
                onClick={() => {
                  setDestination(undefined);
                  setFilter(value);
                }}
                key={value}
              >
                {label}
              </button>
            ))}
          </div>
        </header>

        <div className="book-area" data-position={position}>
          <button
            ref={previousRef}
            className="book-nav book-nav--previous"
            type="button"
            onClick={() => turnPage("previous")}
            disabled={!bookLayout || currentPage <= 0 || turning}
            aria-label="上一页"
            title="上一页（←）"
          >
            <ChevronLeft size={23} />
          </button>

          {readingColumn && bookLayout && (
            <section key={`${filter}-${currentPage}`} className="book-column" tabIndex={0} aria-label="日记正文">
              {pages.slice(currentPage, currentPage + 2)}
            </section>
          )}
          {bookLayout && (
            <div
              className="book-render"
              inert={readingColumn}
              ref={renderRef}
              data-position={position}
              data-flipping={flipState === "flipping"}
              data-cover-resting={coverResting}
              data-cover-turning={coverTurning}
              onMouseLeave={coverResting ? releaseCoverPointer : undefined}
              onPointerMove={tiltCover}
            >
              <div className="book-opening-spread" aria-hidden="true">
                {pages[initialLeftPage]}
                {pages[initialLeftPage + 1]}
              </div>
              <HTMLFlipBook
                key={`diary-book-${filter}-${bookLayout.key}-${destination?.visit ?? 0}`}
                ref={bookRef}
                className="flip-book"
                style={{}}
                width={400}
                height={520}
                size="stretch"
                minWidth={120}
                maxWidth={400}
                minHeight={156}
                maxHeight={520}
                startPage={startPage}
                drawShadow
                flippingTime={reduceMotion.matches ? 100 : 720}
                usePortrait={false}
                startZIndex={0}
                autoSize
                maxShadowOpacity={0.20}
                showCover
                mobileScrollSupport
                clickEventForward
                useMouseEvents
                swipeDistance={28}
                showPageCorners={false}
                disableFlipByClick={false}
                onInit={focusMemory}
                onFlip={(event) => setCurrentPage(Number(event.data))}
                onChangeState={({ data, object }) => {
                  if (data !== "read") {
                    setFlipState(String(data));
                    return;
                  }
                  // PageFlip replaces the turning leaves in this same frame.
                  // Commit the resting pose before WebKit paints the new spread.
                  flushSync(() => {
                    setCurrentPage(object.getCurrentPageIndex());
                    setFlipState("read");
                  });
                }}
              >
                {pages}
              </HTMLFlipBook>
            </div>
          )}

          {position !== "spread" && bookLayout && (
            <div className="book-cover-guide" inert={!coverResting}>
              <div className="book-cover-guide__label">
                <BookOpen size={16} aria-hidden="true" />
                {guideDate ? (front ? "第一篇" : "最近一篇") : "反省日记"}
              </div>
              <h2>{guideDate ? (front ? "从头翻阅" : "已到书末") : "日记还空着"}</h2>
              <p>{guideDate ? <time dateTime={guideDate}>{formatDiaryDate(guideDate)}</time>
                : filter === "all" ? "完成一次反馈，写下第一篇日记。" : "当前筛选下还没有日记。"}</p>
              <button
                className="book-cover-guide__action"
                type="button"
                onClick={() => turnPage(front ? "next" : "previous")}
              >
                {!front && <ChevronLeft size={16} />}
                {front ? "翻开日记" : "翻回内页"}
                {front && <ChevronRight size={16} />}
              </button>
            </div>
          )}

          <button
            ref={nextRef}
            className="book-nav book-nav--next"
            type="button"
            onClick={() => turnPage("next")}
            disabled={!bookLayout || currentPage >= bookLayout.physicalPageCount - 1 || turning}
            aria-label="下一页"
            title="下一页（→）"
          >
            <ChevronRight size={23} />
          </button>
        </div>

        <footer className="book-shell__footer">
          <button
            className="book-page-jump book-first-page"
            type="button"
            onClick={() => turnPage("first")}
            disabled={firstContentPage === null || currentPage === firstContentPage || turning}
            aria-label="跳转到第一面正文"
            title="跳转到第一面正文"
          >
            <ChevronsLeft size={14} />
            <span>第一页</span>
          </button>
          <div className="book-progress">
            <strong aria-live="polite">{pageLabel}</strong>
            {progress && (
              <span className="book-progress__track" aria-hidden="true">
                <span style={{ transform: `scaleX(${progress.current / progress.total})` }} />
              </span>
            )}
          </div>
          <button
            className="book-page-jump book-last-page"
            type="button"
            onClick={() => turnPage("last")}
            disabled={lastContentPage === null || currentPage === lastContentPage || turning}
            aria-label="跳转到最后一面正文"
            title="跳转到最后一面正文"
          >
            <span>最后一页</span>
            <ChevronsRight size={14} />
          </button>
        </footer>
      </div>
    </section>
  );
}

function smoothStep(value: number) {
  const amount = Math.min(1, Math.max(0, value));
  return amount * amount * (3 - 2 * amount);
}

function DiaryCover({ side }: { side: "front" | "back" }) {
  const front = side === "front";
  return (
    <>
      <div className="book-cover__block" aria-hidden="true">
        <span className="book-cover__edge book-cover__edge--fore" />
        <span className="book-cover__edge book-cover__edge--foot" />
        <span className="book-cover__edge book-cover__edge--rear" />
      </div>
      <div className="book-cover__model">
        <img className="book-cover__image" src={front ? diaryFrontCover : diaryBackCover}
          alt={front ? "Codex 的反省日记封面" : "Codex 的反省日记封底"} draggable={false} />
        <span className="book-cover__edge book-cover__edge--fore" aria-hidden="true" />
        <span className="book-cover__edge book-cover__edge--foot" aria-hidden="true" />
      </div>
    </>
  );
}

interface DiaryPageProps {
  children?: React.ReactNode;
  diary?: DiaryEntry;
  memory?: DiaryEntry;
  visitMemory?: (id: string) => void;
  body?: string;
  number?: React.ReactNode;
  partIndex?: number;
  hasNextPart?: boolean;
  variant: "cover" | "back" | "empty" | "blank" | DiaryVariant;
}

const DiaryPage = forwardRef<HTMLDivElement, DiaryPageProps>(function DiaryPage(
  { children, diary, memory, visitMemory, body, number, partIndex = 0, hasNextPart = false, variant },
  ref,
) {
  if (!diary) {
    if (variant === "blank") {
      return (
        <div className="diary-page diary-page--blank" ref={ref}>
          <svg className="flyleaf-imprint" viewBox="0 0 144 124" fill="none" aria-hidden="true">
            <g stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="72" cy="47" r="42" opacity=".42" />
              <path d="M35 39a38 38 0 0 1 74 0M39 66a38 38 0 0 0 66 0" opacity=".55" />
              <path d="M43 57q16-3 29 6 13-9 29-6v15q-16-2-29 6-13-8-29-6zM72 63v15" strokeWidth="1.6" />
              <path d="M48 62q9-1 19 5m10 0q10-6 19-5M48 66q9-1 19 5m10 0q10-6 19-5" />
              <path d="M68 58Q74 26 103 19q-2 9-8 16l-7 3 4 1Z" fill="currentColor" fillOpacity=".32" />
              <path d="M65 63q11-24 33-40M76 46l1-7m4 2 5-2" strokeWidth="1.4" />
            </g>
            <g fill="currentColor">
              <path d="m51 32 1.7 5.3L58 39l-5.3 1.7L51 46l-1.7-5.3L44 39l5.3-1.7ZM99 44l1 3 3 1-3 1-1 3-1-3-3-1 3-1Z" />
              <text x="74" y="111" textAnchor="middle" fontSize="10" fontWeight="600" letterSpacing="3">VIBEKARMA</text>
            </g>
          </svg>
        </div>
      );
    }
    return (
      <div className={`diary-page diary-page--${variant}`} ref={ref} data-density="hard">
        <div className="diary-page__special">{children}</div>
      </div>
    );
  }

  const pageBody = body ?? diary.body;
  return (
    <article className={`diary-page diary-page--${variant} diary-page--standard`} ref={ref} data-diary-id={diary.id} tabIndex={-1}>
      <div className="diary-page__print">
        <div className="paper-lines" aria-hidden="true" />
        <header className="diary-page__header">
          <span className="diary-page__header-accent" aria-hidden="true" />
          <div>
            <p>{diary.kind}</p>
            <time>{formatDiaryDate(diary.createdAt)}</time>
          </div>
        </header>
        <h2>{diary.title}{partIndex > 0 ? "（续）" : ""}</h2>
        <div className={`diary-page__body${hasNextPart ? " diary-page__body--has-continuation" : ""}`}>
          {diary.generatedByCodex ? <ReactMarkdown>{pageBody}</ReactMarkdown> : <p>{pageBody}</p>}
          {hasNextPart ? (
            <span className="diary-page__continue" title="下一页还有后续" aria-label="下一页还有后续">
              <span>还有后续</span>
              <b aria-hidden="true">…</b>
            </span>
          ) : null}
        </div>
        <footer>
          {memory && visitMemory && !hasNextPart ? (
            <button className="diary-memory" type="button" title={memory.title}
              onClick={() => visitMemory(memory.id)}>
              翻到那天 · {memory.createdAt.slice(0, 10)}
            </button>
          ) : <span>{diary.generatedByCodex ? "Codex 亲笔" : "本地记录"}</span>}
          <strong>{number}</strong>
        </footer>
      </div>
    </article>
  );
});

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
    const variant: DiaryVariant = diary.kind.includes("奖励")
      ? "reward"
      : diary.kind.includes("挨打")
        ? "correction"
        : "plain";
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

function paginateDiaryForRenderedPage(diary: DiaryEntry): string[] {
  const source = diary.body.replace(/\r\n?/g, "\n").trim();
  if (!source || typeof document === "undefined") return [source];
  const cacheKey = diary.id + "\u0000" + diary.title + "\u0000" + source;
  const cached = measuredPaginationCache.get(cacheKey);
  if (cached) return cached.slice();

  const variant: DiaryVariant = diary.kind.includes("奖励")
    ? "reward"
    : diary.kind.includes("挨打")
      ? "correction"
      : "plain";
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
