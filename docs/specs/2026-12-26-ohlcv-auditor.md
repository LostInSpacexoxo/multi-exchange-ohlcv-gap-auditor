# OHLCV gap auditor v0.1.0

## Goal
Deliver a Node 20+ TypeScript ESM library and CLI to measure candle quality within and across ten exchanges, including offline files.

## Decisions
- Use only the named SDKs' keyless public candle methods, preserving SDK defaults and attribution. Map canonical pairs to venue products and expose the native market in results.
- Normalize open times to UTC milliseconds. Live audits target the last N completed intervals on a common clock. File audits infer the range from observations unless explicitly bounded. Preserve input order for sequence checks.
- Report structural and integrity issues, configurable wick/return anomalies, deviations from per-symbol median closes, and pairwise absolute spread statistics. Document scoring, thresholds, and strict exit behavior.
- Keep network operations out of default tests. Exercise real SDK request construction with mocked transport and compare attribution against SDK defaults. Gate live checks on explicit opt-in.

- Bound a live window to 1–300 bars for single-request coverage. Assemble HTX UTC days from six consecutive four-hour bars. Disclose mixed quote currencies and perpetuals.
- Average symbol scores per venue, then average venue scores. Keep clock-dependent age warnings separate from historical quality. Exit 2 for strict critical findings and 1 for operational errors.

## Acceptance criteria
All ten adapters support all six intervals, multi-symbol audits and venue subsets. The CLI lists mappings, audits live or JSON/NDJSON/CSV files, and writes table, JSON or CSV reports. Strict mode fails on gaps and excessive divergence. Publishable MIT package includes compiled ESM, types, executable and usage examples.

## Test plan
Cover time grids, malformed and anomalous bars, score and divergence calculations, file formats and CLI exits, and every adapter offline. Run lint, typecheck, build, offline tests, verify the disabled live gate, and smoke-test a packed installation. Do not contact production services during development.
