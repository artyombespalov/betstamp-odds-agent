/**
 * Higher-level aggregations over the dataset.
 *
 * Used by the agent's tool layer to answer questions like:
 *   "What's the best price on the Lakers ML?"
 *   "Which books have the lowest vig overall?"
 *   "Show me the consensus line on the Knicks game."
 */

import { mean, median } from "simple-statistics";
import { flattenAll, getRecords } from "./dataset";
import { americanToImpliedProb, noVigPair, vig } from "./odds-math";
import type { Market, OddsRecord, PricePoint, Side } from "./types";
import { groupBy } from "./util";

// ----------------------------------------------------------------------
// Game listing
// ----------------------------------------------------------------------

export interface GameSummary {
  gameId: string;
  homeTeam: string;
  awayTeam: string;
  commenceTime: string;
  bookCount: number;
}

export function listGames(records: OddsRecord[] = getRecords()): GameSummary[] {
  return Array.from(groupBy(records, (r) => r.game_id).entries()).map(([gameId, recs]) => ({
    gameId,
    homeTeam: recs[0]!.home_team,
    awayTeam: recs[0]!.away_team,
    commenceTime: recs[0]!.commence_time,
    bookCount: recs.length,
  }));
}

// ----------------------------------------------------------------------
// Market summary (consensus + best book per side + no-vig fair odds)
// ----------------------------------------------------------------------

export interface SideSummary {
  side: Side;
  bestBook: string;
  bestOdds: number;
  bestImpliedProb: number;
  medianImpliedProb: number;
  /**
   * Consensus no-vig fair probability: derived from the median implied prob
   * on each side, normalized so both sides sum to 1. Not a per-book no-vig.
   */
  noVigFairProb: number;
}

interface MarketSummaryBase {
  gameId: string;
  homeTeam: string;
  awayTeam: string;
  bookCount: number;
  consensusLine: number | null;
  meanVig: number;
}

export type MarketSummary =
  | (MarketSummaryBase & {
      market: "spread" | "moneyline";
      sides: { home: SideSummary; away: SideSummary };
    })
  | (MarketSummaryBase & {
      market: "total";
      sides: { over: SideSummary; under: SideSummary };
    });

const SIDES_FOR: Record<Market, [Side, Side]> = {
  spread: ["home", "away"],
  moneyline: ["home", "away"],
  total: ["over", "under"],
};

export function summarizeGameMarket(
  records: OddsRecord[],
  gameId: string,
  market: Market
): MarketSummary | null {
  const game = records.filter((r) => r.game_id === gameId);
  if (game.length === 0) return null;

  const points = flattenAll(game).filter((p) => p.market === market);
  const [sideAName, sideBName] = SIDES_FOR[market];

  const sideAPoints = points.filter((p) => p.side === sideAName);
  const sideBPoints = points.filter((p) => p.side === sideBName);
  if (sideAPoints.length === 0 || sideBPoints.length === 0) return null;

  const sideASummary = summarizeSide(sideAPoints, sideBPoints);
  const sideBSummary = summarizeSide(sideBPoints, sideAPoints);

  // Pair sides by sportsbook so vig is computed per-book, not by accident of input order.
  const sideBByBook = new Map(sideBPoints.map((p) => [p.sportsbook, p]));
  const perBookVigs: number[] = [];
  for (const a of sideAPoints) {
    const b = sideBByBook.get(a.sportsbook);
    if (!b) continue;
    perBookVigs.push(vig(americanToImpliedProb(a.odds), americanToImpliedProb(b.odds)));
  }
  const meanVigValue = perBookVigs.length > 0 ? mean(perBookVigs) : 0;

  const consensusLine =
    market === "moneyline"
      ? null
      : median(sideAPoints.map((p) => p.line!).filter((l) => l !== null));

  const base: MarketSummaryBase = {
    gameId,
    homeTeam: game[0]!.home_team,
    awayTeam: game[0]!.away_team,
    bookCount: game.length,
    consensusLine,
    meanVig: meanVigValue,
  };

  if (market === "total") {
    return { ...base, market, sides: { over: sideASummary, under: sideBSummary } };
  }
  return { ...base, market, sides: { home: sideASummary, away: sideBSummary } };
}

function summarizeSide(thisSide: PricePoint[], otherSide: PricePoint[]): SideSummary {
  const probs = thisSide.map((p) => americanToImpliedProb(p.odds));
  const otherProbs = otherSide.map((p) => americanToImpliedProb(p.odds));
  const med = median(probs);
  const otherMed = median(otherProbs);
  const { fairA } = noVigPair(med, otherMed);

  // Best price = lowest implied prob = highest payout
  let bestIdx = 0;
  for (let i = 1; i < thisSide.length; i++) {
    if (probs[i]! < probs[bestIdx]!) bestIdx = i;
  }

  return {
    side: thisSide[0]!.side,
    bestBook: thisSide[bestIdx]!.sportsbook,
    bestOdds: thisSide[bestIdx]!.odds,
    bestImpliedProb: probs[bestIdx]!,
    medianImpliedProb: med,
    noVigFairProb: fairA,
  };
}

// ----------------------------------------------------------------------
// Sportsbook ranking by mean vig
// ----------------------------------------------------------------------

export interface BookRanking {
  sportsbook: string;
  meanVig: number;
  /** Number of vig readings averaged (3 markets × N games for this book). */
  vigSampleCount: number;
}

export function rankBooksByVig(records: OddsRecord[] = getRecords()): BookRanking[] {
  const byBook = new Map<string, number[]>();

  for (const r of records) {
    const vigs = [
      vig(
        americanToImpliedProb(r.markets.spread.home_odds),
        americanToImpliedProb(r.markets.spread.away_odds)
      ),
      vig(
        americanToImpliedProb(r.markets.moneyline.home_odds),
        americanToImpliedProb(r.markets.moneyline.away_odds)
      ),
      vig(
        americanToImpliedProb(r.markets.total.over_odds),
        americanToImpliedProb(r.markets.total.under_odds)
      ),
    ];
    const list = byBook.get(r.sportsbook);
    if (list) list.push(...vigs);
    else byBook.set(r.sportsbook, [...vigs]);
  }

  return Array.from(byBook.entries())
    .map(([sportsbook, vigs]) => ({
      sportsbook,
      meanVig: mean(vigs),
      vigSampleCount: vigs.length,
    }))
    .sort((a, b) => a.meanVig - b.meanVig);
}
