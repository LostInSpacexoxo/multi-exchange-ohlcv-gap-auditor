import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import nock from 'nock';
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
import { fetchCandles, auditLive, exchanges, mapSymbol } from '../dist/index.js';

nock.disableNetConnect();
afterEach(() => nock.cleanAll());
after(() => nock.enableNetConnect());
const t = 1704067200000;
const sec = t / 1000;
const now = t + 60000;
const symbol = 'BTC/USDT';
const candle = { timestamp: t, open: 100, high: 103, low: 99, close: 101, volume: 2 };
const row = [String(t), '100', '103', '99', '101', '2', '201', '0', '1'];
const cases = {
  gateio: [
    'api.gateio.ws',
    '/api/v4/spot/candlesticks',
    [[String(sec), '201', '101', '103', '99', '100', '2', true]],
    () => new Gate().getSpotCandles({ currency_pair: 'BTC_USDT', interval: '1m', limit: 2 }),
  ],
  kucoin: [
    'api.kucoin.com',
    '/api/v1/market/candles',
    { code: '200000', data: [[String(sec), '100', '101', '103', '99', '2', '201']] },
    () => new KuCoin().getKlines({ symbol: 'BTC-USDT', type: '1min', startAt: sec, endAt: sec + 59 }),
  ],
  coinbase: [
    'api.coinbase.com',
    '/api/v3/brokerage/market/products/BTC-USD/candles',
    {
      candles: [{ start: String(sec), open: '100', high: '103', low: '99', close: '101', volume: '2' }],
    },
    () =>
      new Coinbase().getPublicProductCandles({
        product_id: 'BTC-USD',
        granularity: 'ONE_MINUTE',
        start: String(sec),
        end: String(sec + 59),
        limit: 1,
      }),
  ],
  hyperliquid: [
    'api.hyperliquid.xyz',
    '/info',
    [{ t, o: '100', h: '103', l: '99', c: '101', v: '2' }],
    () => new Hyperliquid().getCandles({ coin: 'BTC', interval: '1m', startTime: t, endTime: now - 1 }),
  ],
  kraken: [
    'api.kraken.com',
    '/0/public/OHLC',
    { error: [], result: { last: sec, XXBTZUSD: [[sec, '100', '103', '99', '101', '100.5', '2', 2]] } },
    () => new Kraken().getCandles({ pair: 'XBTUSD', interval: 1, since: sec - 1 }),
  ],
  htx: [
    'api-aws.huobi.pro',
    '/market/history/kline',
    {
      status: 'ok',
      data: [{ id: sec, open: 100, high: 103, low: 99, close: 101, amount: 2, vol: 201 }],
    },
    () => new HTX().getKlines({ symbol: 'btcusdt', period: '1min', size: 2 }),
  ],
  binance: [
    'api.binance.com',
    '/api/v3/klines',
    [[t, ...row.slice(1)]],
    () =>
      new Binance().getKlines({
        symbol: 'BTCUSDT',
        interval: '1m',
        startTime: t,
        endTime: now - 1,
        limit: 1,
      }),
  ],
  bybit: [
    'api.bybit.com',
    '/v5/market/kline',
    { retCode: 0, retMsg: 'OK', result: { list: [row] } },
    () =>
      new Bybit().getKline({
        category: 'spot',
        symbol: 'BTCUSDT',
        interval: '1',
        start: t,
        end: now - 1,
        limit: 1,
      }),
  ],
  okx: [
    'www.okx.com',
    '/api/v5/market/candles',
    { code: '0', msg: '', data: [row] },
    () => new OKX().getCandles({ instId: 'BTC-USDT', bar: '1m', after: String(now), limit: '1' }),
  ],
  bitget: [
    'api.bitget.com',
    '/api/v2/spot/market/candles',
    { code: '00000', msg: 'success', data: [row] },
    () =>
      new Bitget().getSpotCandles({
        symbol: 'BTCUSDT',
        granularity: '1min',
        startTime: String(t),
        endTime: String(now - 1),
        limit: '1',
      }),
  ],
};

function intercept(venue, requests, cachedMetadata = false) {
  const [host, path, response] = cases[venue];
  const scope = nock('https://' + host);
  const post = venue === 'hyperliquid';
  if (post) {
    scope
      .post(path, { type: 'allPerpMetas' })
      .optionally(cachedMetadata)
      .reply(200, [{ universe: [{ name: 'BTC' }] }]);
    scope
      .post(path, { type: 'spotMeta' })
      .optionally(cachedMetadata)
      .reply(200, { tokens: [], universe: [] });
    scope.post(path, { type: 'perpDexs' }).optionally(cachedMetadata).reply(200, [null]);
  }
  (post ? scope.post(path) : scope.get(path).query(true)).reply(200, function (uri, body) {
    requests.push({ headers: this.req.headers, uri, body });
    return response;
  });
  return scope;
}

