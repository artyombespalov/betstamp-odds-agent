/**
 * Shape of the static odds dataset and the canonical flat representation
 * used by math and detectors.
 *
 * The raw JSON is nested (markets-per-record). We flatten to PricePoint
 * for cross-book aggregation, because nesting is good for transport and
 * flat is good for analysis.
 */

export type Market = "spread" | "moneyline" | "total";
export type Side = "home" | "away" | "over" | "under";

export interface SpreadMarket {
  home_line: number;
  home_odds: number;
  away_line: number;
  away_odds: number;
}

export interface MoneylineMarket {
  home_odds: number;
  away_odds: number;
}

export interface TotalMarket {
  line: number;
  over_odds: number;
  under_odds: number;
}

export interface OddsRecord {
  game_id: string;
  sport: string;
  home_team: string;
  away_team: string;
  commence_time: string;
  sportsbook: string;
  markets: {
    spread: SpreadMarket;
    moneyline: MoneylineMarket;
    total: TotalMarket;
  };
  last_updated: string;
}

export interface OddsDataset {
  description: string;
  generated: string;
  notes: string[];
  odds: OddsRecord[];
}

export interface PricePoint {
  game_id: string;
  sportsbook: string;
  market: Market;
  side: Side;
  odds: number;
  /** spread/total: line value; moneyline: null */
  line: number | null;
  last_updated: string;
}
