// Refresh the bundled MTC signer list from Chrome's published root store.
// Run it deliberately and review the diff. The extension never downloads it.
import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'

const source = 'https://www.gstatic.com/mtcs/cosigners/v1/cosigners.json'
async function get(url) {
  const response = await fetch(url)
  if (!response.ok) throw Error(`${response.status} ${url}`)
  return response.text()
}
const [list,pem] = await Promise.all([get(source).then(JSON.parse),get(source.replace('.json','.pem'))])

// DER SubjectPublicKeyInfo header of a pure ML-DSA-44 key, the only signer
// algorithm Chrome's policy permits. Any other key needs a code review first.
const header = '30820532300b060960864801650304031103820521' + '00'
const keys = new Map()
for (const [,body] of pem.matchAll(/-----BEGIN PUBLIC KEY-----([\s\S]+?)-----END PUBLIC KEY-----/g)) {
  const der = Buffer.from(body,'base64')
  keys.set(createHash('sha256').update(der).digest('hex'),der)
}

// Frozen and removed signers are left out, so their certificates stay unconfirmed.
function signers(entries) {
  return Object.fromEntries(entries.filter(s => s.state_history[0].state === 'USABLE')
    .map(s => {
      const key = keys.get(s.key_sha256)
      if (!key?.toString('hex').startsWith(header) || key.length !== 1334) throw Error('Unexpected key for '+s.base_id)
      const from = Date.parse(s.state_history[0].state_start)
      const operators = s.operator_history.map(o => o.name)
      if (!Number.isFinite(from) || !operators.length || operators.some(name => !name)) throw Error('Incomplete entry for '+s.base_id)
      return [s.base_id,{operators,from,key:key.toString('base64')}]
    }))
}
const result = {source,version:list.version,timestamp:list.timestamp,
  issuers:signers(list.issuers.filter(s => s.spec_version === 'DRAFT07')),mirrors:signers(list.mirrors)}
await writeFile('src/mtc-signers.json',JSON.stringify(result,null,2)+'\n')
console.log(`Version ${list.version}: ${Object.keys(result.issuers).length} issuers, ${Object.keys(result.mirrors).length} mirrors`)
