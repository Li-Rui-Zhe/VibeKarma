import { expect, it } from "vitest";
import { appStatus } from "./appStatus";
import { demoSnapshot, previewCli, previewWindow } from "./preview";

it("only offers CLI repair after a failed check has finished", () => {
  const unavailable = { ...previewCli(), available: false };
  const status = (checking: boolean) =>
    appStatus(previewWindow, false, unavailable, checking, null, false, demoSnapshot.settings);
  expect(status(false).action).toBe("cli");
  expect(status(true).tone).toBe("checking");
  expect(status(true).action).toBeUndefined();
});

it("keeps a working CLI available during background refresh", () => {
  const status = appStatus(previewWindow, false, previewCli(), true, null, false,
    { localOnly: false, readChat: false });
  expect(status.tone).toBe("ready");
});
