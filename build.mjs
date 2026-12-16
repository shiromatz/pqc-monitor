import { cp, rm, writeFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { Resvg } from '@resvg/resvg-js'
import { colors, icons, positions, sizes } from './src/presentation.ts'

// At 16px each cell has seven pixels and the two-pixel gutter stays transparent.
const tile = {
  g: ['#00845c', '<path d="M1.4 3.5 3 5.1 5.7 2" stroke="white" stroke-width="1.4" fill="none"/>'],
  y: ['#ffca37', '<circle cx="3.5" cy="3.5" r="1.3" fill="#523505"/>'],
  r: ['#c72342', '<path d="M1.4 3.5H5.6" stroke="white" stroke-width="1.5"/>']
}
function grid(key) {
  return Array.from(key,(code,i) => {
    const [fill,symbol] = tile[code]
    return `<g transform="translate(${i%2*9} ${i<2?0:9})">
      <rect width="7" height="7" rx="1.55" fill="${fill}"/>${symbol}</g>`
  }).join('')
}
async function render(key, artwork) {
  const paths = icons(key)
  for (const size of sizes) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 16 16">${artwork}</svg>`
    const raster = new Resvg(svg,{font:{loadSystemFonts:false}}).render()
    await writeFile('dist/'+paths[size],raster.asPng())
  }
}

await rm('dist', { recursive: true, force: true })
await cp('public', 'dist', { recursive: true })
const grids = positions.reduce(keys => keys.flatMap(k => Object.keys(colors).map(c => k+c)), [''])
for (const key of grids) await render(key,grid(key))

await render('plain', `<rect width="16" height="16" rx="3.5" fill="#bf1737"/>
  <path d="M5 9V5.8a3 3 0 0 1 6 0" stroke="white" stroke-width="1.8" fill="none"/>
  <rect x="3" y="7.5" width="10" height="6" rx="1.3" fill="white"/>
  <path d="M8 9.3V12" stroke="#bf1737" stroke-width="1.8"/>`)
await render('broken', `<path d="M8 0 15 2.3V7Q15 12.7 8 16 1 12.7 1 7V2.3Z" fill="#bf1737"/>
  <path d="M8 3.5V9" stroke="white" stroke-width="2.3"/>
  <circle cx="8" cy="11.5" r="1.25" fill="white"/>`)

await build({
  entryPoints: ['src/monitor.ts', 'src/popup.ts'],
  outdir: 'dist', bundle: true, format: 'esm', target: 'chrome144',
  legalComments: 'eof'
})
