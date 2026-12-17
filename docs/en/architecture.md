# Architecture and verification

[PQC monitor](../../README.md) · **English** · [日本語](../ja/architecture.md)

## From navigation to toolbar

1. [The service worker](../../src/monitor.ts) attaches to eligible tabs through [chrome.debugger](https://developer.chrome.com/docs/extensions/reference/api/debugger). [Sessions](../../src/sessions.ts) tracks ownership and monitoring state. The worker enables the Chrome DevTools Protocol (CDP) [Network](https://chromedevtools.github.io/devtools-protocol/tot/Network/) and Page domains. Flat sessions provide partial coverage of child targets.
2. [Page](../../src/page.ts) tracks the top frame, loader, navigation generation, and request IDs within each session. It associates the main document response with the committed frame. The current document stays live while one provisional navigation has its own requests, frames and timers. Commit retires the old document. Cancellation discards the provisional state, even if Chrome already reported a download or a 204 or 205 response. A late event for a retired loader cannot replace the new page.
3. [Collector](../../src/collector.ts) matches response-specific certificate information when available. [ChainProbe](../../src/chain-probe.ts) independently compares two origin lookups for the main HTTPS document.
4. [Assessment](../../src/assessment.ts) classifies the four fields and combines them into server authentication and overall results. [Presentation](../../src/presentation.ts) selects the icon. [The popup](../../src/popup.ts) groups other observed traffic separately. It skips identical snapshots and preserves open sections, help, focus and scroll position when the same observation changes.

## Assessment rules

The extension uses a bundled table of exact names and numeric codes. The references below reflect the assessment on 2026-12-15. Changes to an external registry do not automatically update the extension.

### Key exchange

The hybrid groups in [RFC 10024](https://www.rfc-editor.org/rfc/rfc10024.html) are `X25519MLKEM768`, `SecP256r1MLKEM768`, and `SecP384r1MLKEM1024`. The [earlier Kyber group](https://developers.cloudflare.com/ssl/post-quantum-cryptography/) `X25519Kyber768Draft00` is provisional. Matching a substring of an unknown group name is insufficient.

For [TLS 1.2](https://www.rfc-editor.org/rfc/rfc5246.html#section-7.4.3), an empty group and an exact `keyExchange` value of `RSA` identify static RSA. The key exchange cell is red. There is no separate signed ServerKeyExchange message, so the handshake cell stays yellow when no signature is reported. An RSA certificate or an `ECDHE_RSA` label alone never triggers this rule.

### Symmetric encryption

The extension accepts AES-128-GCM and AES-256-GCM and distinguishes their key lengths. See [NIST's post-quantum cryptography FAQ](https://csrc.nist.gov/projects/post-quantum-cryptography/faqs). ChaCha20-Poly1305 is assessed separately as authenticated encryption with a 256-bit key. A TLS version, HTTP/3, or a generic AES label alone cannot establish the result.

AES-128-CBC and AES-256-CBC have a dedicated explanation. The [TLS recommendations](https://www.rfc-editor.org/rfc/rfc9325.html#section-4.2) distinguish CBC with encrypt-then-MAC. Chrome’s reported cipher and MAC do not establish that negotiation, so these cells stay yellow.

### Certificate chain

[The certificate parser](../../src/certificates.ts) evaluates the public key and certificate signature separately. It handles RSA-PSS parameters and the pure [ML-DSA](https://www.rfc-editor.org/rfc/rfc9881.html) and [SLH-DSA](https://www.rfc-editor.org/rfc/rfc9909.html) object identifiers. Unsupported composite schemes remain unknown.

A matched classical server public key fails the chain criterion. A green certificate cell requires an eligible estimated or verified path, post-quantum public keys through the trust anchor, and matching post-quantum signatures for every certificate below it. The [trust anchor's own signature](https://www.rfc-editor.org/rfc/rfc5280.html#section-6.1) does not affect this check. Chrome performs trust validation. Neither current adapter can supply a verified path bound to the main response.

### Handshake signature

The [IANA SignatureScheme registry](https://www.iana.org/assignments/tls-parameters#tls-signaturescheme) identifies the observed TLS signature. The algorithm and the publication status of its use in TLS have separate fields.

| Scheme | Codes | TLS specification on the reference date |
| --- | --- | --- |
| [ML-DSA](https://csrc.nist.gov/pubs/fips/204/final) | `0x0904–0x0906` | [Awaiting RFC publication](https://datatracker.ietf.org/doc/draft-ietf-tls-mldsa/) |
| [SLH-DSA](https://csrc.nist.gov/pubs/fips/205/final) | `0x0911–0x091c` | [Expired individual draft](https://datatracker.ietf.org/doc/draft-reddy-tls-slhdsa/) |

Both families qualify for a green handshake cell. The extension leaves a missing code unknown. A certificate signature cannot supply the missing value.

### Combined results

A cached, service worker, or unobserved response stays unconfirmed. On a network response, a known failure takes precedence over missing evidence. Server authentication requires a secure connection, a post-quantum handshake with a published TLS specification, and a verified post-quantum path. A green overall result additionally requires qualifying key exchange and symmetric encryption.

The monitor labels a response as prefetched only when Chrome sets [`Network.Response.fromPrefetchCache`](https://chromedevtools.github.io/devtools-protocol/tot/Network/#type-Response). This flag takes precedence over ordinary cache indicators. Service worker handling still takes priority. Earlier TLS details can appear in the disclosure, but the response supplies no current connection ID or certificate estimate. Only the main page gets the inspection prompt.

## Matching certificates to a response

### Response-specific evidence

The standard build uses CDP and omits the `webRequest` permission and listener. Registering the restricted options causes [Chrome 159 to log an error and return](https://github.com/chromium/chromium/blob/159.0.8154.107/extensions/browser/api/web_request/web_request_api.cc#L530-L553) outside JavaScript exception handling. The following response-specific matching applies to the [optional test build](installation.md#load-in-chrome).

The extension prefers DER certificate bytes from [webRequest.SecurityInfo](https://developer.chrome.com/docs/extensions/reference/api/webRequest#type-SecurityInfo). CDP and `webRequest` use distinct request ID spaces. Matching considers the tab, navigation generation, top frame, URL, redirect step, HTTP status, and document ID for resources. Start and response times must each agree within 150 ms.

Only the test build waits 250 ms for a corresponding event. The standard build aggregates other responses immediately and finishes a main certificate comparison as soon as both CDP reads return and the evidence is processed. It skips the match if data is missing or requests are ambiguous. A redirect to the same URL advances the existing request’s step. A distinct request for that URL can still cause an ambiguous match, and competing connections still restrict the estimate. Certificate matching excludes child frames and workers.

If `webRequest` supplies a fingerprint without the leaf DER, two consistent captures can recover the missing public key. The first certificate must match the response attributes and its SHA-256 fingerprint exactly. A confirmed classical key fails the chain criterion, even with a single certificate. A post-quantum key alone leaves the path unconfirmed. A mismatch, timeout, or connection conflict prevents recovery.

### Origin-based estimate

[Network.getCertificate](https://chromedevtools.github.io/devtools-protocol/tot/Network/#method-getCertificate) takes an origin. It has no request or connection ID parameter. The extension starts one lookup on `Network.responseReceived` and another on `Page.frameNavigated` for the main document.

The worker checks site access as navigation starts, or before an explicit reload. Both lookups share that check for the same page, navigation and origin. A redirect to another origin requires a new check. A permission change invalidates pending checks and reads. If the first navigation event was missed, the worker checks access before reading certificates.

During a button-triggered HTTPS inspection with site access, [FaviconHold](../../src/favicon.ts) enables CDP Fetch for the exact URL `<origin>/favicon.ico` on that tab. It can hold one top-frame GET classified as `Other`. The extension resumes it unchanged as soon as both certificate reads finish, without waiting for certificate parsing. A 5-second timer limits the wait for that request. Once paused, the request has a separate 200 ms timer. If the certificate reads time out, the extension releases the hold. Cancellation, navigation changes and permission changes also release the hold. If interception is unavailable, the inspection proceeds without it. Ordinary browsing and browser reloads never enable this feature. All observed connections, including the favicon's, remain subject to the same conflict rules.

A conventional X.509 path estimate requires all of the following.

- Chrome reports a secure network response. The monitor observes no conflicting or missing connection ID for the origin during capture.
- Both lookups yield the same 2–12 distinct, parseable certificates in the same order. The comparison covers the entire DER of each certificate.
- The first certificate agrees with the response's subject and issuer names, validity interval, and subject alternative names. If a matched `webRequest` certificate is available, its SHA-256 fingerprint must also agree.
- Each issuer name matches the next subject name after ASN.1 serialization. A gap rules out an estimate. Name equality establishes neither signature validity nor trust.

Without a response fingerprint the popup labels this an attribute estimate. The fingerprint, when available, identifies only the leaf. A matching estimate can color the certificate cell if the last certificate is self-issued, all issuers carry CA basic constraints with sufficient path length, and issuing keys agree with each signature scheme. Without a fingerprint we additionally require a nonempty subject alternative name list and a handshake signature compatible with the server key. A reported conflicting handshake prevents promotion. The last certificate is a presumed anchor. Unobserved connections and alternate paths remain possible. An estimate never decides the separate authentication or overall verdict. Later requests and popup opens do not replace the captured path.

There is a narrower red-only estimate for conventional X.509 server keys. If the root is absent, the two identical readings may contain just the leaf or a continuous chain with valid issuer constraints and compatible key types. The secure main response needs a connection ID, matching certificate attributes, a nonempty SAN list and a handshake signature compatible with the classical leaf key. Any response fingerprint must match. The popup shows just the server key estimate, leaving the rest of the path unconfirmed.

An overlapping response on a different connection during the two reads can only restrict the estimate to that key. It must be secure, have a positive connection ID and agree on subject, issuer, validity, SANs and handshake signature scheme. A cached resource may lack a connection ID, but must meet the same attribute checks. Conflicting or missing evidence, service worker responses, and changes between the two DER readings preclude this estimate. These rules never qualify a path for green.

## Data handling

New tabs can attach as soon as the monitoring preferences and session state are available. They take priority over queued startup tabs. The worker sends `Network.enable` first and requests Page events and the frame tree in parallel. A matching active loader ID takes precedence over clock skew.

If `Network.requestWillBeSent` is missing, a top-level `Document` response can still match the committed page by frame ID, loader ID and URL excluding the fragment. The monitor keeps the matching key in memory for up to 30 seconds. It requires a connection ID and response time for direct network evidence. It never invents a request time for certificate matching. Only a known main navigation with both certificate captures can yield an estimate. Restored pages, cached responses and service worker responses cannot establish a new network result.

Only the inspection button requests a cache-bypassing reload. With **Auto-monitor** on, the selected tab stays attached. Switching on waits for that tab’s listener or an attachment error. If the user cancels a `beforeunload` prompt, the monitor discards the provisional navigation and resumes tracking the original document. It pauses the five-second start timer while the prompt is open. If no main request starts, it checks that the previous frame and loader are still active and no new URL is pending before restoring the result. The timer ends when the main request starts.

With **Auto-monitor** off, the debugger disconnects after the main response and certificate comparison, on failure or after 15 seconds. The extension saves a [summary](../../src/summary.ts) of a completed check in [session storage](https://developer.chrome.com/docs/extensions/reference/api/storage#property-session). It includes the tab and document IDs, observation time, protocol and algorithm labels, assessment reasons, estimates and verdicts. URLs, origins, other requests, connection IDs, certificates, fingerprints and NetLog data stay out of the summary.

When the extension worker restarts, it checks the active top frame’s document ID in the same tab before restoring the popup and icon. A new document, another inspection, a mode change, stopping monitoring or closing the tab clears the previous result. A cancelled navigation, download or no-content response can leave the same document in place. Chrome clears session storage on browser restart and when the extension is disabled, reloaded or updated.

For an explicit HTTPS check with site access the extension requests [Network.setBypassServiceWorker](https://chromedevtools.github.io/devtools-protocol/tot/Network/#method-setBypassServiceWorker) on that tab. It requests restoration on the main response or commit, cancellation, a change of origin or permissions, failure, or a 15-second timeout. Ordinary reloads leave service worker routing alone. A worker response can carry the script's TLS information even when Chrome reports a network source. The popup explains the source and suppresses those TLS details.

After a `target_closed` notification in automatic mode, the extension waits for a subsequent top-level navigation to commit in that tab before trying one attachment. It records the connection state in session storage so a worker restart or popup read cannot trigger a retry. A failed attempt requires a manual retry. A `canceled_by_user` notification still stops monitoring. Reconnecting never reloads the document or supplies TLS evidence for an earlier response.

The extension does not request or log response bodies, cookies, or authorization headers. Matching URLs stay in memory. Pending requests are limited to 256 per API per document. Frames and resources expire after about 30 seconds. One active main request and its optional webRequest match can outlive that limit until a response, failure or replacement navigation. If the document commits first, the pending CDP request has a 30-second window after commit for a delayed response event. Certificate comparisons wait up to 3 seconds. Raw DER is discarded after analysis. Each certificate set is limited to 12 entries, and other traffic to 60 groups. A new document commit, stopping, and tab closure clear the previous observations.

For tabs and attached child targets, the monitor sets both [CDP network buffer limits](https://github.com/ChromeDevTools/devtools-protocol/blob/master/pdl/domains/Network.pdl#L994-L1001) to zero (`maxTotalBufferSize` and `maxResourceBufferSize`). The monitor needs TLS metadata and certificates, so it never requests buffered response bodies. It sets `maxPostDataSize` to one byte because [Blink treats zero as unlimited](https://github.com/chromium/chromium/blob/main/third_party/blink/renderer/core/inspector/inspector_network_agent.cc#L1393-L1406). Very short POST bodies can still appear in events. The extension ignores them. These settings apply to the debugger session. They leave the page’s data stream and Chrome’s HTTP cache policies unchanged.

## Merkle Tree Certificates

[Chrome's testing instructions](https://googlechrome.github.io/chromerootprogram/cqrp/testing/) describe a test root store for Chrome Canary 152 and later. Test cosigning keys must use ML-DSA-44. Subscriber keys have no equivalent restriction, so identifying an MTC does not identify the handshake signature.

[The MTC parser](../../src/mtc.ts) recognizes the SHA-256 proof layout in [draft -07](https://datatracker.ietf.org/doc/html/draft-ietf-plants-merkle-tree-certs-07#section-6.2) and [draft -09](https://datatracker.ietf.org/doc/html/draft-ietf-plants-merkle-tree-certs-09#section-6.2) with OID `1.3.6.1.5.5.7.6.67`, and the [draft -05 experimental encoding](https://datatracker.ietf.org/doc/html/draft-ietf-plants-merkle-tree-certs-05#section-6.2) with OID `1.3.6.1.4.1.44363.47.0`. The two signature identifiers must agree with parameters absent. The cosignature list uses a three-byte length in the current layout and two bytes in the experimental one.

The parser checks the issuer ID, serial number, subtree bounds, expected inclusion proof length, ordered extensions and cosigner IDs, and complete consumption of the proof. It retains the format and counts. Duplicate or out-of-order IDs and unsupported encodings get a separate diagnostic. An empty cosignature list can occur with a landmark-relative proof. Counting entries cannot establish which cosigners were trusted.

An MTC may have no conventional issuer chain. We skip the ordinary path estimate. A CA ID can leave the reported issuer name empty. For a classical MTC leaf, two matching captures with matching attributes, a nonempty SAN list and a compatible handshake support an estimated red cell. A directly matched classical key also fails. A post-quantum leaf alone stays yellow. The NetLog report needs both a valid CA signature and an explicit independent mirror decision to show that these requirements were met. This does not establish all signer algorithms.

The reviewed Chrome 159 [Network definition](https://chromium.googlesource.com/chromium/src/+/refs/tags/159.0.8154.107/third_party/blink/public/devtools_protocol/domains/Network.pdl) and [webRequest schema](https://chromium.googlesource.com/chromium/src/+/refs/tags/159.0.8154.107/extensions/common/api/web_request.json) expose no dedicated response-specific MTC verification result or accepted cosignatures. The extension neither verifies the Merkle proof nor assigns a post-quantum verdict to its presence.

### NetLog

The optional [local report](usage.md#netlog) reads a user-selected NetLog in the extension tab, up to 32 MiB. Only the tab displays the results. Chrome writes the log to disk separately. It can contain other browsing activity. The extension adds no permissions, uploads nothing and does not persist the file or results.

[The importer](../../src/netlog.ts) matches one main-frame response by origin, header time within 150 ms of CDP `responseTime` and a stream job linked to the socket with the observed `connectionId`. It follows that socket’s verifier job to one verification task. The host, successful result, single valid path and leaf bytes must agree across the relevant events. The SHA-256 fingerprint must match the observed MTC. When response-specific DER is unavailable, the CDP leaf can supply the fingerprint for this comparison. The report requires the logged CA signature and additional signer IDs it attributes to the leaf to have matching entries in its proof.

[Chrome 159’s policy implementation](https://chromium.googlesource.com/chromium/src/+/refs/tags/159.0.8154.107/net/cert/internal/trust_store_chrome.cc#807) logs `CERT_MTC_COSIGNER_POLICY_CHECKED`. The extension distinguishes a verified signature from an explicit `satisfies policy` decision. A local trust anchor, disabled enforcement or outdated signer data can yield a positive policy result without a qualifying mirror. Missing links, multiple verification paths or ambiguous events leave the decision unconfirmed. This diagnostic trusts the selected file and does not independently validate the proof, establish all key algorithms or change a verdict.

## Chrome observations

On 2026-12-15, the unpacked build ran in dedicated profiles on Windows NT 10.0.26300 with Chrome for Testing 159.0.8154.107 (win64) and Node.js 24.20.0. Observations included debugger events, extension messages, tab titles, and popup output. These are historical samples. Site configurations change and the extension never classifies a connection by hostname.

### Network buffer measurements on 2026-12-16

We compared the standard build at `b9af96f` with the revised build on Windows using headless Chrome for Testing 159.0.8154.107. Each build ran twice with fresh profiles. Four monitored tabs each sent a 1 KiB test POST and then streamed 16 separate 4 MiB binary responses from a loopback HTTPS server. Each response used `Cache-Control: no-store`. The page counted bytes as it consumed the stream and discarded the chunks.

The table shows mean Windows private bytes in MiB, sampled two seconds after each stage. We used `SystemInfo.getProcessInfo` to select processes belonging to the test browser. The renderer columns are a subset of the Chrome totals.

| Measurement | Chrome before | Chrome after | Renderers before | Renderers after |
| --- | ---: | ---: | ---: | ---: |
| Before the binary transfers | 501.7 | 513.6 | 246.2 | 258.8 |
| After 128 MiB | 727.8 | 538.3 | 471.8 | 282.7 |
| After 256 MiB | 867.7 | 514.2 | 634.7 | 270.6 |
| After navigating all four tabs | 881.8 | 525.5 | 629.1 | 273.3 |

Renderer growth from baseline to 256 MiB averaged 388.5 MiB before and 11.8 MiB after. The original build started with one fewer renderer. Both builds had 11 renderers at the end of the transfers. These short measurements include other browser allocations and do not predict savings on arbitrary sites or long sessions.

Both builds received all 64 binary responses per run. Each tab counted 17 resources including the POST, kept the same four cells and path estimate, then reset the count on navigation. The POST event included the 1 KiB body with default settings and only indicated its presence with the revised settings.

### Navigation and popup checks on 2026-12-16

We used the standard builds in separate profiles on Windows with headless Chrome for Testing 159.0.8154.107. On a loopback HTTPS site, an attachment response, HTTP 204 and HTTP 205 each used to erase the result and lose the next resource request. After the fix, each kept the original observation time and counted the next request. The browser reported the attachment response and aborted the navigation. The test file did not finish saving. Stopping a slow load also kept the observation. A committed connection error cleared it.

A cookie-setting redirect back to the same URL changed from unknown to the same classical estimate as a direct response. A redirect that switched connections and leaf certificates on the same origin stayed unknown. With a 400 ms response delay, Fetch previously disabled at 216 ms, before the first certificate read at 414 ms. After the fix, reads started at 431 and 440 ms and Fetch disabled at 460 ms. In a separate test that delayed delivery of the certificate results by 350 ms, the favicon resumed about 216 ms after Chrome paused it. The conflicting connection left the certificate cell yellow.

In the Japanese and English popup pages, open details, help, focus and scroll position survived polling, a new resource and load completion. The Japanese baseline lost both open controls and keyboard focus on polling. On the local ML-DSA-44 test site, both explicit check modes showed four green cells with an estimated certificate path.

We repeated the four conditions on the same 20 public home pages as the earlier comparison below, using a fresh baseline from `220e273`. All 80 main responses per build returned HTTP 200. The number of pages with a certificate estimate stayed at 20 on initial navigation and at 20 for each of the two explicit checks. On a normal reload it fell from 19 to 18. Only one four-cell result changed. A direct network response became a service worker response with four unknowns. The baseline had also recorded an extra reload on that site's initial visit. The measurements do not isolate a code effect. Both builds yielded 53 path estimates. Server-key-only estimates fell from 26 to 25. Neither build showed four green cells on a public site.

### Public site comparison on 2026-12-16

We compared the previous and revised builds on the same 20 public home pages in dedicated profiles on Windows with headless Chrome for Testing 159.0.8154.107. The test read the extension's main document result and CDP navigation events. Each column below counts pages with a yellow certificate cell out of 20.

| Action | Before | After |
| --- | ---: | ---: |
| Open a new tab | 4 | 1 |
| Ordinary reload | 7 | 1 |
| Inspect with Auto-monitor on | 5 | 0 |
| Inspect with Auto-monitor off | 5 | 0 |

All remaining certificate cells were estimated red. Full path estimates went from 59 to 53 across 80 observations. The revised build also reported 25 classical server key estimates, including 9 with incomplete paths and 16 with overlapping cached responses. A new tab had a connection conflict and an ordinary reload used a service worker. Both remained unconfirmed. All 40 explicit checks in the revised build recorded the service worker bypass and its removal. Ordinary browsing triggered neither command.

One main document result was complete while the tab was still loading. We collected the missing follow-up inspection separately. These samples measure the evidence available to the extension. They do not establish which path Chrome validated or how often these results occur elsewhere.

### Explicit inspection and site icons on 2026-12-16

Chrome for Testing 159.0.8154.107 on Windows loaded the standard build in a dedicated profile against the local ML-DSA-44 HTTPS fixture. We used the Japanese popup in both switch positions and repeated the same inspection through the popup message handler. With no injected delay, all 12 automatic and 12 one-time inspections showed four green cells with an **Estimated** path. Two ordinary browser reloads never enabled Fetch. The debugger remained attached with Auto-monitor on and disconnected after each one-time inspection.

For timing tests, we delayed delivery of real certificate command results to the extension. With a 50 ms delay all five inspections in each switch position still showed four green cells. With a 350 ms delay, both inspections released the favicon on the timer and left the certificate cell unknown due to a connection conflict. The timer fired about 203 and 208 ms after enabling Fetch. Across the 38 loads, all 76 certificate lookups matched the fixture DERs, all site icon responses returned HTTP 200 and no Fetch command failed. These results cover one controlled origin.

### Certificate capture timing on 2026-12-16

On Windows, Chrome for Testing 159.0.8154.107 reloaded a loopback TLS 1.3 page served by OpenSSL. We recorded permission checks, CDP events and certificate command completions in a dedicated profile for each build. The test compared every lookup with the two DER certificates served by its local fixture. All 48 reads per build matched. The extension did not have the fixture data.

| Explicit reloads with an estimated green certificate cell | Before | After |
| --- | --- | --- |
| Auto-monitor on | 5/12 | 12/12 |
| Auto-monitor off | 8/12 | 10/12 |

In every unconfirmed case a response for `/favicon.ico` arrived on a different connection to the same origin before both lookups finished. Checking permission before reload reduced these conflicts from 11 to 2. The remaining two results stayed unknown under the original matching rules. These timings depend on scheduling and do not predict success rates on other sites.

### Initial navigation and shared button on 2026-12-16

We compared CDP events with the extension's results in Chrome for Testing 159.0.8154.107 using a dedicated profile and a loopback HTTPS server. An immediate new-tab load finished before the monitor captured a response. The popup reported the late start. With a 1.2-second delay, the monitor missed the request start but received the main response before commit. The previous build discarded it. The updated build matched it and showed four green cells, including an estimated certificate path. An already attached tab also showed four green cells. These observations do not establish a capture rate for public sites.

The Japanese popup showed one inspection button with the switch in either position. Both triggered `reloadBypassingCache`. Monitoring stayed attached when enabled and disconnected after a one-time check. Across two runs, each setting produced four green cells once and an unknown certificate cell once. In the second run the automatic check reported a connection ID conflict. The first run did not record the cause of the one-time check's unknown cell.

### Reload behavior on 2026-12-16

We compared the same two public home pages in both modes on Windows with Chrome for Testing 159.0.8154.107. Before the fix, reloading immediately after switching back to Automatic missed the main response on both sites. After the fix, both responses had an observation time. The note.com reload provided network evidence. Google News returned a service worker response, which can [inherit the script’s TLS information](https://github.com/chromium/chromium/blob/159.0.8154.107/content/browser/service_worker/service_worker_main_resource_loader.cc#L1313-L1319). The four cells stayed yellow for that response.

Both new tabs initially loaded before attachment. In Automatic, the explicit reload button recovered network evidence on both sites and also after the Google News service worker response. The four cells agreed with On demand for each site. The popup updated and the debugger remained attached in Automatic. Results can vary across visits.

### Four green cells on 2026-12-16

On Windows, Chrome for Testing 159.0.8154.107 loaded the standard build in a fresh profile with a test root scoped to the local fixture. OpenSSL 3.6.0 served TLS 1.3 on loopback. We used no certificate validation override. Automatic and on-demand inspections both showed four green cells for `X25519MLKEM768`, `ML-DSA-44` in the handshake and the two-certificate chain, and `AES_256_GCM`. Chrome’s verified leaf and root in the test NetLog and the independent CDP capture matched both fixture DERs. Only the test harness had that independent evidence. The extension correctly labeled the chain **Estimated** and kept authentication and the overall verdict incomplete.

The Japanese popup displayed all four explanations. The debugger was attached in automatic mode and detached while idle and after the on-demand check. Navigation cleared the result. The browser log contained no restricted `securityInfo` registration errors.

### Live MTC connection on 2026-12-16

Two isolated Windows profiles ran the final build in Chrome for Testing 159.0.8154.107 with `VerifyMTCs` and `TestRootStore` enabled. These are experimental trust settings. The Japanese profile also enabled `WebRequestSecurityInfo`. The English profile relied on the CDP leaf. Both connections to [TrustAsia’s public demo](https://mtcdemo.trustasia.cn/) used HTTP/1.1 over TLS 1.3 with `X25519MLKEM768`, ECDSA P-256 SHA-256 and AES-128-GCM. Each MTC contained zero inclusion nodes and three cosignatures.

| Signer ID | Chrome’s decision in both captures |
| --- | --- |
| `44494.3.1.4` | Valid CA signature |
| `44494.3.2.1` | Valid additional signature from the same operator as the CA |
| `66252.128.0` | Valid signature from the independent mirror that satisfied policy |

The extension’s tracing session did not expose the decision. We recorded real traffic with `--log-net-log`. For the file input test we packaged complete events from each still-open log as JSON in memory. Both reports agreed with the parser results from the corresponding complete files after Chrome exited. The manual `chrome://net-export/` file dialog, default trust settings, HTTP/2 and QUIC were outside this MTC test.

A subsequent run with the revised policy and the standard build identified the classical EC leaf as an estimate. The English report showed a valid CA signature and qualifying independent mirror.

### Post-quantum authentication and alternate paths (earlier policy)

- **Local private PKI.** Both the root and server certificate used ML-DSA-44. The two certificates Chrome showed for the page matched the test DER. With TLS 1.3, `X25519MLKEM768`, `ML-DSA-44` (`0x0904`), and `AES_256_GCM`, the top row was green/green and the bottom row yellow/green. The popup showed an attribute estimate by default and a high-confidence estimate with `WebRequestSecurityInfo` enabled. Both estimates indicated post-quantum algorithms. Authentication and overall results stayed yellow. This test used conventional X.509 certificates in a private environment.
- **Different chains at one origin.** After each main document capture, three resources used another chain. The test switched in both directions between two different leaves and between two paths with the same leaf and different intermediates. In all four cases, both early captures matched the main path reported by `Security.visibleSecurityStateChanged` in a separate test CDP session. A later lookup returned a different path in two cases. The extension retained the original result in all four. This experiment did not measure races during the two captures.
- **Public sites.** Before the two estimate labels were introduced, example.com, www.wikipedia.org, and badssl.com each yielded four certificates and a classical path estimate. All three certificate cells were yellow. In a separate profile with `WebRequestSecurityInfo` enabled, Wikipedia's leaf fingerprint matched and the response-specific EC key turned the certificate cell red.

### Initial TLS and monitoring tests

| Site | Observed algorithms and transport | Overall |
| --- | --- | --- |
| www.wikipedia.org | TLS 1.3, h2, X25519MLKEM768, ECDSA P-256 SHA-256 (`0x0403`), AES_128_GCM | Red |
| www.cloudflare.com and www.iana.org | h3, X25519MLKEM768, `0x0403`, AES_128_GCM | Red |
| developer.chrome.com and csrc.nist.gov | h2, X25519MLKEM768, `0x0403`, AES_128_GCM | Red |
| badssl.com | TLS 1.2, P-256, RSA PKCS#1 SHA-512 (`0x0601`), AES_128_GCM | Red |

Chrome's [diagnostic](https://chromium.googlesource.com/chromium/src/+/25e6f1fd89b7cd0285e6b529ddc356055d711781/extensions/browser/api/web_request/web_request_api_constants.cc) indicated that `securityInfo` was restricted under the default settings. Wikipedia's four CDP certificates showed EC keys and ECDSA SHA-384 signatures. The experimental profile exposed a single 1,635-byte DER leaf via `webRequest`. Its key and signature matched those observations. Neither configuration established the full path through the extension.

- **Icons and languages.** All 324 grid images matched the expected dimensions and colors across 81 combinations at 16, 32, 48, and 128 px. The welcome page, popup, details, and tab titles were exercised in English and Japanese. French Chrome displayed English when stopped. In the previous layout, with the signature at top right and the cipher at bottom right, Wikipedia and example.com showed green/red over yellow/green. badssl.com showed red/red over yellow/green.
- **Navigation.** An early test exposed a race where `webNavigation` discarded a pending CDP loader. The fix preserves it and reapplies the icon at commit. Local HTTP changed from yellow on a missed response to the red padlock after reload. Same-document navigation preserved the result. A redirect, final document, and separate frame remained distinct. Cached, unobserved history, and service worker responses stayed yellow.
- **Monitoring.** Eight tabs were attached. Stopping cleared the indicators, and resuming showed yellow pending new evidence. After another stop and browser restart, the extension stayed disabled and did not attach to new tabs.

## Automated tests and remaining gaps

The [project commands](../../CONTRIBUTING.md) passed type checking, 42 Node.js tests, and the build. Tests cover 192 combined assessments, 15 post-quantum TLS signature codes, key and signature parsing, malformed input, synthetic paths, NetLog matching and signer decisions, event ordering, aborted navigations, same-URL redirects, favicon timers, popup updates, automatic mode readiness, connection conflicts, changed intermediates, timeouts, on-demand detachment, cancellation, failed reconnects, delayed and superseded requests, prefetch and cache signals, localization, and icons. The [fixtures](../../tests/fixtures) are self-signed test certificates generated with OpenSSL 3.6.0. The repository contains no matching private keys.

### Chrome integration tests

The [CI workflow](../../.github/workflows/ci.yml) runs the standard build in a separate browser test after the Node.js tests. See [Contributing](../../CONTRIBUTING.md#run-the-chrome-tests) for local setup.

On Windows, all twelve [browser cases](../../tests/chrome/smoke.ts) passed locally in headless Chrome for Testing 159.0.8154.107. They exercised the extension worker and popup against a loopback HTTPS server with a temporary profile.

- A tab and a dedicated worker both used the configured network limits. Chrome omitted the 1 KiB POST payloads from the observed events while both responses reached the page and appeared in the traffic count.
- An attachment response and HTTP 204 and 205 kept the original observation and subsequent resource tracking. Chrome denied downloads for this test, so it did not check file saving.
- A cookie redirect to the same URL produced the same classical certificate estimate as a direct response.
- A Speculation Rules link triggered one prefetch. Following the link made no additional request for the destination. The popup showed four yellow cells and named the inspection button. Clicking it sent one direct request to the server, produced an HTTPS assessment and cleared the prefetch guidance.
- The popup kept its open details, explanation, keyboard focus and scroll position through a resource update and load completion. The test opened the popup page in an inactive tab.
- With a 400 ms server delay, both certificate commands ran between enabling and disabling Fetch.
- Chrome kept the leave prompt open for over five seconds. Cancelling restored the previous assessment and observation time. The page continued to report resources, and accepting the second prompt produced a new HTTPS observation.
- An on-demand check detached the debugger, kept the result on HTTP 204 and cleared it on the next document commit.
- A debugger session opened from the extension’s control page blocked a second attachment. After we released the first session, **Reconnect this tab** restored monitoring without a reload. The next navigation produced a secure observation.
- With the test debugger detached from the extension worker, the worker stopped after 30.3 seconds. Reopening the popup restored the same four cells, observation time, authentication and overall verdicts, and toolbar title. A download and HTTP 204 and 205 left the document in place. Reloading the same URL cleared the summary.
- A second extension embedded its own iframe. Chrome reported `target_closed`. HTTP 204 caused no new attachment. The next page triggered exactly one attachment without a reload. New resource requests were observed, and an explicit check captured the missed main response on a new load.
- The server waited 40 seconds before returning the main response. The extension matched it to the original request, reported secure network evidence and estimated the certificate chain.

In a separate local TLS 1.2 test with the same browser, `TLS_RSA_WITH_AES_128_GCM_SHA256` and `TLS_RSA_WITH_AES_128_CBC_SHA` both showed red for static RSA. The cipher cell was green for GCM and yellow for CBC. For `TLS_ECDHE_RSA_WITH_AES_128_CBC_SHA`, Chrome reported X25519 and an RSA-PSS signature. Only the cipher cell was yellow.

### MTC fixtures and simulated display

We compared seven public certificates with [BoringSSL's fixture descriptions](https://boringssl.googlesource.com/boringssl/+/be872851b9e047f7ce775481d96454f66ac22f63/pki/testdata/path_builder_unittest/mtc_plants07/README.md). Four MTC samples had the expected proof layouts, including one without a CA cosignature. The parser flagged the duplicate and out-of-order cases and left the ordinary ECDSA leaf unmarked. With a simulated CDP certificate response in Chrome 159, both popup languages displayed the reference MTC separately from the actual ML-DSA handshake. The experimental encoding and fingerprint-only key recovery used synthetic inputs.

### Reproduction and limitations

For a browser comparison, reload an ordinary HTTPS page after monitoring starts. Compare the key exchange, signature, and cipher with Chrome's observations for the same response. A hostname alone cannot identify the connection.

The serious-error icon, debugger conflicts, and cancellation handling have simulated coverage. Remaining live checks include Chrome 144, SLH-DSA, MTCs under default trust settings, a response-bound verified path in the extension, a confirmed green overall verdict, full certificate viewer comparison, pinned toolbar appearance, banner wording and cancellation, and conflicts with a separate debugger extension. Extension reload, worker failure, permission removal, session resumption, long-running memory use, and every localized error have yet to be exercised. The history test did not establish whether Chrome used its back-forward cache.

[Installation](installation.md) · [Usage](usage.md) · [Frequently asked questions](faq.md)
