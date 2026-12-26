import { RestClient as Gate } from 'gateio-api';
import { SpotClient as KuCoin } from 'kucoin-api';
import { CBAdvancedTradeClient as Coinbase } from 'coinbase-api';
import { RestClient as Hyperliquid } from '@siebly/hyperliquid-api';
import { SpotClient as Kraken } from '@siebly/kraken-api';
import { SpotClient as HTX } from '@siebly/htx-api';
import { MainClient as Binance } from 'binance';
import { RestClientV5 as Bybit } from 'bybit-api';
import { RestClient as OKX } from 'okx-api';
import { RestClientV2 as Bitget } from 'bitget-api';
import type { Exchange } from './live.js';
import type { Candle, Timeframe } from './model.js';
import { intervals } from './model.js';

const network = { timeout: 15000 };
let hyperliquid: Hyperliquid | undefined;

const periods = {
  '1m': {
    kucoin: '1min',
    coinbase: 'ONE_MINUTE',
    kraken: 1,
    htx: '1min',
    bybit: '1',
    okx: '1m',
    bitget: '1min',
  },
  '5m': {
    kucoin: '5min',
    coinbase: 'FIVE_MINUTE',
    kraken: 5,
    htx: '5min',
    bybit: '5',
    okx: '5m',
    bitget: '5min',
  },
  '15m': {
    kucoin: '15min',
    coinbase: 'FIFTEEN_MINUTE',
    kraken: 15,
    htx: '15min',
    bybit: '15',
    okx: '15m',
    bitget: '15min',
  },
  '1h': {
    kucoin: '1hour',
    coinbase: 'ONE_HOUR',
    kraken: 60,
    htx: '60min',
    bybit: '60',
    okx: '1H',
    bitget: '1h',
  },
  '4h': {
    kucoin: '4hour',
    coinbase: 'FOUR_HOUR',
    kraken: 240,
    htx: '4hour',
    bybit: '240',
    okx: '4H',
    bitget: '4h',
  },
  '1d': {
    kucoin: '1day',
    coinbase: 'ONE_DAY',
    kraken: 1440,
    htx: '4hour',
    bybit: 'D',
    okx: '1Dutc',
    bitget: '1Dutc',
  },
} as const;

type Numeric = number | string;
function numeric(value: Numeric) {
  if (typeof value === 'number') return value;
  return typeof value === 'string' && value.trim() ? Number(value) : NaN;
}

function candle(time: Numeric, o: Numeric, h: Numeric, l: Numeric, c: Numeric, v: Numeric): Candle {
  const timestamp = numeric(time);
  if (!Number.isSafeInteger(timestamp) || timestamp < 0) throw new Error('Invalid SDK candle time');
  return {
    timestamp,
    open: numeric(o),
    high: numeric(h),
    low: numeric(l),
    close: numeric(c),
    volume: numeric(v),
  };
}

function standard([t, o, h, l, c, v]: readonly Numeric[]) {
  return candle(t!, o!, h!, l!, c!, v!);
}

// HTX native daily opens are UTC+8. Never turn partial days into apparently complete UTC bars.
function utcDays(bars: Candle[]) {
  const groups = new Map<number, Candle[]>();
  for (const bar of bars) {
    const day = bar.timestamp - (bar.timestamp % intervals['1d']);
    const group = groups.get(day) ?? [];
    group.push(bar);
    groups.set(day, group);
  }
  const days = [];
  for (const [day, group] of groups) {
    if (group.length !== 6 || group.some((b, i) => b.timestamp !== day + i * intervals['4h'])) continue;
    days.push(
      candle(
        day,
        group[0]!.open,
        Math.max(...group.map((b) => b.high)),
        Math.min(...group.map((b) => b.low)),
        group[5]!.close,
        group.reduce((sum, b) => sum + b.volume, 0),
      ),
    );
  }
  return days;
}

interface Window {
  start: number;
  end: number;
  timeframe: Timeframe;
  limit: number;
}

export async function request(
  venue: Exchange,
  symbol: string,
  { start, end, timeframe, limit }: Window,
): Promise<Candle[]> {
  const p = periods[timeframe];
  const endTime = end - 1;
  const startAt = start / 1000,
    endAt = end / 1000 - 1;
  switch (venue) {
    case 'gateio': {
      const rows = await new Gate({}, network).getSpotCandles({
        currency_pair: symbol,
        interval: timeframe,
        limit: limit + 1,
      });
      return rows.map(([t, , c, h, l, o, v]) => candle(numeric(t) * 1000, o, h, l, c, v));
    }
    case 'kucoin': {
      const rows = await new KuCoin({}, network).getKlines({ symbol, type: p.kucoin, startAt, endAt });
      return rows.data.map(([t, o, c, h, l, v]) => candle(numeric(t) * 1000, o, h, l, c, v)).reverse();
    }
    case 'coinbase': {
      const rows = await new Coinbase({}, network).getPublicProductCandles({
        product_id: symbol,
        granularity: p.coinbase,
        start: String(startAt),
        end: String(endAt),
        limit,
      });
      return rows.candles
        .map((b) => candle(numeric(b.start) * 1000, b.open, b.high, b.low, b.close, b.volume))
        .reverse();
    }
    case 'hyperliquid': {
      hyperliquid ??= new Hyperliquid({}, network);
      const rows = await hyperliquid.getCandles({
        coin: symbol,
        interval: timeframe,
        startTime: start,
        endTime,
      });
      return rows.map((b) => candle(b.t, b.o, b.h, b.l, b.c, b.v));
    }
    case 'kraken': {
      const { result } = await new Kraken({}, network).getCandles({
        pair: symbol,
        interval: p.kraken,
        since: startAt - 1,
      });
      const rows = Object.values(result).find((v) => Array.isArray(v));
      if (!rows) throw new Error('No Kraken candle data');
      return rows.map(([t, o, h, l, c, , v]) => candle(numeric(t) * 1000, o, h, l, c, v));
    }
    case 'htx': {
      const daily = timeframe === '1d';
      const rows = await new HTX({}, network).getKlines({
        symbol,
        period: p.htx,
        size: (limit + 1) * (daily ? 6 : 1),
      });
      const bars = rows.data
        .map((b) => candle(numeric(b.id) * 1000, b.open, b.high, b.low, b.close, b.amount))
        .reverse();
      return daily ? utcDays(bars) : bars;
    }
    case 'binance': {
      const rows = await new Binance({}, network).getKlines({
        symbol,
        interval: timeframe,
        startTime: start,
        endTime,
        limit,
      });
      return rows.map(standard);
    }
    case 'bybit': {
      const rows = await new Bybit({}, network).getKline({
        category: 'spot',
        symbol,
        interval: p.bybit,
        start,
        end: endTime,
        limit,
      });
      if (rows.retCode !== 0) throw new Error('Bybit candle request rejected');
      return rows.result.list.map(standard).reverse();
    }
    case 'okx': {
      const rows = await new OKX({}, network).getCandles({
        instId: symbol,
        bar: p.okx,
        after: String(end),
        limit: String(limit),
      });
      return rows.map(standard).reverse();
    }
    case 'bitget': {
      const rows = await new Bitget({}, network).getSpotCandles({
        symbol,
        granularity: p.bitget,
        startTime: String(start),
        endTime: String(endTime),
        limit: String(limit),
      });
      return rows.data.map(standard);
    }
  }
}
