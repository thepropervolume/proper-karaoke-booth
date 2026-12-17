import { controlCliBuildMetadata, controlCliDefines } from './control-cli-build.mjs';
import { build } from 'esbuild';
await Promise.all(['main/index', 'preload/index', 'preload/queue-display', 'preload/event-logs'].map((entry) => build({
  entryPoints: [`src/${entry}.ts`],
  outfile: `dist/${entry}.cjs`,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  // ssh2 supports standard Node crypto without its optional native accelerators.
  external: ['electron', 'cpu-features', '*.node'],
  sourcemap: true,
})));
await build({ entryPoints: ['src/control/entry.ts'], outfile: 'dist/control/cli.cjs', bundle: true,
  platform: 'node', format: 'cjs', target: 'node24', sourcemap: true,
  define: controlCliDefines(controlCliBuildMetadata(process.cwd())),
});
