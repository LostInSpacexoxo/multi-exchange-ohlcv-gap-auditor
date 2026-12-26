# multi-exchange-ohlcv-gap-auditor

```sh
npm install multi-exchange-ohlcv-gap-auditor
npx ohlcv-gap-auditor exchanges
npx ohlcv-gap-auditor audit --symbols BTC/USDT ETH/USDT --timeframe 5m --limit 100
```

For a one-off run after publication, use `npx --yes multi-exchange-ohlcv-gap-auditor exchanges`. To install from GitHub with npm, including before registry publication, run

```sh
npm install github:LostInSpacexoxo/multi-exchange-ohlcv-gap-auditor
npx ohlcv-gap-auditor --help
```

Node.js 20+ · ESM · MIT. Audit completed candles across ten venues or inspect a local data file. Live mode uses keyless public SDK calls only. File mode works offline. There is no telemetry.

## Reproduce an audit offline

This small CSV contains a missing minute and a difference between two venues at the first open.

```sh
cat > bars.csv <<'CSV'
venue,symbol,timestamp,open,high,low,close,volume
east,BTC/USDT,1704067200000,100,103,99,100,2
west,BTC/USDT,1704067200000,100,103,99,102,2
east,BTC/USDT,1704067260000,100,101,99,100,3
CSV
npx ohlcv-gap-auditor audit-file bars.csv --now 1704067320000 --strict
```

The command prints the following report and exits with status 2.

```text
SYMBOL    VENUE  MARKET  BARS  MISSING  AGE_MS  SCORE  RESULT
BTC/USDT  east   -       2/2   0        0       50     FAIL
BTC/USDT  west   -       1/2   1        60000   0      FAIL
BTC/USDT east divergence at 1704067200000 value=99.0099
BTC/USDT west gap at 1704067260000 count=1
BTC/USDT west divergence at 1704067200000 value=99.0099
SYMBOL    LEFT  RIGHT  SAMPLES  MAX_BPS  P95_BPS
BTC/USDT  east  west   1        198.02   198.02
1m  score 25/100  FAIL
```

```sh
npx ohlcv-gap-auditor audit-file bars.csv --now 1704067320000 --json
npx ohlcv-gap-auditor audit-file bars.csv --csv --out findings.csv
npx ohlcv-gap-auditor audit-file bars.csv --start 1704067200000 --end 1704067380000 --out report.json
```

### Input formats

- CSV requires a header. Use the field names above. `venue` and `symbol` are optional in all formats. Their defaults are `local` and `OHLCV`, adjustable with `--venue` and `--symbol`.
- JSON accepts an array or an object with a `candles` array. NDJSON takes one record per line. Each record can be an object with the CSV fields or a tuple like `[1704067200000,100,103,99,102,2]` in timestamp, open, high, low, close, volume order.
- Timestamps represent UTC opens. Use epoch milliseconds, ten-digit epoch seconds, or ISO timestamps with a zone such as `2024-01-01T00:00:00Z`. The library's normalized candles and all report times use milliseconds. Prices and volumes accept finite numbers or decimal strings. Blank or malformed data fails parsing.
- The extension selects the parser. Override it with `--format csv`, `--format json` or `--format ndjson`. Files are read into memory. Each symbol shares a grid from its earliest through its latest observed interval across all venues. Set `--start` inclusive and `--end` exclusive in aligned epoch milliseconds to check missing edges. `--now` fixes the reference clock for age checks.

## Live audits

```sh
npx ohlcv-gap-auditor exchanges
```

