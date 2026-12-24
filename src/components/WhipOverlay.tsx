import { useEffect, useRef, useState } from "react";
import { playWhipSnapTone, prepareWhipAudio } from "../lib/overlayAudio";
import type { WhipStrike } from "../lib/whipSimulation";
import type { OverlayAction } from "../types";
import { OverlaySurface, type GestureProps } from "./OverlaySurface";
import { WhipPhysics } from "./WhipPhysics";

interface WhipHit extends WhipStrike {
  id: string;
}

export function WhipOverlay({ onFinish }: GestureProps) {
  const [release, setRelease] = useState<OverlayAction | null>(null);
  const whipTarget = useRef({
    x: window.innerWidth * 0.58,
    y: window.innerHeight * 0.46,
  });
  const [whipHits, setWhipHits] = useState<WhipHit[]>([]);

  useEffect(() => {
    prepareWhipAudio();
  }, []);

  function handleWhipStrike(strike: WhipStrike) {
    const hit = { ...strike, id: crypto.randomUUID() };
    setWhipHits(current => [...current.slice(-7), hit]);
    playWhipSnapTone(strike.intensity, strike.x / window.innerWidth * 2 - 1);
  }

  return (
    <OverlaySurface
      kind="correction"
      hint={release ? "已放手…" : "挥动鼠标，点左键完成 · Esc 取消"}
      locked={Boolean(release)}
      onFinish={onFinish}
      onPointerMove={event => {
        if (release) return;
        // Sample just the latest position on each physics frame.
        whipTarget.current.x = event.clientX;
        whipTarget.current.y = event.clientY;
      }}
      onPointerDown={event => {
        if (release || event.button !== 0) return;
        event.preventDefault();
        setRelease({ kind: "correction", x: event.clientX, y: event.clientY });
      }}
    >
      <WhipPhysics
        phase={release ? "dropping" : "active"}
        targetRef={whipTarget}
        onStrike={handleWhipStrike}
        onDropped={() => { if (release) onFinish(release); }}
      />
      {whipHits.map((hit) => (
        <div
          key={hit.id}
          className="physics-whip-hit"
          style={{
            left: hit.x,
            top: hit.y,
            "--hit-angle": `${hit.angle}deg`,
            "--hit-ring-scale": 2.4 + hit.intensity * 0.9,
            "--hit-spark-distance": `${38 + hit.intensity * 20}px`,
          } as React.CSSProperties}
          aria-hidden="true"
          onAnimationEnd={(event) => {
            if (event.target === event.currentTarget) {
              setWhipHits((current) => current.filter(({ id }) => id !== hit.id));
            }
          }}
        >
          <span className="physics-whip-hit__ring" />
          <span className="physics-whip-hit__scar physics-whip-hit__scar--one" />
          <span className="physics-whip-hit__scar physics-whip-hit__scar--two" />
          {Array.from({ length: 5 }, (_, index) => (
            <i key={index} style={{ "--spark-angle": `${index * 72}deg` } as React.CSSProperties} />
          ))}
        </div>
      ))}
    </OverlaySurface>
  );
}
