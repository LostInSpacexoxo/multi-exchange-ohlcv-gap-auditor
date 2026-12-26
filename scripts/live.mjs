import assert from 'node:assert/strict';

if (process.env.RUN_LIVE_TESTS !== '1') {
  console.error('Live SDK requests disabled. Opt in with RUN_LIVE_TESTS=1.');
  process.exitCode = 1;
} else {
  const { auditLive, exchanges } = await import('../dist/index.js');
  const result = await auditLive({ limit: 5, timeframe: '5m' });
  assert.equal(result.series.length, 10);
  for (const venue of exchanges) {
    const item = result.series.find((s) => s.venue === venue);
    console.log(venue, item.present, item.error ?? 'bars');
    assert.ok(!item.error && item.present > 0 && item.present <= 5, venue);
    assert.ok(item.score >= 0 && item.score <= 100);
    assert.ok(
      !item.issues.some((i) =>
        ['invalidOHLC', 'invalidVolume', 'misaligned', 'outOfOrder'].includes(i.code),
      ),
      venue,
    );
  }
  assert.ok(result.medians.length && result.pairs.length);
}
