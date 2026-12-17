import { execFileSync } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:https'
import type { ServerResponse } from 'node:http'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as wait } from 'node:timers/promises'

function certificates(dir:string,profile:string) {
  // Keep all keys and the fixture-only trust anchor inside this test run.
  const openssl = (...args:string[])=>execFileSync('openssl',args,{
    cwd:dir,windowsHide:true,stdio:['ignore','pipe','pipe']
  })
  writeFileSync(join(dir,'req.cnf'),'[req]\ndistinguished_name = names\n[names]\n')
  const request = ['req','-config','req.cnf','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1','-noenc']
  openssl(...request,'-x509','-days','2','-subj','/CN=Local test CA','-keyout','root.key','-out','root.pem',
    '-addext','basicConstraints=critical,CA:TRUE,pathlen:0','-addext','keyUsage=critical,keyCertSign,cRLSign')
  openssl(...request,'-new','-subj','/CN=fixture.invalid','-keyout','leaf.key','-out','leaf.csr')
  writeFileSync(join(dir,'leaf.cnf'),[
    'basicConstraints=critical,CA:FALSE','keyUsage=critical,digitalSignature',
    'extendedKeyUsage=serverAuth','subjectAltName=DNS:fixture.invalid,IP:127.0.0.1'
  ].join('\n'))
  openssl('x509','-req','-in','leaf.csr','-CA','root.pem','-CAkey','root.key',
    '-set_serial','1','-days','1','-out','leaf.pem','-extfile','leaf.cnf')

  // Chrome's profile-local ServerCertificate database. The trust settings
  // encode a trusted CA constrained to fixture.invalid and 127.0.0.1/32.
  const root = new X509Certificate(readFileSync(join(dir,'root.pem'))).raw
  const settings = Buffer.concat([Buffer.from('0a020803121b0a0f','hex'),
    Buffer.from('fixture.invalid'),Buffer.from('1a080a047f0000011020','hex')])
  mkdirSync(join(profile,'Default'),{recursive:true})
  const db = new DatabaseSync(join(profile,'Default','ServerCertificate'))
  try {
    db.exec(`CREATE TABLE meta(key LONGVARCHAR NOT NULL UNIQUE PRIMARY KEY, value LONGVARCHAR);
      INSERT INTO meta VALUES('version','1'),('last_compatible_version','1');
      CREATE TABLE certificates(sha256hash_hex TEXT PRIMARY KEY, der_cert BLOB NOT NULL, trust_settings BLOB NOT NULL)`)
    db.prepare('INSERT INTO certificates VALUES(?,?,?)').run(createHash('sha256').update(root).digest('hex'),root,settings)
  } finally { db.close() }
  const primary = {key:readFileSync(join(dir,'leaf.key')),cert:readFileSync(join(dir,'leaf.pem'))}
  function alternate() {
    // Keep the same trusted SAN but change both the key and subject.
    openssl(...request,'-new','-subj','/CN=alternate.fixture.invalid','-keyout','alternate.key','-out','alternate.csr')
    openssl('x509','-req','-in','alternate.csr','-CA','root.pem','-CAkey','root.key',
      '-set_serial','2','-days','1','-out','alternate.pem','-extfile','leaf.cnf')
    return {key:readFileSync(join(dir,'alternate.key')),cert:readFileSync(join(dir,'alternate.pem'))}
  }
  return {primary,alternate}
}

