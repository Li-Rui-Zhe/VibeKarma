import { useEffect, useRef, useState } from "react";
import rewardFlatbread from "../assets/reward-flatbread.png";
import {
  playPieRevealTone, startPencilScratchTone, stopPencilScratchTone,
  updatePencilScratchTone, type PencilScratchTone,
} from "../lib/overlayAudio";
import { buildRewardShape, type RewardShape, type RewardShapePoint as Point } from "../lib/rewardShape";
import { OverlaySurface, type GestureProps } from "./OverlaySurface";

interface RewardReveal extends RewardShape {
  x: number;
  y: number;
}

export function RewardOverlay({ onFinish }: GestureProps) {
  const [pointer, setPointer] = useState({ x: 0, y: 0 });
  const [drawing, setDrawing] = useState(false);
  const [rewardPath, setRewardPath] = useState<Point[]>([]);
  const [rewardReveal, setRewardReveal] = useState<RewardReveal | null>(null);
  const [drawHint, setDrawHint] = useState("按住左键画圈，松手完成");
  const drawingRef = useRef<Point[]>([]);
  const pencilScratch = useRef<PencilScratchTone | null>(null);
  const lastPencilSoundAt = useRef(0);

  const finishTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => {
    stopPencilScratchTone(pencilScratch.current);
    window.clearTimeout(finishTimer.current);
  }, []);

  function resetDrawing() {
    if (rewardReveal) return;
    stopPencilScratchTone(pencilScratch.current);
    pencilScratch.current = null;
    drawingRef.current = [];
    setDrawing(false);
    setRewardPath([]);
    setDrawHint("按住左键画圈，松手完成");
  }

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (rewardReveal || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const start = { x: event.clientX, y: event.clientY };
    drawingRef.current = [start];
    stopPencilScratchTone(pencilScratch.current);
    pencilScratch.current = startPencilScratchTone();
    lastPencilSoundAt.current = event.timeStamp;
    setRewardPath([start]);
    setDrawing(true);
    setDrawHint("继续画，松手就兑现");
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (rewardReveal) return;
    const next = { x: event.clientX, y: event.clientY };
    setPointer(next);
    if (!drawing) return;
    const last = drawingRef.current[drawingRef.current.length - 1];
    const distance = last ? Math.hypot(next.x - last.x, next.y - last.y) : 0;
    if (last && distance < 4) return;
    const elapsed = Math.max(8, event.timeStamp - lastPencilSoundAt.current);
    updatePencilScratchTone(pencilScratch.current, distance / elapsed);
    lastPencilSoundAt.current = event.timeStamp;
    drawingRef.current = [...drawingRef.current, next];
    setRewardPath(drawingRef.current);
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!drawing || rewardReveal) return;
    setDrawing(false);
    stopPencilScratchTone(pencilScratch.current);
    pencilScratch.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    const points = drawingRef.current;
    const length = pathLength(points);
    const shape = buildRewardShape(points);
    if (length < 70 || !shape) {
      drawingRef.current = [];
      setRewardPath([]);
      setDrawHint("轮廓太小或太薄，再画饱满一点");
      return;
    }

    const x = Math.min(
      window.innerWidth - shape.renderWidth / 2 - 12,
      Math.max(shape.renderWidth / 2 + 12, shape.centerX),
    );
    const y = Math.min(
      window.innerHeight - shape.renderHeight / 2 - 12,
      Math.max(shape.renderHeight / 2 + 12, shape.centerY),
    );
    setRewardReveal({ ...shape, x, y });
    playPieRevealTone();
    finishTimer.current = window.setTimeout(() => onFinish({ kind: "reward", x, y }), 1880);
  };

  return (
    <OverlaySurface
      kind="reward"
      hint={rewardReveal ? null : `${drawHint} · Esc 取消`}
      locked={Boolean(rewardReveal)}
      onFinish={onFinish}
      onPointerMove={handlePointerMove}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={resetDrawing}
    >
      {rewardPath.length > 0 && (
        <svg className={`pie-drawing-layer${rewardReveal ? " is-fading" : ""}`} aria-hidden="true">
          <polyline points={rewardPath.map((point) => `${point.x},${point.y}`).join(" ")} />
        </svg>
      )}

      {!rewardReveal && (
        <div
          className={`tool-cursor ${drawing ? "is-drawing" : ""}`}
          style={{ left: pointer.x, top: pointer.y }}
          aria-hidden="true"
        >
          <PencilCursor />
        </div>
      )}

      {rewardReveal && (
        <div
          className="reward-pie-impact"
          style={{
            left: rewardReveal.x,
            top: rewardReveal.y,
            "--pie-width": `${rewardReveal.renderWidth}px`,
            "--pie-height": `${rewardReveal.renderHeight}px`,
            "--pie-size": `${Math.max(rewardReveal.renderWidth, rewardReveal.renderHeight)}px`,
          } as React.CSSProperties}
          aria-hidden="true"
        >
          <span className="reward-pie-impact__halo" />
          <svg
            className="reward-pie-impact__bread"
            viewBox={`0 0 ${rewardReveal.viewWidth} ${rewardReveal.viewHeight}`}
            preserveAspectRatio="none"
          >
            <defs>
              <clipPath id="reward-pie-shape">
                <path d={rewardReveal.path} />
              </clipPath>
              <radialGradient id="reward-pie-base" cx="44%" cy="38%" r="72%">
                <stop offset="0%" stopColor="#ffd972" />
                <stop offset="62%" stopColor="#eeb044" />
                <stop offset="100%" stopColor="#b96a16" />
              </radialGradient>
            </defs>
            <path className="reward-pie-impact__crust" d={rewardReveal.path} />
            <g clipPath="url(#reward-pie-shape)">
              <rect width="100%" height="100%" fill="url(#reward-pie-base)" />
              <image
                className="reward-pie-impact__texture"
                href={rewardFlatbread}
                x={-rewardReveal.viewWidth * 0.25}
                y={-rewardReveal.viewHeight * 0.25}
                width={rewardReveal.viewWidth * 1.5}
                height={rewardReveal.viewHeight * 1.5}
                preserveAspectRatio="xMidYMid slice"
              />
              <rect className="reward-pie-impact__glaze" width="100%" height="100%" />
            </g>
            <path className="reward-pie-impact__rim" d={rewardReveal.path} />
          </svg>
          <span className="reward-pie-impact__steam reward-pie-impact__steam--one" />
          <span className="reward-pie-impact__steam reward-pie-impact__steam--two" />
          <span className="reward-pie-impact__crumb reward-pie-impact__crumb--one" />
          <span className="reward-pie-impact__crumb reward-pie-impact__crumb--two" />
          <span className="reward-pie-impact__crumb reward-pie-impact__crumb--three" />
          <strong className="reward-pie-impact__message">这饼，居然落地了</strong>
        </div>
      )}
    </OverlaySurface>
  );
}

function PencilCursor() {
  return (
    <svg className="pencil-cursor" viewBox="0 0 72 72" role="presentation">
      <path className="pencil-cursor__shadow" d="M18 58 52 24" />
      <path className="pencil-cursor__body" d="m17 53 35-35 9 9-35 35-13 4Z" />
      <path className="pencil-cursor__band" d="m48 22 9 9" />
      <path className="pencil-cursor__wood" d="m13 66 4-13 9 9Z" />
      <path className="pencil-cursor__lead" d="m13 66 2-6 4 4Z" />
    </svg>
  );
}

function pathLength(points: Point[]) {
  return points.slice(1).reduce((total, point, index) => {
    const previous = points[index];
    return total + Math.hypot(point.x - previous.x, point.y - previous.y);
  }, 0);
}
