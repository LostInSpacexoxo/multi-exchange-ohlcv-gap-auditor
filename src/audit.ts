import { settings } from './model.js';
import type { AuditOptions, AuditReport, Candle, Issue, Series, SeriesReport } from './model.js';

type Settings = ReturnType<typeof settings>;
const ascending = (a: number, b: number) => a - b;
const critical = new Set<Issue['code']>([
  'gap',
  'duplicate',
  'outOfOrder',
  'misaligned',
  'invalidOHLC',
  'invalidVolume',
  'divergence',
]);

function checkBar(bar: Candle, issues: Issue[], wickBps: number) {
  const { timestamp, open, high, low, close, volume } = bar;
  const valid =
    [open, high, low, close].every((n) => Number.isFinite(n) && n > 0) &&
    high >= Math.max(open, close) &&
    low <= Math.min(open, close);
  if (!valid) issues.push({ code: 'invalidOHLC', timestamp });
  if (!Number.isFinite(volume) || volume < 0) issues.push({ code: 'invalidVolume', timestamp });
  if (valid && high === low && volume === 0) issues.push({ code: 'flat', timestamp });
  if (valid) {
    const wick = Math.max(high - Math.max(open, close), Math.min(open, close) - low);
    const value = (wick / open) * 10000;
    if (value > wickBps) issues.push({ code: 'wick', timestamp, value });
  }
  return valid;
}

function checkReturns(closes: Map<number, number>, issues: Issue[], config: Settings) {
  const returns = [];
  for (const [timestamp, close] of closes) {
    const previous = closes.get(timestamp - config.step);
    if (previous !== undefined) returns.push({ timestamp, r: Math.log(close) - Math.log(previous) });
  }
  if (returns.length < 2) return;
  const mean = returns.reduce((sum, { r }) => sum + r, 0) / returns.length;
  const sd = Math.sqrt(returns.reduce((sum, { r }) => sum + (r - mean) ** 2, 0) / returns.length);
  if (sd <= Number.EPSILON) return;
  for (const { timestamp, r } of returns) {
    const value = Math.abs(r - mean) / sd;
    if (value > config.zScore) issues.push({ code: 'return', timestamp, value });
  }
}

function inspect(input: Series, start: number, end: number, now: number, config: Settings) {
  const { candles, ...labels } = input;
  const { step } = config;
  const issues: Issue[] = [];
  const seen = new Set<number>();
  const aligned = new Set<number>();
  const closes = new Map<number, number>();
  let previous = -1;
  let latest = -1;
  for (const bar of candles) {
    const { timestamp } = bar;
    if (timestamp < start || timestamp >= end) continue;
    if (timestamp < previous) issues.push({ code: 'outOfOrder', timestamp });
    previous = timestamp;
    latest = Math.max(latest, timestamp);
    const duplicate = seen.has(timestamp);
    if (duplicate) issues.push({ code: 'duplicate', timestamp });
    seen.add(timestamp);
    const valid = checkBar(bar, issues, config.wickBps);
    if (timestamp % step !== 0) {
      issues.push({ code: 'misaligned', timestamp });
      continue;
    }
    aligned.add(timestamp);
    if (!duplicate && valid) closes.set(timestamp, bar.close);
  }

  // Store runs of absent opens without expanding a potentially huge sparse time grid.
  let cursor = start;
  for (const timestamp of [...aligned].sort(ascending).concat(end)) {
    if (timestamp > cursor)
      issues.push({ code: 'gap', timestamp: cursor, count: (timestamp - cursor) / step });
    cursor = timestamp + step;
  }
  const ageMs = latest < 0 ? null : Math.max(0, now - latest - step);
  if (ageMs !== null && ageMs > config.staleBars * step) {
    issues.push({ code: 'stale', timestamp: latest, value: ageMs });
  }
  checkReturns(closes, issues, config);
  const expected = (end - start) / step;
  const report: SeriesReport = {
    ...labels,
    start,
    end,
    expected,
    present: aligned.size,
    missing: expected - aligned.size,
    ageMs,
    issues,
    score: 0,
    pass: false,
  };
  return { report, closes, aligned };
}

type Inspected = ReturnType<typeof inspect>;