```text
EXCHANGE     BTC/USDT  ETH/USDT  INTERVALS
gateio       BTC_USDT  ETH_USDT  1m,5m,15m,1h,4h,1d
kucoin       BTC-USDT  ETH-USDT  1m,5m,15m,1h,4h,1d
coinbase     BTC-USD   ETH-USD   1m,5m,15m,1h,4h,1d
hyperliquid  BTC       ETH       1m,5m,15m,1h,4h,1d
kraken       XBTUSD    ETHUSD    1m,5m,15m,1h,4h,1d
htx          btcusdt   ethusdt   1m,5m,15m,1h,4h,1d
binance      BTCUSDT   ETHUSDT   1m,5m,15m,1h,4h,1d
bybit        BTCUSDT   ETHUSDT   1m,5m,15m,1h,4h,1d
okx          BTC-USDT  ETH-USDT  1m,5m,15m,1h,4h,1d
bitget       BTCUSDT   ETHUSDT   1m,5m,15m,1h,4h,1d
```

```sh
npx ohlcv-gap-auditor audit
npx ohlcv-gap-auditor audit --exchanges binance,bybit,okx --symbols BTC/USDT,ETH/USDT --timeframe 15m --limit 80 --json
npx ohlcv-gap-auditor audit --exchanges gateio kucoin --symbol ETH/USDT --timeframe 1h --wick-bps 250 --z-score 3.5 --csv --out report.csv
npx ohlcv-gap-auditor audit --symbol BTC/USDT --timeframe 4h --max-divergence-bps 75 --strict --out report.json
```

The defaults select all exchanges, BTC/USDT, one-minute intervals and 100 completed bars. `--limit` accepts 1–300 bars so the window fits a single candle request per market. Each venue runs concurrently with the others and processes its symbols in sequence. Requests use a 15-second timeout. The auditor freezes the time window before fetching and excludes the forming candle. A failed venue retains an error and missing count in the report.

**Check the native markets before interpreting divergence.** Coinbase and Kraken map USD, USDC and USDT quotes to USD. Hyperliquid maps those pairs to the base asset's perpetual contract. Other venues use the requested spot quote. The comparison does no FX or basis adjustment. Quote prices and perpetual premiums can explain differences. Listings, region restrictions and rate limits vary. The [HTX spot API](https://huobiapi.github.io/docs/spot/v1/en/) uses Singapore daily boundaries, so the auditor requires six consecutive four-hour bars for each HTX UTC day.

## Reading the report

Both audit commands default to a table. `--json` includes the series, issues, venue summaries, medians and pair statistics. `--csv` identifies those records by the `type` column, including an overall row. `--out` writes to a file and infers CSV or JSON from the extension unless a format flag is set.

| Check | Rule |
| --- | --- |
| Completeness | Count each aligned open once. A gap gives the first missing timestamp and number of consecutive missing bars. Flag duplicates, off-grid opens and backwards steps in input order. SDK responses documented in reverse order are reversed before checking. |
| Age | Age in ms is measured from the latest observed candle's close, floored at zero. Warn above `--stale-bars` intervals, default 2. |
| Integrity | Prices must be positive, the high and low must contain both open and close, and volume must be nonnegative. A flat zero-volume bar is a warning. |
| Wicks and returns | Warn when the larger upper or lower wick exceeds `--wick-bps` (500 by default) relative to open. Compare consecutive log returns against their series mean and population standard deviation. Warn above an absolute `--z-score` of 3 by default. Skip gaps and constant returns. |
| Divergence | Use the first observation per aligned open with valid OHLC. Require at least two venues for the symbol. Compute the median close, averaging the middle two for even counts. Flag absolute distance divided by the median times 10,000 above `--max-divergence-bps` (default 50). |
| Pairs | For each overlapping venue pair, divide the absolute close difference by their midpoint and multiply by 10,000. Report the maximum and nearest-rank p95 of these spreads. Pairs without overlap are omitted. |

The score is the rounded percentage of expected intervals that have an aligned observation and no findings in that interval. Missing or defective slots cost one slot each. Stale age is advisory and does not change historical scores. Venue scores average the symbol scores. The overall score averages venue scores, rounding at each level.

Gaps, sequence or alignment faults, invalid OHLCV, excessive median divergence and fetch errors fail the report. Wicks, returns, flat bars and stale age are warnings. Exit status is **0** for a completed run unless `--strict` finds a failure (**2**). Input, output or SDK errors, including empty live windows, take precedence (**1**).

