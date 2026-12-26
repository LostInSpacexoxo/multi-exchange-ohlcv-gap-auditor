import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const temp = mkdtempSync(join(tmpdir(), 'ohlcv-pack-'));
const run = (cmd, args, cwd = temp) => execFileSync(cmd, args, { cwd, encoding: 'utf8' });
try {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  const archive = pkg.name + '-' + pkg.version + '.tgz';
  run('npm', ['pack', '--silent', '--pack-destination', temp], process.cwd());
  const files = run('tar', ['-tzf', archive]).trim().split('\n');
  const required = [
    'package.json',
    'LICENSE',
    'README.md',
    'dist/index.js',
    'dist/index.d.ts',
    'dist/cli.js',
  ];
  for (const name of required) assert.ok(files.includes('package/' + name), 'Missing ' + name);
  const localPath = /(?:\/(?:workspace|home|Users|private\/tmp|tmp)\/|[a-z]:\\Users\\|file:\/\/)/i;
  const sensitive =
    /BEGIN [A-Z ]*PRIVATE KEY|(?:api[_-]?(?:key|secret)|password|_authToken|access[_-]?token)\s*["']?\s*[:=]\s*["']?[^\s"']+|\b(?:ghp_|github_pat_|npm_)[a-z0-9_]{20,}/i;
  for (const file of files) {
    assert.match(
      file,
      /^package\/(?:package\.json|LICENSE|README\.md|dist\/[a-z][a-z0-9-]*\.(?:js|d\.ts))$/,
    );
    const text = run('tar', ['-xOzf', archive, file]);
    assert.doesNotMatch(text, localPath, 'Local path in ' + file);
    assert.doesNotMatch(text, sensitive, 'Possible credential in ' + file);
  }

  writeFileSync(join(temp, 'package.json'), '{"private":true,"type":"module"}');
  run('npm', ['install', '--no-fund', '--no-audit', '--ignore-scripts', './' + archive]);
  const cli = join(temp, 'node_modules', '.bin', 'ohlcv-gap-auditor');
  assert.match(run(cli, ['--help']), /audit-file/);
  assert.equal(run(cli, ['--version']).trim(), pkg.version);
  run(process.execPath, [
    '--input-type=module',
    '--eval',
    `
    import assert from 'node:assert/strict';
    import { audit, exchanges, parseCandles, auditLive } from '${pkg.name}';
    assert.equal(exchanges.length,10);
    assert.equal(typeof auditLive,'function');
    assert.equal(audit(parseCandles('[[0,1,1,1,1,2]]','json'), {now:60000}).score,100);
  `,
  ]);
  console.log(`Verified ${archive} (${files.length} files), installed CLI and ESM library.`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
