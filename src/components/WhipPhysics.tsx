import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { createWhipSimulation, maxWhipLength, type Point, type WhipPhase, type WhipStrike } from "../lib/whipSimulation";

interface WhipPhysicsProps {
  phase: WhipPhase;
  targetRef: RefObject<Point>;
  onStrike: (strike: WhipStrike) => void;
  onDropped: () => void;
}

// The stretched rope fits in this square in any orientation. Allow space
// for the spline control points, rounded caps and antialiasing on both ends.
const padding = 24;
const canvasLimit = maxWhipLength + 2 * padding;

export function WhipPhysics({ phase, targetRef, onStrike, onDropped }: WhipPhysicsProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const controls = useRef({ phase, onStrike, onDropped });

  useLayoutEffect(() => {
    controls.current = { phase, onStrike, onDropped };
  }, [phase, onStrike, onDropped]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const context = canvas.getContext("2d");
    if (!context) return undefined;

    let frame = 0;
    const simulation = createWhipSimulation(targetRef.current, performance.now());
    const { nodes } = simulation;
    const widths = nodes.slice(1).map((_, index) =>
      7 - 2 * index / (nodes.length - 2) + (index < 2 ? 5 : 0),
    );
    let width = 0;
    let height = 0;
    let canvasWidth = 0;
    let canvasHeight = 0;
    let scaleX = 1;
    let scaleY = 1;

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvasWidth = Math.min(width, canvasLimit);
      canvasHeight = Math.min(height, canvasLimit);
      const pixelsX = Math.max(1, Math.round(canvasWidth * ratio));
      const pixelsY = Math.max(1, Math.round(canvasHeight * ratio));
      if (canvas.width !== pixelsX) canvas.width = pixelsX;
      if (canvas.height !== pixelsY) canvas.height = pixelsY;
      scaleX = pixelsX / Math.max(1, canvasWidth);
      scaleY = pixelsY / Math.max(1, canvasHeight);
      canvas.style.width = `${canvasWidth}px`;
      canvas.style.height = `${canvasHeight}px`;
      simulation.resize(width, height);
    };

    const render = () => {
      let minX = width;
      let minY = height;
      for (const node of nodes) {
        minX = Math.min(minX, node.x);
        minY = Math.min(minY, node.y);
      }
      const left = clamp(Math.floor(minX) - padding, 0, width - canvasWidth);
      const top = clamp(Math.floor(minY) - padding, 0, height - canvasHeight);
      canvas.style.transform = `translate3d(${left}px, ${top}px, 0)`;
      // At 125% DPI, 702 CSS pixels map to 877.5 pixels in an 878-pixel buffer.
      // Clear every physical pixel before applying the moving canvas transform.
      context.resetTransform();
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.setTransform(scaleX, 0, 0, scaleY, -left * scaleX, -top * scaleY);
      draw(context, nodes, widths);
    };

    const animate = () => {
      const { phase, onStrike, onDropped } = controls.current;
      const result = simulation.step(targetRef.current, phase, performance.now());
      if (result === "dropped") {
        onDropped();
        return;
      }
      if (typeof result === "object") onStrike(result);
      if (result !== "idle") render();
      frame = window.requestAnimationFrame(animate);
    };

    resize();
    window.addEventListener("resize", resize);
    frame = window.requestAnimationFrame(animate);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
    };
  }, [targetRef]);

  return <canvas ref={canvasRef} className="whip-physics-canvas" aria-hidden="true" />;
}

function draw(context: CanvasRenderingContext2D, nodes: readonly Point[], widths: number[]) {
  context.lineCap = "round";
  context.lineJoin = "round";
  drawSplineSection(context, nodes, 0, widths.length, "rgba(255, 248, 238, 0.96)", 11);
  drawSplineSection(context, nodes, 0, 2, "rgba(255, 248, 238, 0.96)", 18);
  for (let index = 0; index < widths.length; index += 1) {
    drawSplineSection(context, nodes, index, index + 1, "#7a272c", widths[index]);
  }
}

function drawSplineSection(
  context: CanvasRenderingContext2D,
  nodes: readonly Point[],
  start: number,
  end: number,
  color: string,
  width: number,
) {
  context.beginPath();
  context.moveTo(nodes[start].x, nodes[start].y);
  for (let index = start; index < end; index += 1) {
    const from = nodes[index];
    const to = nodes[index + 1];
    const previous = nodes[index - 1];
    const next = nodes[index + 2];
    context.bezierCurveTo(
      from.x + (previous ? (to.x - previous.x) / 6 : (to.x - from.x) / 3),
      from.y + (previous ? (to.y - previous.y) / 6 : (to.y - from.y) / 3),
      to.x - (next ? (next.x - from.x) / 6 : (to.x - from.x) / 3),
      to.y - (next ? (next.y - from.y) / 6 : (to.y - from.y) / 3),
      to.x, to.y,
    );
  }
  context.strokeStyle = color;
  context.lineWidth = width;
  context.stroke();
}

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}
