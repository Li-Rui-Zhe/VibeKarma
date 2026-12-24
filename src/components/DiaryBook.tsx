import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Text,
} from "lucide-react";
import HTMLFlipBook from "react-pageflip";
import { useBookMotion } from "../hooks/useBookMotion";
import { useDiaryPages, type DiaryFilter } from "./DiaryPages";
import {
  buildBookSheets, getBookProgress, getDiarySpread, getFirstContentSpreadPage,
  getLastContentSpreadPage, paginateDiaryForRenderedPage, type BookLayout,
} from "../lib/diaryPagination";
import { formatDiaryDate } from "../lib/format";
import type { DiaryEntry } from "../types";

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
  const [currentPage, setCurrentPage] = useState(1);
  const [flipState, setFlipState] = useState("read");
  const previousRef = useRef<HTMLButtonElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const filtered = useMemo(
    () =>
      diaries
        .filter((diary) => {
          if (filter === "reward") return diary.kind.includes("奖励");
          if (filter === "correction") return diary.kind.includes("挨打");
          return true;
        })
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
  const {
    bookRef, renderRef, position, turning, coverResting, coverTurning,
    tiltCover, releaseCoverPointer, flippingTime,
  } = useBookMotion(bookLayout, currentPage, flipState);
  const singleColumn = preferSingle ?? narrow;
  const readingColumn = singleColumn && position === "spread";
  const front = position === "front";
  const guideDate = position === "spread" ? undefined : filtered.at(front ? 0 : -1)?.createdAt;
  const pageLabel = position === "front" ? "封面" : position === "back" ? "封底"
    : progress ? `${progress.current} / ${progress.total}` : "暂无正文";
  const pages = useDiaryPages(bookLayout, diaries, filter, visitMemory);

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
                flippingTime={flippingTime}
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
