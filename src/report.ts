import type { AuditReport } from './model.js';

type Field = string | number | boolean | undefined | null;
export function table(rows: Field[][]) {
  const widths = rows[0]!.map(() => 0);
  for (const row of rows)
    row.forEach((v, i) => {
      widths[i] = Math.max(widths[i]!, String(v ?? '-').length);
    });
  return rows
    .map((row) =>
      row
        .map((v, i) => String(v ?? '-').padEnd(widths[i]!))
        .join('  ')
        .trimEnd(),
    )
    .join('\n');
}

function csv(report: AuditReport) {
  const columns = [
    'type',
    'symbol',
    'venue',
    'market',
    'otherVenue',
    'timeframe',
    'start',
    'end',
    'expected',
    'present',
    'missing',
    'ageMs',
    'score',
    'pass',
    'error',
    'code',
    'timestamp',
    'count',
    'value',
    'samples',
    'maxBps',
    'p95Bps',
  ] as const;
  const lines = [columns.join(',')];
  function append(type: string, data: Partial<Record<(typeof columns)[number], Field>>) {
    const row = { ...data, type, timeframe: report.timeframe };
    lines.push(
      columns
        .map((k) => {
          const s = String(row[k] ?? '');
          return /[",\r\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
        })
        .join(','),
    );
  }
  append('overall', { score: report.score, pass: report.pass });
  for (const venue of report.venues) append('venue', venue);
  for (const item of report.series) {
    append('series', item);
    for (const issue of item.issues)
      append('issue', { symbol: item.symbol, venue: item.venue, ...issue });
  }
  for (const { symbol, timestamp, close } of report.medians)
    append('median', { symbol, timestamp, value: close });
  for (const pair of report.pairs) append('pair', { ...pair, venue: pair.left, otherVenue: pair.right });
  return lines.join('\n');
}

export function formatReport(report: AuditReport, format: 'table' | 'csv' | 'json' = 'table') {
  if (format === 'json') return JSON.stringify(report, null, 2);
  if (format === 'csv') return csv(report);
  const lines = [
    table([
      ['SYMBOL', 'VENUE', 'MARKET', 'BARS', 'MISSING', 'AGE_MS', 'SCORE', 'RESULT'],
      ...report.series.map((s) => [
        s.symbol,
        s.venue,
        s.market,
        `${s.present}/${s.expected}`,
        s.missing,
        s.ageMs,
        s.score,
        s.pass ? 'PASS' : 'FAIL',
      ]),
    ]),
  ];
  for (const s of report.series) {
    const label = s.symbol + ' ' + s.venue;
    if (s.error) lines.push(label + ' ' + s.error);
    for (const i of s.issues)
      lines.push(
        `${label} ${i.code} at ${i.timestamp}` +
          (i.count === undefined ? '' : ` count=${i.count}`) +
          (i.value === undefined ? '' : ` value=${Number(i.value.toFixed(4))}`),
      );
  }
  if (report.venues.length < report.series.length) {
    lines.push(
      table([
        ['VENUE', 'SCORE', 'RESULT'],
        ...report.venues.map((v) => [v.venue, v.score, v.pass ? 'PASS' : 'FAIL']),
      ]),
    );
  }
  if (report.pairs.length)
    lines.push(
      table([
        ['SYMBOL', 'LEFT', 'RIGHT', 'SAMPLES', 'MAX_BPS', 'P95_BPS'],
        ...report.pairs.map((p) => [
          p.symbol,
          p.left,
          p.right,
          p.samples,
          p.maxBps.toFixed(2),
          p.p95Bps.toFixed(2),
        ]),
      ]),
    );
  lines.push(`${report.timeframe}  score ${report.score}/100  ${report.pass ? 'PASS' : 'FAIL'}`);
  return lines.join('\n');
}
