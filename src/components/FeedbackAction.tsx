import { useEffect, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import type { FeedbackKind } from "../types";

const actions = {
  correction: { title: "鞭策一下", gesture: "挥动鼠标", finish: "左键完成" },
  reward: { title: "奖励一下", gesture: "按住画圈", finish: "松手完成" },
};

type ActionPhase = "arming" | "overlay" | "feedback";

interface FeedbackActionProps {
  kind: FeedbackKind;
  disabled: boolean;
  active: boolean;
  phase: ActionPhase | null;
  onSelect: (kind: FeedbackKind) => void;
}

export function FeedbackAction({ kind, active, phase, disabled, onSelect }: FeedbackActionProps) {
  const icon = useRef<HTMLSpanElement>(null);
  const [preview, setPreview] = useState(false);
  useEffect(() => {
    if (!preview || disabled || !icon.current || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const animations = icon.current.querySelectorAll<SVGAnimationElement>("animate, animateTransform, animateMotion");
    // Ignore a pointer passing through on the way to another control.
    let playing = false;
    const delay = window.setTimeout(() => {
      playing = true;
      animations.forEach(animation => animation.beginElement());
    }, 55);
    return () => {
      window.clearTimeout(delay);
      if (playing) animations.forEach(animation => animation.endElement());
    };
  }, [preview, disabled]);

  const { title, gesture, finish } = actions[kind];
  const correction = kind === "correction";
  const current = active ? phase : null;
  const status = current === "overlay" ? <>操作中 <kbd>Esc</kbd> 取消</>
    : current === "arming" ? "正在准备…"
    : current === "feedback" ? "正在记录…"
    : <>{gesture}<ArrowRight size={13} strokeWidth={2} aria-hidden="true" />{finish}</>;
  return (
    <button type="button" className={`karma-action karma-action--${kind}`}
      disabled={disabled} data-phase={current ?? undefined}
      onMouseEnter={() => setPreview(true)}
      onMouseLeave={() => setPreview(false)}
      onBlur={() => setPreview(false)}
      onFocus={event => {
        if (event.currentTarget.matches(":focus-visible")) setPreview(true);
      }}
      onClick={() => { setPreview(false); onSelect(kind); }}>
      <span ref={icon} className="karma-action__icon" aria-hidden="true">
        {correction ? <CorrectionMark /> : <RewardMark />}
      </span>
      <span className="karma-action__copy">
        <strong>{title}</strong>
        <small>{status}</small>
      </span>
    </button>
  );
}

// The grip rotates about (15,60). Each curve starts at its upper ferrule.
const rest = "M25 42.7 C40 11 67 12 57 27 C52 35 40 40 45 46 C49 51 59 46 64 39";
const swing = [
  rest,
  "M16.7 40.1 C21 13 48 8 51 21 C55 34 35 39 40 46 C44 52 55 48 59 42",
  "M13.3 40.1 C10 13 31 2 43 14 C51 22 45 35 43 40 C41 46 48 50 55 47",
  "M22.3 41.4 C27 16 26 2 40 11 C51 17 51 29 48 33 C46 38 47 43 52 44",
  "M29.9 46.6 C44 24 22 3 37 8 C51 12 57 22 54 27 C52 31 46 36 49 40",
  "M34.7 56.5 C57 52 70 31 60 17 C53 8 45 10 48 16 C50 21 56 23 60 22",
  "M33.1 51.5 C47 45 54 43 60 49 C65 54 66 59 69 61 C71 62 73 62 75 61",
  "M29 45.7 C42 32 57 30 59 40 C62 48 57 55 61 58 C65 61 69 59 72 56",
  "M23.1 41.7 C36 19 58 18 58 32 C58 41 46 50 52 55 C56 59 64 55 68 51",
  "M26.2 43.4 C43 9 68 12 57 26 C51 34 39 40 44 45 C48 49 58 44 63 37",
  rest,
].join(";");
// Use identical easing for the grip and cord so the hinge stays connected.
const timing = {
  begin: "indefinite", dur: "760ms", calcMode: "spline",
  keyTimes: "0;.15;.27;.33;.38;.45;.53;.6;.72;.86;1",
  keySplines: [
    ".34 0 .68 .65", ".32 .42 .64 1", ".4 0 .7 .48", ".3 .32 .7 .7",
    ".3 .35 .65 .67", ".25 .33 .62 .95", ".3 .22 .7 .62", ".28 .42 .62 1",
    ".32 0 .55 1", ".35 0 .55 1",
  ].join(";"),
};

function CorrectionMark() {
  return (
    <svg viewBox="3 5 74 72" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
      <path d={rest} strokeWidth="2.25">
        <animate {...timing} attributeName="d" values={swing} />
      </path>
      <path d="M21 35Q27 21 40 16M18 29l4-6" stroke="#cd7654" strokeWidth="1.8">
        <animate attributeName="opacity" begin="indefinite" dur={timing.dur} keyTimes="0;.1;.85;1" values="1;0;0;1" />
      </path>
      <g transform="translate(15 60)">
        <g transform="rotate(30)" strokeWidth="1.6">
          <animateTransform {...timing} attributeName="transform" type="rotate" values="30;5;-5;21.5;48;80;65;44.5;24;34;30" />
          <path d="M-2.4-20H2.4L3.4 2Q0 4-3.4 2Z" fill="#a94739" />
          <path d="M-1.9-11l3.8-3m-4 8 4-3m-4.3 8 4.6-3" stroke="#e19468" strokeWidth="1.3" />
          <rect x="-3.5" y="-21" width="7" height="4" rx="1.4" fill="#f2c070" />
          <rect x="-4" y="1" width="8" height="4" rx="1.7" fill="#eaaa59" />
        </g>
      </g>
      <path d="M36 6 Q77 10 73 52" stroke="#ce7545" strokeWidth="1.6" pathLength="1" strokeDasharray="1" strokeDashoffset="1" opacity="0">
        <animate attributeName="stroke-dashoffset" begin="indefinite" dur={timing.dur} keyTimes="0;.36;.57;1" values="1;1;-1;-1" />
        <animate attributeName="opacity" begin="indefinite" dur={timing.dur} keyTimes="0;.36;.46;.57;1" values="0;0;.85;0;0" />
      </path>
      <path d="M62 65l-2 4m8-3 2 5m0-15 4-4" strokeWidth="2" stroke="#d07846" opacity="0">
        <animate attributeName="opacity" begin="indefinite" dur={timing.dur} keyTimes="0;.5;.54;.76;1" values="0;0;1;0;0" />
      </path>
    </svg>
  );
}

// The drawing and the pencil use the same curve so the tip stays on the line.
const outline = "M0 0 C-14-2-26 5-26 16 C-26 26-16 32-3 32 C10 32 20 26 20 16 C20 7 11 1 0 0Z";
const draw = { begin: "indefinite", dur: "900ms", keyTimes: "0;.04;.7;1" };

const tracing = { ...draw, calcMode: "linear", keyTimes: "0;.04;.14;.32;.52;.63;.7;1" };
const progress = [0, 0, 0.08, 0.41, 0.8, 0.96, 1, 1];

function RewardMark() {
  return (
    <svg viewBox="2 -4 80 76" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
      <g className="mark-pie">
        <animate {...draw} attributeName="visibility" calcMode="discrete" values="hidden;hidden;visible;visible" />
        <animateTransform attributeName="transform" type="translate" begin="indefinite" dur={draw.dur}
          keyTimes="0;.7;.8;.91;1" values="0 0;0 0;0 -3;0 1;0 0" calcMode="spline"
          keySplines="0 0 1 1;.15 .65 .4 1;.4 0 .75 1;.3 0 .5 1" />
        <path d="M18 13q0 7 6 7-6 0-6 7 0-7-6-7 6 0 6-7Zm10 0h4m-2-2v4" stroke="#c48a30" strokeWidth="1.8"/>
        <path d="M10 43v5c0 21 46 21 46 0v-5" fill="#edaa44" />
        <path transform="translate(36 27)" d={outline} fill="#ffdb79" />
        <path d="M16 39q3-6 10-7" stroke="#fff5cf" strokeWidth="3" />
        <path d="M20 46l3-2m4-6 2 1m3 10 3-2m2-10 2 2m4 6 3-1m-20 7 2 1"
          stroke="#bf7623" strokeWidth="2.5" />
      </g>
      <path transform="translate(36 27)" d={outline} pathLength="1" stroke="#cb7721"
        strokeDasharray="1" strokeDashoffset="1">
        <animate {...draw} attributeName="visibility" calcMode="discrete" values="visible;visible;hidden;hidden" />
        <animate {...tracing} attributeName="stroke-dashoffset" values={progress.map(point => 1 - point).join(";")} />
      </path>
      <g className="mark-pencil" transform="translate(36 27)">
        <animateMotion {...tracing} path={outline} keyPoints={progress.join(";")} />
        <animateTransform attributeName="transform" type="rotate" additive="sum" begin="indefinite" dur={draw.dur}
          keyTimes="0;.2;.4;.6;.7;.84;1" values="0;-9;3;-7;0;9;0" />
        <path d="M3-9L18-24Q20-26 22-24L26-20 9-3 0 0Z" fill="#efbc56" />
        <path d="M3-9L9-3 0 0Z" fill="#fff0ca" />
        <path d="M8-11L15-18" stroke="#ffebac" />
        <path d="M15-21l6 6M1-3l2 2"/>
      </g>
    </svg>
  );
}
