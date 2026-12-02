import { execFileSync } from 'node:child_process';
import { build } from 'esbuild';
await Promise.all(['main', 'preload'].map((entry) => build({
  entryPoints: [`src/${entry}/index.ts`],
  outfile: `dist/${entry}/index.cjs`,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron'],
  sourcemap: true,
})));
let commit = process.env.GITHUB_SHA ?? 'unknown';
try { commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
catch { /* Source archives may not have Git metadata. */ }
const epoch = process.env.SOURCE_DATE_EPOCH;
const timestamp = epoch === undefined ? Date.now() : Number(epoch) * 1000;
const date = new Date(timestamp);
if (epoch !== undefined && (!/^\d+$/.test(epoch) || Number.isNaN(date.valueOf()))) throw new Error('Invalid SOURCE_DATE_EPOCH.');
await build({ entryPoints: ['src/control/entry.ts'], outfile: 'dist/control/cli.cjs', bundle: true,
  platform: 'node', format: 'cjs', target: 'node24', sourcemap: true,
  define: { __CONTROL_BUILD_COMMIT__: JSON.stringify(commit), __CONTROL_BUILD_DATE__: JSON.stringify(date.toISOString()) },
});