for (const [venue, [, , , direct]] of Object.entries(cases)) {
  test(venue + ' public candle request matches unmodified SDK defaults', async () => {
    const expected = [],
      actual = [];
    const baseline = intercept(venue, expected);
    await direct();
    baseline.done();
    const scope = intercept(venue, actual);
    const rows = await fetchCandles(venue, symbol, { now, limit: 1 });
    scope.done();
    assert.deepEqual(rows, [candle]);
    assert.deepEqual(actual, expected);
    assert.ok(!actual[0].headers.authorization);
    const channel = { gateio: 'x-gate-channel-id', bybit: 'x-referer', bitget: 'x-channel-api-code' }[
      venue
    ];
    if (channel) assert.ok(actual[0].headers[channel]);
  });
}

test('bad selections fail before connecting', async () => {
  assert.deepEqual([...exchanges].sort(), Object.keys(cases).sort());
  assert.equal(mapSymbol('kraken', 'ETH/USDT'), 'ETHUSD');
  await assert.rejects(auditLive({ exchanges: ['unknown'] }));
  await assert.rejects(auditLive({ symbols: ['BTC'] }));
  await assert.rejects(auditLive({ limit: 0 }));
});

test('UTC daily HTX rollup skips incomplete days', async () => {
  const size = 14400;
  const data = Array.from({ length: 12 }, (_, i) => ({
    id: sec + i * size,
    open: 100 + i,
    high: 103 + i,
    low: 99 + i,
    close: 101 + i,
    amount: 2,
  }));
  data.splice(8, 1);
  nock('https://' + cases.htx[0])
    .get(cases.htx[1])
    .query({ symbol: 'btcusdt', period: '4hour', size: '18' })
    .reply(200, { status: 'ok', data: data.reverse() });
  const bars = await fetchCandles('htx', symbol, { timeframe: '1d', limit: 2, now: t + 2 * 86400000 });
  assert.deepEqual(bars, [{ ...candle, high: 108, close: 106, volume: 12 }]);
});

test('common completed window, reverse ordering and partial venue failures across symbols', async () => {
  for (const asset of ['BTC', 'ETH']) {
    nock('https://' + cases.bybit[0])
      .get(cases.bybit[1])
      .query((q) => q.symbol === asset + 'USDT')
      .reply(200, {
        retCode: 0,
        result: { list: [2, 1, 0, -1].map((i) => [String(t + i * 60000), ...row.slice(1)]) },
      });
    nock('https://' + cases.binance[0])
      .get(cases.binance[1])
      .query(true)
      .reply(503, {});
  }
  const result = await auditLive({
    symbols: [symbol, 'ETH/USDT'],
    exchanges: ['binance', 'bybit'],
    now: t + 125000,
    limit: 2,
  });
  assert.equal(result.pass, false);
  assert.equal(result.series.length, 4);
  for (const item of result.series) {
    if (item.venue === 'binance') {
      assert.ok(item.error);
      assert.equal(item.missing, 2);
    } else {
      assert.equal(item.present, 2);
      assert.deepEqual(item.issues, []);
    }
  }
  assert.ok(nock.isDone());
});

test('default selection invokes each real SDK and aligns ten five-minute markets', async (ctx) => {
  const methods = {
    gateio: [Gate, 'getSpotCandles', 'interval', '5m'],
    kucoin: [KuCoin, 'getKlines', 'type', '5min'],
    coinbase: [Coinbase, 'getPublicProductCandles', 'granularity', 'FIVE_MINUTE'],
    hyperliquid: [Hyperliquid, 'getCandles', 'interval', '5m'],
    kraken: [Kraken, 'getCandles', 'interval', 5],
    htx: [HTX, 'getKlines', 'period', '5min'],
    binance: [Binance, 'getKlines', 'interval', '5m'],
    bybit: [Bybit, 'getKline', 'interval', '5'],
    okx: [OKX, 'getCandles', 'bar', '5m'],
    bitget: [Bitget, 'getSpotCandles', 'granularity', '5min'],
  };
  const checks = exchanges.map((venue) => {
    const [Client, method, key, period] = methods[venue];
    const spy = ctx.mock.method(Client.prototype, method);
    const scope = intercept(venue, [], true);
    return () => {
      assert.equal(spy.mock.callCount(), 1, venue);
      assert.equal(spy.mock.calls[0].arguments[0][key], period, venue);
      scope.done();
    };
  });
  const result = await auditLive({ timeframe: '5m', limit: 1, now: t + 300000 });
  for (const check of checks) check();
  assert.equal(result.venues.length, 10);
  assert.equal(result.pairs.length, 45);
  assert.deepEqual(result.medians, [{ symbol, timestamp: t, close: 101 }]);
  assert.equal(result.score, 100);
  assert.equal(result.pass, true);
});
