import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { parse } from 'csv-parse/sync';
import { auditFile, parseCandles } from '../dist/index.js';

const cli = (...args) =>
  spawnSync(process.execPath, ['dist/cli.js', ...args], { encoding: 'utf8', timeout: 5000 });
const t = 1704067200000;
const row = { timestamp: t, open: 100, high: 101, low: 99, close: 100, volume: 2 };

function fixture(ctx, name, data) {
  const dir = mkdtempSync(join(tmpdir(), 'ohlcv-'));
  ctx.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, name);
  writeFileSync(path, data);
  return path;
}

test('exchanges and help work offline', () => {
  const listing = cli('exchanges');
  assert.equal(listing.status, 0);
  assert.match(listing.stdout, /gateio\s+BTC_USDT/);
  assert.match(listing.stdout, /4h/);
  assert.equal(JSON.parse(cli('exchanges', '--json').stdout).length, 10);
  assert.match(cli('--help').stdout, /audit-file/);
});

test('CSV with BOM, headers, epoch seconds and ISO timestamps reports exact gap and strict exit', async (ctx) => {
  const file = fixture(
    ctx,
    'bars.csv',
    '\uFEFFtimestamp,open,high,low,close,volume\r\n"1704067200",100,101,99,100,2\r\n2024-01-01T00:02:00Z,100,101,99,100,2\r\n',
  );
  const now = t + 180000;
  const result = cli('audit-file', file, '--strict', '--json', '--now', String(now));
  assert.equal(result.status, 2, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.deepEqual(report, await auditFile(file, { now }));
  assert.deepEqual(report.series[0].issues, [{ code: 'gap', timestamp: t + 60000, count: 1 }]);
  const table = cli('audit-file', file, '--now', String(now));
  assert.equal(table.status, 0);
  assert.match(table.stdout, /gap/);
  assert.match(table.stdout, /FAIL/);
});

test('NDJSON groups venues and emits CSV with pair and divergence details to a file', (ctx) => {
  const file = fixture(
    ctx,
    'rows.ndjson',
    [
      { ...row, venue: 'first' },
      { ...row, venue: 'second', close: 101 },
    ]
      .map((r) => JSON.stringify(r))
      .join('\n'),
  );
  const out = file + '.csv';
  const result = cli(
    'audit-file',
    file,
    '--max-divergence-bps',
    '10',
    '--strict',
    '--csv',
    '--out',
    out,
  );
  assert.equal(result.status, 2, result.stderr);
  assert.equal(result.stdout, '');
  const rows = parse(readFileSync(out), { columns: true });
  assert.equal(rows.filter((r) => r.code === 'divergence').length, 2);
  assert.equal(rows.find((r) => r.type === 'pair').samples, '1');
  assert.equal(rows.find((r) => r.type === 'median').value, '100.5');
});

test('JSON tuples, wick threshold and stale warning', (ctx) => {
  const file = fixture(ctx, 'bars.json', JSON.stringify([[t, 100, 102, 99, 100, 2]]));
  const result = cli(
    'audit-file',
    file,
    '--symbol',
    'ETH/USDT',
    '--wick-bps',
    '150',
    '--strict',
    '--json',
    '--now',
    String(t + 240000),
  );
  assert.equal(result.status, 0, result.stderr);
  const item = JSON.parse(result.stdout).series[0];
  assert.equal(item.symbol, 'ETH/USDT');
  assert.deepEqual(
    item.issues.map((i) => i.code),
    ['wick', 'stale'],
  );
});

test('invalid inputs never appear as passing reports', (ctx) => {
  const file = fixture(ctx, 'bad.json', '[{}]');
  for (const args of [
    ['audit-file', file],
    ['audit', '--limit', '-2'],
    ['audit', '--exchanges', 'unknown'],
    ['audit', '--timeframe', '2m'],
    ['audit-file', file, '--json', '--csv'],
  ]) {
    const result = cli(...args);
    assert.equal(result.status, 1);
    assert.ok(result.stderr);
  }
  for (const data of [
    '[]',
    '[null]',
    JSON.stringify([{ ...row, volume: '' }]),
    JSON.stringify([{ ...row, timestamp: null }]),
  ]) {
    assert.throws(() => parseCandles(data, 'json'));
  }
});
