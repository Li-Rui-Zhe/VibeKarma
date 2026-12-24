import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import type { BookLayout } from "../lib/diaryPagination";

interface FlipBookHandle {
  pageFlip: () => {
    flipNext: (corner?: "top" | "bottom") => void;
    flipPrev: (corner?: "top" | "bottom") => void;
    turnToPage: (page: number) => void;
    getRender: () => { update: () => void };
    getFlipController: () => {
      getCalculation: () => {
        getDirection: () => 0 | 1;
        getFlippingProgress: () => number;
        getPosition: () => { x: number; y: number } | undefined;
      } | null;
    };
  } | undefined;
}

export function useBookMotion(bookLayout: BookLayout | undefined, currentPage: number, flipState: string) {
  const bookRef = useRef<FlipBookHandle | null>(null);
  const renderRef = useRef<HTMLDivElement | null>(null);
  const [reduceMotion] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)"));
  const position = currentPage === 0 ? "front"
    : bookLayout && currentPage === bookLayout.physicalPageCount - 1 ? "back" : "spread";
  const coverResting = position !== "spread" && flipState === "read";
  const turning = flipState === "flipping";
  const coverTurning = position !== "spread" && turning;
  const canCloseFront = bookLayout !== undefined && currentPage === 1;
  const canCloseBack = bookLayout !== undefined && currentPage === bookLayout.physicalPageCount - 3;

  // Resize the leaves in PageFlip's coordinate space. Only the printed content
  // scales from its fixed pagination size, so the hit area follows the paper.
  useLayoutEffect(() => {
    const render = renderRef.current;
    if (!render) return;
    const fit = () => {
      render.style.setProperty("--print-scale", String(render.clientWidth / 800));
      bookRef.current?.pageFlip()?.getRender()?.update();
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(render);
    return () => observer.disconnect();
  }, [bookLayout]);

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
          paintCover(render, side, opening, dragging, fold.getFlippingProgress());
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

  return {
    bookRef, renderRef, position, turning, coverResting, coverTurning,
    tiltCover, releaseCoverPointer, flippingTime: reduceMotion.matches ? 100 : 720,
  };
}

function paintCover(
  render: HTMLDivElement,
  side: "front" | "back",
  opening: boolean,
  dragging: boolean,
  percent: number,
) {
  // Programmatic flips start 1/10 of the page height in from the corner.
  // Normalize that offset to avoid jumping straight to a partly open lid.
  const progress = Math.min(1, percent / 100);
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

function smoothStep(value: number) {
  const amount = Math.min(1, Math.max(0, value));
  return amount * amount * (3 - 2 * amount);
}
