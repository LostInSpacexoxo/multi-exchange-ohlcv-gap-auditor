import { test } from 'node:test';
import assert from 'node:assert/strict';
import { audit } from '../dist/index.js';

const bar = (minute, close = 100, fields = {}) => ({
  timestamp: minute * 60000,
  open: close,
  high: close,
  low: close,
  close,
  volume: 1,
  ...fields,
});
const series = (candles, venue = 'a', symbol = 'BTC/USDT') => ({ venue, symbol, candles });
const single = (candles, opts = {}) => audit([series(candles)], { now: 240000, ...opts }).series[0];
const codes = (report) => report.issues.map((i) => i.code);

test('preserves sequence issues and counts only unique aligned opens', () => {
  const report = single([bar(3), bar(0), bar(0), bar(1.5)]);
  assert.deepEqual(codes(report), ['outOfOrder', 'duplicate', 'misaligned', 'gap']);
  assert.deepEqual(report.issues.at(-1), { code: 'gap', timestamp: 60000, count: 2 });
  assert.equal(report.present, 2);
  assert.equal(report.expected, 4);
  assert.equal(report.score, 25);
  assert.equal(report.pass, false);
});

test('common explicit window includes missing edges, empty series and stale close age', () => {
  const opts = { start: 0, end: 240000, now: 360000 };
  const report = single([bar(1)], opts);
  assert.deepEqual(codes(report), ['gap', 'gap', 'stale']);
  assert.equal(report.missing, 3);
  assert.equal(report.ageMs, 240000);
  assert.equal(single([], opts).score, 0);
  assert.equal(single([bar(0), bar(1), bar(2), bar(3)]).score, 100);
});

test('invalid prices, volumes, relationships, and flat bars', () => {
  const report = single(
    [{ high: 99 }, { low: 101 }, { open: 0 }, { close: -1 }, { volume: -1 }, { volume: 0 }].map(
      (fields, i) => bar(i, 100, fields),
    ),
  );
  assert.deepEqual(codes(report), [
    'invalidOHLC',
    'invalidOHLC',
    'invalidOHLC',
    'invalidOHLC',
    'invalidVolume',
    'flat',
  ]);
  assert.equal(report.score, 0);
});
test('wick threshold is strict and z scores detect unusual returns', () => {
  const candles = Array.from({ length: 15 }, (_, i) => bar(i));
  candles[0].high = 101;
  candles[1].low = 98;
  candles.push(bar(15, 120));
  const report = single(candles, { wickBps: 100, zScore: 3 });
  assert.deepEqual(codes(report), ['wick', 'return']);
  assert.equal(report.issues[0].value, 200);
  assert.ok(report.issues[1].value > 3);
  assert.equal(report.pass, true);
});

test('median deviations isolate symbols and exclude invalid and duplicate observations', () => {
  const report = audit(
    [
      series([bar(0), bar(1)]),
      series([bar(0, 101), bar(1, 100), bar(1, 500)], 'b'),
      series([bar(0, 120), bar(1, -1)], 'c'),
      series([bar(0, 10)], 'a', 'ETH/USDT'),
    ],
    { now: 120000, maxDivergenceBps: 100 },
  );
  assert.equal(report.pass, false);
  assert.deepEqual(
    report.medians.map((m) => m.close),
    [101, 100],
  );
  const issue = report.series[2].issues.find((i) => i.code === 'divergence');
  assert.equal(issue.value, (19 / 101) * 10000);
  assert.equal(report.pairs.length, 3);
  assert.equal(report.pairs[0].maxBps, (1 / 100.5) * 10000);
  assert.equal(report.pairs[0].samples, 2);
  assert.equal(report.pairs[2].samples, 1);
});

test('nearest rank p95, even median, cross-venue bounds, equality at threshold', () => {
  const bars = Array.from({ length: 20 }, (_, i) => bar(i, 99));
  const result = audit(
    [
      series(bars),
      series(
        bars.map((_, i) => bar(i, i === 19 ? 120 : 101)),
        'b',
      ),
    ],
    { maxDivergenceBps: 100 },
  );
  assert.equal(result.medians[0].close, 100);
  assert.equal(result.pairs[0].p95Bps, 200);
  assert.ok(result.pairs[0].maxBps > 200);
  assert.equal(codes(result.series[0]).filter((c) => c === 'divergence').length, 1);
  assert.equal(audit([series([bar(0)]), series([bar(2)], 'b')]).series[0].missing, 2);
});
test('rejects invalid options and timestamps and compresses long holes', () => {
  assert.throws(() => single([bar(0)], { timeframe: '7m' }));
  assert.throws(() => single([bar(0)], { wickBps: -1 }));
  assert.throws(() => single([bar(NaN)]));
  assert.throws(() => single([bar(0)], { start: 1 }));
  assert.equal(single([bar(0), bar(10000000)]).issues[0].count, 9999999);
});

test('venue rollups average symbol scores and stale age does not change historical quality', () => {
  const inputs = [series([bar(0)]), series([bar(0, 0)], 'a', 'ETH/USDT'), series([bar(0)], 'b')];
  const result = audit(inputs, { now: 60000 });
  assert.deepEqual(result.venues, [
    { venue: 'a', score: 50, pass: false },
    { venue: 'b', score: 100, pass: true },
  ]);
  assert.deepEqual(audit(inputs, { now: 900000 }).venues, result.venues);
  assert.equal(result.score, 75);
});

test('off-grid observations cannot give a complete grid a perfect score', () => {
  const item = single([bar(0), bar(0.5), bar(1)]);
  assert.equal(item.score, 50);
  assert.equal(item.pass, false);
});
