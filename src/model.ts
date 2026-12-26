export const intervals = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '1d': 86_400_000,
} as const;
export type Timeframe = keyof typeof intervals;

export interface Candle {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface Series {
  venue: string;
  symbol: string;
  market?: string;
  candles: readonly Candle[];
  error?: string;
}

export interface Thresholds {
  timeframe?: Timeframe;
  maxDivergenceBps?: number;
  wickBps?: number;
  zScore?: number;
  staleBars?: number;
}

export interface AuditOptions extends Thresholds {
  now?: number;
  start?: number;
  end?: number;
}

export interface Issue {
  code:
    | 'gap'
    | 'duplicate'
    | 'outOfOrder'
    | 'misaligned'
    | 'stale'
    | 'invalidOHLC'
    | 'invalidVolume'
    | 'flat'
    | 'wick'
    | 'return'
    | 'divergence';
  timestamp: number;
  count?: number;
  value?: number;
}

export interface SeriesReport extends Omit<Series, 'candles'> {
  start: number;
  end: number;
  expected: number;
  present: number;
  missing: number;
  ageMs: number | null;
  issues: Issue[];
  score: number;
  pass: boolean;
}

export interface PairReport {
  symbol: string;
  left: string;
  right: string;
  samples: number;
  maxBps: number;
  p95Bps: number;
}

export interface AuditReport {
  timeframe: Timeframe;
  series: SeriesReport[];
  venues: { venue: string; score: number; pass: boolean }[];
  medians: { symbol: string; timestamp: number; close: number }[];
  pairs: PairReport[];
  score: number;
  pass: boolean;
}

export function settings(options: Thresholds) {
  const { timeframe = '1m', wickBps = 500, zScore = 3, staleBars = 2, maxDivergenceBps = 50 } = options;
  if (!Object.hasOwn(intervals, timeframe)) throw new Error('Unsupported timeframe');
  for (const [name, value] of Object.entries({ wickBps, zScore, staleBars, maxDivergenceBps })) {
    if (!Number.isFinite(value) || value < 0) throw new Error(`Invalid ${name}`);
  }
  return { timeframe, step: intervals[timeframe], wickBps, zScore, staleBars, maxDivergenceBps };
}
