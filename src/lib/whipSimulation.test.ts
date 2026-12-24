import { describe, expect, it } from "vitest";
import { createWhipSimulation } from "./whipSimulation";

describe("whip simulation", () => {
  it("keeps the timing and strength of a recorded 60 Hz swing", () => {
    const target = { x: 960, y: 540 };
    const whip = createWhipSimulation(target, 0);
    whip.resize(1920, 1080);
    const hits = [];
    for (let frame = 0; frame < 120; frame++) {
      target.x = 960 + 820 * Math.sin(frame * 0.39);
      target.y = 540 + 455 * Math.cos(frame * 0.51);
      const result = whip.step(target, "active", frame * 1000 / 60);
      if (typeof result === "object") hits.push([frame, Math.round(result.intensity * 100)]);
    }
    // Frame and intensity (%) from the original canvas implementation.
    expect(hits).toEqual([[23, 97], [35, 100], [48, 100], [61, 52], [73, 100], [86, 100], [103, 83]]);
  });

  it("rests against the floor, wakes on movement and reports a drop only once", () => {
    const target = { x: 500, y: 920 };
    const whip = createWhipSimulation(target, 0);
    whip.resize(1920, 1080);
    for (let frame = 0; frame < 1000; frame++) {
      if (whip.step(target, "active", frame * 16) === "idle") break;
    }
    expect(whip.step(target, "active", 16000)).toBe("idle");
    target.x += 40;
    expect(whip.step(target, "active", 16016)).toBe("moving");
    expect(whip.nodes[0]).toMatchObject(target);
    let drops = 0;
    for (let frame = 0; frame < 200; frame++) {
      if (whip.step(target, "dropping", 16032 + frame * 16) === "dropped") drops++;
    }
    expect(drops).toBe(1);
    expect(whip.nodes.every(node => node.y > 1080)).toBe(true);
  });
});
