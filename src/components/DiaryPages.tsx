import { forwardRef, useEffect, useMemo } from "react";
import { Feather } from "lucide-react";
import ReactMarkdown from "react-markdown";
import diaryBackCover from "../assets/diary-cover-back.svg";
import diaryFrontCover from "../assets/diary-cover-front.svg";
import type { BookLayout, DiaryVariant } from "../lib/diaryPagination";
import { formatDiaryDate } from "../lib/format";
import type { DiaryEntry, FeedbackKind } from "../types";

export type DiaryFilter = "all" | FeedbackKind;

// PageFlip needs a stable array of ref-forwarding leaves between page turns.
export function useDiaryPages(
  bookLayout: BookLayout | undefined,
  diaries: DiaryEntry[],
  filter: DiaryFilter,
  visitMemory: (id: string) => void,
) {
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

  const byId = useMemo(() => new Map(diaries.map(entry => [entry.id, entry])), [diaries]);
  return useMemo(() => [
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
