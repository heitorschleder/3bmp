import { describe, expect, it } from "vitest";
import { period } from "../src/worker/period";

describe("period", () => {
  it("usa o mês corrente a partir do dia de virada", () => {
    expect(period(new Date("2026-12-18T12:00:00Z"), 1)).toEqual({ start: "2026-12-01", next: "2027-01-01" });
    expect(period(new Date("2026-12-18T00:00:00Z"), 18)).toEqual({ start: "2026-12-18", next: "2027-01-18" });
  });

  it("volta ao mês anterior antes do dia de virada, inclusive na virada do ano", () => {
    expect(period(new Date("2027-01-05T00:00:00Z"), 18)).toEqual({ start: "2026-12-18", next: "2027-01-18" });
  });

  it("limita o dia entre 1 e 28", () => {
    expect(period(new Date("2027-02-28T00:00:00Z"), 31).start).toBe("2027-02-28");
    expect(period(new Date("2027-02-10T00:00:00Z"), NaN).start).toBe("2027-02-01");
  });
});
