import { describe, expect, it } from "vitest";
import {
  HOME_CONSTRUCTION_STAGES,
  LAND_DEV_STAGES,
  calculateHomeConstructionDates,
  calculateLandDevDates,
} from "./stage-schedules";
import { drawDisplayName } from "./draws";

describe("calculateHomeConstructionDates", () => {
  const stages = calculateHomeConstructionDates("2026-03-02");

  it("produces one row per master stage, in order", () => {
    expect(stages).toHaveLength(HOME_CONSTRUCTION_STAGES.length);
    expect(stages.map((s) => s.stage_number)).toEqual(HOME_CONSTRUCTION_STAGES.map((s) => s.stage_number));
  });

  it("starts the earliest stage on the project start date", () => {
    const earliest = stages.map((s) => s.planned_start_date).sort()[0];
    expect(earliest).toBe("2026-03-02");
  });

  it("never ends a stage before it starts, and snapshots the baseline", () => {
    for (const s of stages) {
      expect(s.planned_end_date >= s.planned_start_date).toBe(true);
      expect(s.baseline_start_date).toBe(s.planned_start_date);
      expect(s.baseline_end_date).toBe(s.planned_end_date);
    }
  });
});

describe("calculateLandDevDates", () => {
  const stages = calculateLandDevDates("2026-03-02");

  it("runs stages back to back with no gaps or overlaps", () => {
    expect(stages).toHaveLength(LAND_DEV_STAGES.length);
    expect(stages[0]!.planned_start_date).toBe("2026-03-02");
    for (let i = 1; i < stages.length; i++) {
      const prevEnd = new Date(stages[i - 1]!.planned_end_date + "T00:00:00");
      const start = new Date(stages[i]!.planned_start_date + "T00:00:00");
      expect(Math.round((start.getTime() - prevEnd.getTime()) / 86400000)).toBe(1);
    }
  });

  it("is not thrown off by a daylight-saving change", () => {
    // US clocks spring forward on 2026-03-08, inside the first two stages.
    const days = stages.map((s) => s.planned_start_date);
    expect(new Set(days).size).toBe(days.length);
  });
});

describe("drawDisplayName", () => {
  it("names a draw by its ISO week", () => {
    expect(drawDisplayName("2026-12-16")).toBe("Draw Request – Week 51 2026");
  });
  it("assigns late-December days to week 1 of the next year when ISO does", () => {
    expect(drawDisplayName("2025-12-29")).toBe("Draw Request – Week 1 2026");
  });
});
