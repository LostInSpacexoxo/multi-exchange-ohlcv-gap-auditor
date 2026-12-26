import { audit } from './audit.js';
import { settings } from './model.js';
import type { Thresholds, Candle, Series } from './model.js';

export const exchanges = [
  'gateio',
  'kucoin',
  'coinbase',
  'hyperliquid',
  'kraken',
  'htx',
  'binance',
  'bybit',
  'okx',
  'bitget',
] as const;
export type Exchange = (typeof exchanges)[number];

export interface FetchOptions extends Pick<Thresholds, 'timeframe'> {
  limit?: number;
  now?: number;
}

export interface LiveOptions extends FetchOptions, Thresholds {
  exchanges?: readonly Exchange[];
  symbols?: readonly string[];
}

export function mapSymbol(venue: Exchange, symbol: string) {
  if (!exchanges.includes(venue)) throw new Error(`Unsupported exchange: ${venue}`);
  const match = /^([A-Z0-9]+)\/([A-Z0-9]+)$/.exec(symbol.toUpperCase());
  if (!match) throw new Error('Expected a BASE/QUOTE symbol');
  const base = match[1]!,
    quote = match[2]!;
  const usd = ['USDT', 'USD', 'USDC'].includes(quote);
  switch (venue) {
    case 'gateio':
      return base + '_' + quote;
    case 'kucoin':
    case 'okx':
      return base + '-' + quote;
    case 'coinbase':
      return base + '-' + (usd ? 'USD' : quote);
    case 'kraken':
      return (base === 'BTC' ? 'XBT' : base) + (usd ? 'USD' : quote);
    case 'hyperliquid':
      if (!usd) throw new Error('Use USD, USDT or USDC for Hyperliquid perpetuals');
      return base;
    case 'htx':
      return (base + quote).toLowerCase();
    default:
      return base + quote;
  }
}

function windowFor(options: FetchOptions) {
  const { step, timeframe } = settings(options);
  const { limit = 100, now = Date.now() } = options;
  if (!Number.isInteger(limit) || limit < 1 || limit > 300)
    throw new Error('Expected limit from 1 to 300');
  const end = Math.floor(now / step) * step;
  const start = end - step * limit;
  if (!Number.isSafeInteger(now) || start < 0) throw new Error('Invalid audit time');
  return { start, end, timeframe, limit, now };
}

export async function fetchCandles(
  venue: Exchange,
  symbol: string,
  options: FetchOptions = {},
): Promise<Candle[]> {
  const market = mapSymbol(venue, symbol);
  const window = windowFor(options);
  const { request } = await import('./adapters.js');
  const bars = await request(venue, market, window);
  return bars.filter((bar) => bar.timestamp >= window.start && bar.timestamp < window.end);
}

export async function auditLive(options: LiveOptions = {}) {
  const venues = [...new Set(options.exchanges ?? exchanges)];
  const symbols = [...new Set((options.symbols ?? ['BTC/USDT']).map((s) => s.toUpperCase()))];
  const window = windowFor(options);
  if (!venues.length || !symbols.length) throw new Error('Select at least one exchange and symbol');
  const jobs = venues.map((venue) =>
    symbols.map((symbol) => ({ venue, symbol, market: mapSymbol(venue, symbol) })),
  );
  // Run independent venues concurrently, keeping one symbol in flight per venue.
  const groups = await Promise.all(
    jobs.map(async (jobsForVenue) => {
      const inputs: Series[] = [];
      for (const job of jobsForVenue) {
        try {
          const candles = await fetchCandles(job.venue, job.symbol, window);
          inputs.push({ ...job, candles, ...(candles.length ? {} : { error: 'No completed candles' }) });
        } catch (error) {
          const status =
            error && typeof error === 'object' && 'status' in error ? error.status : undefined;
          const detail = typeof status === 'number' ? ' (HTTP ' + status + ')' : '';
          inputs.push({ ...job, candles: [], error: 'SDK candle request failed' + detail });
        }
      }
      return inputs;
    }),
  );
  return audit(groups.flat(), { ...options, ...window });
}
