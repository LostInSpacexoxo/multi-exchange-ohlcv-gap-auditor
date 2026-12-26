#!/usr/bin/env node
import { stat, writeFile } from 'node:fs/promises';
import { Command, Option } from 'commander';
import { auditLive, exchanges, mapSymbol } from './live.js';
import type { Exchange } from './live.js';
import { intervals } from './model.js';
import type { AuditReport, Thresholds } from './model.js';
import { auditFile } from './files.js';
import type { FileOptions } from './files.js';
import { formatReport, table } from './report.js';

const program = new Command()
  .name('ohlcv-gap-auditor')
  .version('0.1.0')
  .description('Audit OHLCV completeness, integrity and cross-venue close prices.');
const timeframes = Object.keys(intervals);
program
  .command('exchanges')
  .description('List exchanges, native markets and intervals')
  .option('--json', 'output JSON')
  .action(({ json }) => {
    const rows = exchanges.map((venue) => ({
      venue,
      btc: mapSymbol(venue, 'BTC/USDT'),
      eth: mapSymbol(venue, 'ETH/USDT'),
      timeframes,
    }));
    console.log(
      json
        ? JSON.stringify(rows, null, 2)
        : table([
            ['EXCHANGE', 'BTC/USDT', 'ETH/USDT', 'INTERVALS'],
            ...rows.map((r) => [r.venue, r.btc, r.eth, r.timeframes.join(',')]),
          ]),
    );
  });

function common(name: string, description: string) {
  return program
    .command(name)
    .description(description)
    .addOption(
      new Option('-t, --timeframe <interval>', 'candle duration').choices(timeframes).default('1m'),
    )
    .option('--max-divergence-bps <bps>', 'maximum deviation from median close', Number, 50)
    .option('--wick-bps <bps>', 'maximum wick relative to open', Number, 500)
    .option('--z-score <number>', 'maximum absolute log return z-score', Number, 3)
    .option('--stale-bars <number>', 'maximum age since latest close in bars', Number, 2)
    .option('--strict', 'exit 2 on critical findings')
    .addOption(new Option('--json', 'output JSON').conflicts('csv'))
    .option('--csv', 'output CSV')
    .option('--out <file>', 'write report to file, inferring JSON or CSV from extension');
}

interface Output {
  json?: boolean;
  csv?: boolean;
  out?: string;
  strict?: boolean;
}
async function emit(report: AuditReport, options: Output) {
  const { out, strict, json, csv } = options;
  const format = json
    ? 'json'
    : csv
      ? 'csv'
      : out?.endsWith('.json')
        ? 'json'
        : out?.endsWith('.csv')
          ? 'csv'
          : 'table';
  const content = formatReport(report, format) + '\n';
  if (out) await writeFile(out, content);
  else process.stdout.write(content);
  if (report.series.some((s) => s.error)) process.exitCode = 1;
  else if (strict && !report.pass) process.exitCode = 2;
}

function list(values: string[]) {
  return values.flatMap((s) => s.split(',')).map((s) => s.trim());
}

common('audit', 'Fetch completed public candles using the Siebly SDKs')
  .option('-e, --exchanges <venues...>', 'exchange IDs, comma or space separated (default all)')
  .option('-s, --symbols <pairs...>', 'BASE/QUOTE pairs, comma or space separated (default BTC/USDT)')
  .addOption(new Option('--symbol <pair>', 'single BASE/QUOTE pair').conflicts('symbols'))
  .option('-l, --limit <bars>', 'completed bars per market, 1 to 300', Number, 100)
  .action(
    async (
      opts: Output &
        Thresholds & { symbols?: string[]; symbol?: string; exchanges?: string[]; limit: number },
    ) => {
      const report = await auditLive({
        ...opts,
        exchanges: opts.exchanges
          ? (list(opts.exchanges).map((v) => v.toLowerCase()) as Exchange[])
          : undefined,
        symbols: opts.symbols ? list(opts.symbols) : [opts.symbol ?? 'BTC/USDT'],
      });
      await emit(report, opts);
    },
  );

common('audit-file', 'Audit local JSON, NDJSON or CSV candles offline')
  .argument('[path]', 'input file')
  .option('--file <path>', 'input file instead of positional path')
  .addOption(new Option('--format <format>', 'input format').choices(['csv', 'ndjson', 'json']))
  .option('--symbol <pair>', 'default symbol for unlabeled rows')
  .option('--venue <name>', 'default venue for unlabeled rows')
  .option('--now <ms>', 'reference time for age, in epoch milliseconds', Number)
  .option('--start <ms>', 'inclusive aligned start in epoch milliseconds', Number)
  .option('--end <ms>', 'exclusive aligned end in epoch milliseconds', Number)
  .action(async (path: string | undefined, opts: Output & FileOptions & { file?: string }) => {
    const file = path ?? opts.file;
    if (!file || (path && opts.file)) throw new Error('Provide exactly one input file');
    if (opts.out) {
      const input = await stat(file);
      const output = await stat(opts.out).catch(() => undefined);
      if (input.dev === output?.dev && input.ino === output.ino)
        throw new Error('Choose a different output file');
    }
    await emit(await auditFile(file, opts), opts);
  });
try {
  await program.parseAsync();
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Audit failed');
  process.exitCode = 1;
}