export async function startSite(dir:string) {
  const profile = join(dir,'profile')
  let image:ServerResponse|undefined
  let partial:ServerResponse|undefined
  const held = new Set<ServerResponse>()
  let holdRecheck = false
  let repeated = false
  const targetRequests = {prefetched:0,direct:0}
  let workerRequests = 0
  let frameRequests = 0
  const {primary,alternate} = certificates(dir,profile)
  const server = createServer({...primary,minVersion:'TLSv1.3'},async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    const path = req.url
    if (path === '/repeat-done') { repeated = true; return res.writeHead(204).end() }
    if (path?.startsWith('/history/')) {
      return res.writeHead(200,{'Cache-Control':'private, max-age=120','Content-Type':'text/html'})
        .end('<!doctype html><link rel="icon" href="data:,"><script>onpageshow=e=>window.persisted=e.persisted</script>')
    }
    if (path === '/held' || path?.startsWith('/held?') || (path === '/recheck' && holdRecheck)) {
      held.add(res)
      res.once('close',()=>held.delete(res))
      return
    }
    if (path === '/partial') {
      partial = res
      res.writeHead(200,{'Content-Type':'text/html','Content-Length':16384})
      res.write('<!doctype html><link rel="icon" href="data:,"><p>Still here</p>'+' '.repeat(4096))
      return
    }
    if (path === '/recheck-fail' && holdRecheck) {
      res.writeHead(302,{Location:'https://missing.invalid/'})
      return res.end()
    }
    if (path === '/speculation') {
      return res.writeHead(200,{'Content-Type':'text/html'}).end(`<!doctype html>
        <link rel="icon" href="data:,">
        <script type="speculationrules">
          {"prefetch":[{"source":"list","urls":["/prefetched"],"eagerness":"immediate"}]}
        </script>
        <a id="next" href="/prefetched">Next</a>`)
    }
    if (path === '/prefetched') {
      const prefetch = req.headers['sec-purpose']?.includes('prefetch')
      res.once('finish',()=>{ if (prefetch) targetRequests.prefetched++; else targetRequests.direct++ })
    }
    if (path === '/download') {
      res.writeHead(200,{'Content-Disposition':'attachment; filename=test.txt','Content-Type':'text/plain'})
      return res.end('test')
    }
    if (path === '/204' || path === '/205') return res.writeHead(Number(path.slice(1))).end()
    if (path === '/self' && !req.headers.cookie?.includes('seen=1')) {
      res.writeHead(302,{Location:'/self','Set-Cookie':'seen=1; Secure'})
      return res.end()
    }
    if (path === '/slow') await wait(400)
    if (path === '/slow-main') await wait(40_000)
    if (path === '/hold.png') { image = res; return }
    if (path === '/child-frame') {
      return res.writeHead(200,{'Content-Type':'text/html'}).end(`<script>
        onmessage=async event=>{
          if(event.source!==parent || event.data!=='tick') return
          await fetch('/frame-tick')
          parent.postMessage('done',event.origin)
        }
      </script>`)
    }
    if (path === '/frame-tick') {
      frameRequests++
      return res.writeHead(200,{'Content-Type':'text/plain'}).end('ok')
    }
    if (path === '/post.js') {
      return res.writeHead(200,{'Content-Type':'text/javascript'}).end(`
        onmessage = async () => {
          const response = await fetch('/data',{method:'POST',body:'x'.repeat(1024)})
          postMessage(await response.text())
        }
      `)
    }
    if (path === '/data') {
      if (req.method==='POST') workerRequests++
      req.resume()
      return res.writeHead(200,{'Content-Type':'text/plain'}).end('ok')
    }
    if (path === '/favicon.ico') return res.writeHead(204).end()
    res.writeHead(200,{'Content-Type':'text/html'})
    const icon = path === '/slow' ? '/favicon.ico' : 'data:,'
    res.end('<!doctype html><link rel="icon" href="'+icon+'"><p>Local test</p>'+
      (path === '/edited' ? '<script>onbeforeunload=e=>{e.preventDefault();e.returnValue=true}</script>' : '')+
      (path === '/loading' ? '<img src="/hold.png">' : ''))
  })
  await new Promise<void>((resolve,reject)=>{
    server.once('error',reject)
    server.listen(0,'127.0.0.1',resolve)
  })
  const address = server.address()
  if (!address || typeof address==='string') throw Error('Missing HTTPS listener')
  return {
    profile,origin:'https://fixture.invalid:'+address.port,targetRequests,
    frameOrigin:'https://127.0.0.1:'+address.port,
    get frameRequests() { return frameRequests },
    get workerRequests() { return workerRequests },
    async sibling() {
      let requests = 0
      const sibling = createServer(primary,(req,res)=>{
        if (req.url==='/tick') requests++
        res.writeHead(200,{'Cache-Control':'no-store','Content-Type':'text/html'})
        res.end('<script>setInterval(()=>fetch("/tick"),150)</script>')
      })
      await new Promise<void>((resolve,reject)=>{
        sibling.once('error',reject)
        sibling.listen(0,'127.0.0.1',resolve)
      })
      const addr = sibling.address()
      if (!addr || typeof addr==='string') throw Error('Missing sibling server')
      return {origin:'https://fixture.invalid:'+addr.port,get requests(){return requests},
        close(){sibling.close();sibling.closeAllConnections()}}
    },
    get waiting() { return held.size > 0 },
    get pendingCount() { return held.size },
    holdRecheck() { holdRecheck = true },
    interruptBody() { partial?.destroy() },
    get repeated() { return repeated },
    closeConnections() { server.closeAllConnections() },
    changeCertificate() {
      server.setSecureContext({...alternate(),minVersion:'TLSv1.3'})
      server.closeIdleConnections()
    },
    release(status=200) {
      holdRecheck = false
      for (const res of held)
        res.writeHead(status,{'Content-Type':'text/html'}).end('<!doctype html><link rel="icon" href="data:,">')
      held.clear()
    },
    finishLoad() {
      image?.writeHead(204).end()
      image = undefined
    },
    close() { server.close(); server.closeAllConnections() }
  }
}
