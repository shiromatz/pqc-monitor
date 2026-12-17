import { cp, readFile, rm, writeFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { Resvg } from '@resvg/resvg-js'
import { colors, icons, positions, sizes } from './src/presentation.ts'

// Use the full toolbar canvas. A hairline divider leaves room for bold marks.
const tile = {
  g: ['#00754e', '<path d="M1 3.9 3.1 6 6.9 1.75" stroke="white" stroke-width="1.72" fill="none"/>'],
  y: ['#ffcc31', '<circle cx="3.84" cy="3.84" r="1.85" fill="#462e00"/>'],
  r: ['#c71538', '<path d="M1 3.84H6.68" stroke="white" stroke-width="1.95"/>']
}
function grid(key) {
  return Array.from(key,(code,i) => {
    const [fill,symbol] = tile[code]
    return `<g transform="translate(${i%2*8.32} ${i<2?0:8.32})">
      <rect width="7.68" height="7.68" rx=".85" fill="${fill}"/>${symbol}</g>`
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
await cp('LICENSE','dist/LICENSE')

// Include the upstream text verbatim, including notices esbuild does not retain.
const bundled = ['@peculiar/asn1-rsa','@peculiar/asn1-schema','@peculiar/asn1-x509','@peculiar/utils','asn1js']
const notices = await Promise.all(bundled.map(async name => {
  const path = 'node_modules/'+name+'/'
  const {version} = JSON.parse(await readFile(path+'package.json','utf8'))
  return name+' '+version+'\n\n'+await readFile(path+'LICENSE','utf8')
}))
await writeFile('dist/THIRD_PARTY_NOTICES.txt',notices.join('\n\n'))

const securityInfo = process.argv.includes('--security-info')
if (securityInfo) {
  const manifest = JSON.parse(await readFile('public/manifest.json','utf8'))
  manifest.permissions.push('webRequest')
  manifest.host_permissions = manifest.optional_host_permissions
  delete manifest.optional_host_permissions
  await writeFile('dist/manifest.json',JSON.stringify(manifest,null,2)+'\n')
}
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
  define: {ENABLE_SECURITY_INFO: String(securityInfo)},
  outdir: 'dist', bundle: true, format: 'esm', target: 'chrome144',
  legalComments: 'eof'
})
