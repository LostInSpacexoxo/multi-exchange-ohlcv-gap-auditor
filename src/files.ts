import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { parse } from 'csv-parse/sync';
import { audit } from './audit.js';
import type { AuditOptions, Candle } from './model.js';

export type FileFormat = 'csv' | 'ndjson' | 'json';
export interface FileOptions extends AuditOptions {
  format?: FileFormat;
  symbol?: string;
  venue?: string;
}

function readRows(text: string, format: string): unknown[] {
  switch (format) {
    case 'csv':
      return parse(text, {
        columns: (columns: string[]) => columns.map((name) => name.trim().toLowerCase()),
        trim: true,
        skip_empty_lines: true,
      });
    case 'ndjson':
    case 'jsonl':
      return text
        .split(/\r?\n/)
        .filter((line) => line.trim())
        .map((line) => JSON.parse(line));
    case 'json': {
      const value: unknown = JSON.parse(text);
      if (Array.isArray(value)) return value;
      if (value && typeof value === 'object' && 'candles' in value && Array.isArray(value.candles))
        return value.candles;
      throw new Error('Expected a JSON array of candles');
    }
    default:
      throw new Error('Expected CSV, NDJSON or JSON input');
  }
}

function decimal(value: unknown) {
  if (typeof value === 'number') return value;
  return typeof value === 'string' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())
    ? Number(value)
    : NaN;
}

function openTime(value: unknown) {
  if (typeof value === 'string' && /^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/i.test(value))
    return Date.parse(value);
  const number = decimal(value);
  return number >= 1e9 && number < 1e10 ? number * 1000 : number;
}

function label(value: unknown, index: number) {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9_./:-]*$/i.test(value))
    throw new Error(`Invalid label in record ${index + 1}`);
  return value;
}

export function parseCandles(
  text: string,
  format: FileFormat,
  options: Pick<FileOptions, 'symbol' | 'venue'> = {},
) {
  const rows = readRows(text.replace(/^\uFEFF/, ''), format);
  if (!rows.length) throw new Error('No candles in file');
  const groups = new Map<string, { venue: string; symbol: string; candles: Candle[] }>();
  for (const [index, row] of rows.entries()) {
    if (!row || typeof row !== 'object') throw new Error(`Invalid record ${index + 1}`);
    const data = row as Record<string, unknown>;
    const [time, o, h, l, c, v] = Array.isArray(row)
      ? row
      : [
          data.timestamp ?? data.openTime ?? data.opentime ?? data.open_time ?? data.time ?? data.t,
          data.open ?? data.o,
          data.high ?? data.h,
          data.low ?? data.l,
          data.close ?? data.c,
          data.volume ?? data.v,
        ];
    const candle = {
      timestamp: openTime(time),
      open: decimal(o),
      high: decimal(h),
      low: decimal(l),
      close: decimal(c),
      volume: decimal(v),
    };
    if (
      !Object.values(candle).every(Number.isFinite) ||
      !Number.isSafeInteger(candle.timestamp) ||
      candle.timestamp < 0
    ) {
      throw new Error(`Invalid timestamp or OHLCV field in record ${index + 1}`);
    }
    const venue = label(data.venue ?? data.exchange ?? options.venue ?? 'local', index);
    const symbol = label(data.symbol ?? options.symbol ?? 'OHLCV', index).toUpperCase();
    const key = venue + '\0' + symbol;
    const group = groups.get(key) ?? { venue, symbol, candles: [] };
    group.candles.push(candle);
    groups.set(key, group);
  }
  return [...groups.values()];
}

export async function auditFile(path: string, options: FileOptions = {}) {
  const format = options.format ?? (extname(path).slice(1).toLowerCase() as FileFormat);
  return audit(parseCandles(await readFile(path, 'utf8'), format, options), options);
}