## ESM library

```js
import { audit, auditFile, auditLive, fetchCandles, formatReport } from 'multi-exchange-ohlcv-gap-auditor';

const local = await auditFile('bars.csv', { timeframe: '1m', now: 1704067320000 });
console.log(formatReport(local));

const live = await auditLive({
  exchanges: ['binance', 'okx'],
  symbols: ['BTC/USDT', 'ETH/USDT'],
  timeframe: '5m',
  limit: 60,
  maxDivergenceBps: 75
});
console.log(live.pass, live.venues, live.pairs);

const candles = await fetchCandles('kucoin', 'BTC/USDT', { timeframe: '1h', limit: 24 });
const result = audit([{ venue: 'kucoin', symbol: 'BTC/USDT', candles }], { timeframe: '1h' });
console.log(formatReport(result, 'csv'));
```

Use `parseCandles(text, format)` to turn a file string into series, and `audit(series, options)` for in-memory checks. `auditLive` retains partial results if requests fail. `fetchCandles` propagates SDK errors. Exported types include `Candle`, `Series`, `AuditOptions`, `LiveOptions` and `AuditReport`.

## Why the Siebly SDKs

The SDKs provide typed request and response models, consistent client setup and WebSocket reconnect handling for streaming applications. This tool uses snapshot REST methods. Hyperliquid's SDK also reads public asset metadata for symbol resolution. SDK broker, referral and channel settings are left unchanged.

| Venue | npm | GitHub |
| --- | --- | --- |
| Gate.io | [gateio-api](https://www.npmjs.com/package/gateio-api) | [sieblyio/gateio-api](https://github.com/sieblyio/gateio-api) |
| KuCoin | [kucoin-api](https://www.npmjs.com/package/kucoin-api) | [sieblyio/kucoin-api](https://github.com/sieblyio/kucoin-api) |
| Coinbase | [coinbase-api](https://www.npmjs.com/package/coinbase-api) | [sieblyio/coinbase-api](https://github.com/sieblyio/coinbase-api) |
| Hyperliquid | [@siebly/hyperliquid-api](https://www.npmjs.com/package/@siebly/hyperliquid-api) | [sieblyio/hyperliquid-api](https://github.com/sieblyio/hyperliquid-api) |
| Kraken | [@siebly/kraken-api](https://www.npmjs.com/package/@siebly/kraken-api) | [sieblyio/kraken-api](https://github.com/sieblyio/kraken-api) |
| HTX | [@siebly/htx-api](https://www.npmjs.com/package/@siebly/htx-api) | [sieblyio/htx-api](https://github.com/sieblyio/htx-api) |
| Binance | [binance](https://www.npmjs.com/package/binance) | [sieblyio/binance](https://github.com/sieblyio/binance) |
| Bybit | [bybit-api](https://www.npmjs.com/package/bybit-api) | [sieblyio/bybit-api](https://github.com/sieblyio/bybit-api) |
| OKX | [okx-api](https://www.npmjs.com/package/okx-api) | [sieblyio/okx-api](https://github.com/sieblyio/okx-api) |
| Bitget | [bitget-api](https://www.npmjs.com/package/bitget-api) | [sieblyio/bitget-api](https://github.com/sieblyio/bitget-api) |

**Hyperliquid disclosure.** The Hyperliquid SDK documents the referral code `SIEBLY` and a 0.1% builder-fee approval limit for trading. This auditor only reads public data. It never submits orders, sets referrals or grants approvals.

## Development

```sh
npm ci
npm run typecheck
npm run lint
npm run build
npm test
npm run verify:package
```

Offline adapter tests block network access and compare the headers, URL and body of each candle request with the corresponding SDK's default request. Public candle requests do not require signatures. Package verification uses npm and tar to check the archive and smoke-test a clean installation.

The optional command `RUN_LIVE_TESTS=1 npm run test:live` contacts all ten exchanges. Without explicit opt-in, `npm run test:live` exits 1 before loading any SDK.
