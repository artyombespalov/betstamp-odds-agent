import { describe, expect, it } from "vitest";
import { dataset, flattenAll, flattenRecord, getRecords, listGameIds } from "./dataset";

describe("dataset", () => {
  it("loads the static dataset (10 games × 8 books = 80 records)", () => {
    expect(getRecords()).toHaveLength(80);
    expect(dataset.notes.length).toBeGreaterThan(0);
  });

  it("listGameIds returns 10 unique game IDs", () => {
    expect(listGameIds()).toHaveLength(10);
  });

  it("flattenRecord yields 6 PricePoints (2 sides × 3 markets)", () => {
    const record = getRecords()[0]!;
    const points = flattenRecord(record);
    expect(points).toHaveLength(6);
    expect(new Set(points.map((p) => p.market))).toEqual(
      new Set(["spread", "moneyline", "total"])
    );
    // Moneyline has no line value
    const ml = points.filter((p) => p.market === "moneyline");
    for (const p of ml) expect(p.line).toBeNull();
    // Spread/total carry the line
    const others = points.filter((p) => p.market !== "moneyline");
    for (const p of others) expect(typeof p.line).toBe("number");
  });

  it("flattenAll defaults to the full dataset (480 PricePoints)", () => {
    expect(flattenAll()).toHaveLength(80 * 6);
  });
});
