import type { FeedbackKind, NativeCodexWindowInfo } from "./ipc.generated";

export type * from "./ipc.generated";

export type CodexWindowInfo = NativeCodexWindowInfo & {
  contextChecked?: boolean;
};

export interface OverlayAction {
  kind: FeedbackKind;
  x: number;
  y: number;
}
