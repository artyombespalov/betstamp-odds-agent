/**
 * Loads the static odds dataset and exposes a flat `PricePoint` view
 * for cross-book aggregation.
 *
 * The raw JSON is nested by (game, sportsbook) → markets. Detectors and
 * aggregations want a flat list of (game, book, market, side, odds) rows.
 */

import rawDataset from "../data/odds.json" with { type: "json" };
import type { OddsDataset, OddsRecord, PricePoint } from "./types";

export const dataset: OddsDataset = rawDataset as OddsDataset;

/**
 * Returns the in-memory dataset records. The JSON is parsed once at module
 * load via `import ... with { type: "json" }`; this getter is O(1).
 */
export function getRecords(): OddsRecord[] {
  return dataset.odds;
}

export function flattenRecord(record: OddsRecord): PricePoint[] {
  const { spread, moneyline, total } = record.markets;
  const base = {
    game_id: record.game_id,
    sportsbook: record.sportsbook,
    last_updated: record.last_updated,
  };
  return [
    { ...base, market: "spread", side: "home", odds: spread.home_odds, line: spread.home_line },
    { ...base, market: "spread", side: "away", odds: spread.away_odds, line: spread.away_line },
    { ...base, market: "moneyline", side: "home", odds: moneyline.home_odds, line: null },
    { ...base, market: "moneyline", side: "away", odds: moneyline.away_odds, line: null },
    { ...base, market: "total", side: "over", odds: total.over_odds, line: total.line },
    { ...base, market: "total", side: "under", odds: total.under_odds, line: total.line },
  ];
}

export function flattenAll(records: OddsRecord[] = getRecords()): PricePoint[] {
  return records.flatMap(flattenRecord);
}

export function listGameIds(records: OddsRecord[] = getRecords()): string[] {
  return Array.from(new Set(records.map((r) => r.game_id)));
}