function compare(group: Inspected[], result: AuditReport, threshold: number) {
  if (group.length < 2) return;
  const symbol = group[0]!.report.symbol;
  const times = new Set<number>();
  for (const { closes } of group) for (const t of closes.keys()) times.add(t);
  for (const timestamp of [...times].sort(ascending)) {
    const values = group.flatMap(({ closes }) => closes.get(timestamp) ?? []).sort(ascending);
    if (values.length < 2) continue;
    const mid = Math.floor(values.length / 2);
    const close = values.length % 2 ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2;
    result.medians.push({ symbol, timestamp, close });
    for (const { report, closes } of group) {
      const price = closes.get(timestamp);
      if (price === undefined) continue;
      const value = (Math.abs(price - close) / close) * 10000;
      if (value > threshold) report.issues.push({ code: 'divergence', timestamp, value });
    }
  }

  for (const [index, a] of group.entries()) {
    for (const b of group.slice(index + 1)) {
      const spreads = [];
      for (const [time, price] of a.closes) {
        const other = b.closes.get(time);
        if (other !== undefined) spreads.push((Math.abs(price - other) / ((price + other) / 2)) * 10000);
      }
      const samples = spreads.length;
      if (!samples) continue;
      spreads.sort(ascending);
      result.pairs.push({
        symbol,
        left: a.report.venue,
        right: b.report.venue,
        samples,
        maxBps: spreads[samples - 1]!,
        p95Bps: spreads[Math.ceil(samples * 0.95) - 1]!,
      });
    }
  }
}

function bounds(group: Series[], step: number, options: AuditOptions) {
  let first = Infinity;
  let last = -Infinity;
  for (const { candles } of group) {
    for (const { timestamp } of candles) {
      if (
        !Number.isSafeInteger(timestamp) ||
        timestamp < 0 ||
        timestamp > Number.MAX_SAFE_INTEGER - step
      ) {
        throw new Error('Expected an open timestamp in epoch milliseconds');
      }
      first = Math.min(first, timestamp);
      last = Math.max(last, timestamp);
    }
  }
  const start = options.start ?? Math.floor(first / step) * step;
  const end = options.end ?? (Math.floor(last / step) + 1) * step;
  if (![start, end].every((t) => Number.isSafeInteger(t) && t >= 0 && t % step === 0) || end <= start) {
    throw new Error('Expected candles or a nonempty aligned [start, end) window');
  }
  return { start, end };
}

export function audit(inputs: readonly Series[], options: AuditOptions = {}): AuditReport {
  const config = settings(options);
  const now = options.now ?? Date.now();
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('Invalid audit time');
  if (!inputs.length) throw new Error('No series to audit');
  const groups = new Map<string, Series[]>();
  for (const input of inputs) {
    const group = groups.get(input.symbol) ?? [];
    if (!input.venue || !input.symbol || group.some((s) => s.venue === input.venue)) {
      throw new Error('Expected distinct, nonempty venue and symbol combinations');
    }
    group.push(input);
    groups.set(input.symbol, group);
  }
  const result: AuditReport = {
    timeframe: config.timeframe,
    series: [],
    venues: [],
    medians: [],
    pairs: [],
    score: 0,
    pass: true,
  };
  const venues = new Map<string, SeriesReport[]>();
  for (const group of groups.values()) {
    const { start, end } = bounds(group, config.step, options);
    const checked = group.map((s) => inspect(s, start, end, now, config));
    compare(checked, result, config.maxDivergenceBps);
    for (const { report, aligned } of checked) {
      const defects = new Set(
        report.issues
          .filter((i) => i.code !== 'gap' && i.code !== 'stale')
          .map((i) => i.timestamp - (i.timestamp % config.step))
          .filter((time) => aligned.has(time)),
      );
      report.score = Math.round((100 * (report.present - defects.size)) / report.expected);
      report.pass = !report.error && !report.issues.some((i) => critical.has(i.code));
      const reports = venues.get(report.venue) ?? [];
      reports.push(report);
      venues.set(report.venue, reports);
      result.series.push(report);
      result.pass &&= report.pass;
    }
  }
  const average = (items: { score: number }[]) =>
    Math.round(items.reduce((sum, s) => sum + s.score, 0) / items.length);
  for (const [venue, reports] of venues) {
    result.venues.push({ venue, score: average(reports), pass: reports.every((r) => r.pass) });
  }
  result.score = average(result.venues);
  return result;
}
