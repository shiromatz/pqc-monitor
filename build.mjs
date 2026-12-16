import { cp, rm } from 'node:fs/promises'
import { build } from 'esbuild'

await rm('dist', { recursive: true, force: true })
await cp('public', 'dist', { recursive: true })
await build({
  entryPoints: ['src/monitor.ts', 'src/popup.ts'],
  outdir: 'dist', bundle: true, format: 'esm', target: 'chrome144',
  legalComments: 'eof'
})
