# Architecture

[PQC monitor](../../README.md) · **English** · [日本語](../ja/architecture.md)

## Consent and startup

Before reading any browsing state, the worker validates a local consent version, scope, mode and enabled flag. Missing, invalid, legacy and paused settings leave monitoring off. The initial page asks for status without a tab ID. Only automatic monitoring scans open tabs and debugger targets. Manual checks can restore summaries for inspected tabs without scanning unrelated tabs. Navigation handlers ignore unrelated events. Stopping preserves consent but clears session data and alarms. Withdrawal also removes the choice and optional site grants.

## Optional HTTPS access

The standard build declares `https://*/*` as optional. Users can grant a single HTTPS host or all HTTPS hosts from the popup. The extension checks the grant before certificate reads and the two reload aids. Removing it invalidates pending work. The debugger can still receive TLS events. The experimental `--security-info` build requires HTTPS host access for `webRequest`.

## From navigation to toolbar

1. [The service worker](../../src/monitor.ts) attaches to eligible tabs through [chrome.debugger](https://developer.chrome.com/docs/extensions/reference/api/debugger). [Sessions](../../src/sessions.ts) tracks ownership and monitoring state. The [retry policy](../../src/retry-policy.ts) calculates eligibility and deadlines from the current state and time. Sessions reserves the attempt synchronously, then serializes storage and debugger operations per tab. The worker enables the Chrome DevTools Protocol (CDP) [Network](https://chromedevtools.github.io/devtools-protocol/tot/Network/) and Page domains. Flat sessions provide partial coverage of child targets.
2. [Page](../../src/page.ts) tracks the top frame, loader, navigation generation, and request IDs within each session. It associates the main document response with the committed frame. The current document stays live while one provisional navigation has its own requests, frames and timers. Commit retires the old document. Cancellation discards the provisional state, even if Chrome already reported a download or a 204 or 205 response. A late event for a retired loader cannot replace the new page. [FrameTracker](../../src/frame-tracker.ts) holds early frame events, child session IDs and resource summaries until Page confirms ownership. New child frames and workers follow their parent frame or debugger session. Their requests remain with the displayed document while the next navigation is provisional. Same-origin activity can still affect certificate matching.
3. [Collector](../../src/collector.ts) matches response-specific certificate information when available. [ChainProbe](../../src/chain-probe.ts) independently compares two origin lookups for the main HTTPS document.
4. [Assessment](../../src/assessment.ts) classifies the four fields and combines them into server authentication and overall results. [Presentation](../../src/presentation.ts) selects the icon. [The popup](../../src/popup.ts) groups other observed traffic separately. It skips identical snapshots and preserves open sections, help, focus and scroll position when the same observation changes.

## Assessment rules

The extension uses a bundled table of exact names and numeric codes. The references below reflect the assessment on 2026-12-15. Changes to an external registry do not automatically update the extension.

### Key exchange

The hybrid groups in [RFC 10024](https://www.rfc-editor.org/rfc/rfc10024.html) are `X25519MLKEM768`, `SecP256r1MLKEM768`, and `SecP384r1MLKEM1024`. The [earlier Kyber group](https://developers.cloudflare.com/ssl/post-quantum-cryptography/) `X25519Kyber768Draft00` is provisional. Matching a substring of an unknown group name is insufficient.

When the security protocol is `TLS 1.3` or `QUIC`, the exact [IANA group names](https://www.iana.org/assignments/tls-parameters/tls-parameters.xhtml#tls-parameters-8) `MLKEM512`, `MLKEM768` and `MLKEM1024` indicate standalone ML-KEM. The key exchange cell is green. The [TLS specification](https://datatracker.ietf.org/doc/draft-ietf-tls-mlkem/) is awaiting RFC publication, so these groups cannot produce a green overall verdict. [Chromium](https://github.com/chromium/chromium/blob/main/net/ssl/ssl_cipher_suite_names.cc#L145-L146) reports `QUIC` for HTTP/3. The transport label `h3` alone does not identify a key exchange.

For [TLS 1.2](https://www.rfc-editor.org/rfc/rfc5246.html#section-7.4.3), an empty group and an exact `keyExchange` value of `RSA` identify static RSA. The key exchange cell is red. There is no separate signed ServerKeyExchange message, so the handshake cell stays yellow when no signature is reported. An RSA certificate or an `ECDHE_RSA` label alone never triggers this rule.

### Symmetric encryption

The extension accepts AES-128-GCM and AES-256-GCM and distinguishes their key lengths. See [NIST's post-quantum cryptography FAQ](https://csrc.nist.gov/projects/post-quantum-cryptography/faqs). ChaCha20-Poly1305 is assessed separately as authenticated encryption with a 256-bit key. A TLS version, HTTP/3, or a generic AES label alone cannot establish the result.

AES-128-CBC and AES-256-CBC have a dedicated explanation. The [TLS recommendations](https://www.rfc-editor.org/rfc/rfc9325.html#section-4.2) distinguish CBC with encrypt-then-MAC. Chrome’s reported cipher and MAC do not establish that negotiation, so these cells stay yellow.

### Certificate chain

[The certificate parser](../../src/certificates.ts) evaluates the public key and certificate signature separately. It handles RSA-PSS parameters and the pure [ML-DSA](https://www.rfc-editor.org/rfc/rfc9881.html) and [SLH-DSA](https://www.rfc-editor.org/rfc/rfc9909.html) object identifiers. Unsupported composite schemes remain unknown.

A matched classical server public key turns the certificate cell red. A green certificate cell requires an eligible estimated or verified path, post-quantum public keys through the trust anchor, and matching post-quantum signatures for every certificate below it. The [trust anchor's own signature](https://www.rfc-editor.org/rfc/rfc5280.html#section-6.1) does not affect this check. Merkle Tree Certificates have [separate conditions](#checking-a-post-quantum-mtc). Chrome performs trust validation. Neither current adapter can supply a verified path bound to the main response.

### Handshake signature

The [IANA SignatureScheme registry](https://www.iana.org/assignments/tls-parameters#tls-signaturescheme) identifies the observed TLS signature. The algorithm and the publication status of its use in TLS have separate fields.

| Scheme | Codes | TLS specification on the reference date |
| --- | --- | --- |
| [ML-DSA](https://csrc.nist.gov/pubs/fips/204/final) | `0x0904–0x0906` | [Awaiting RFC publication](https://datatracker.ietf.org/doc/draft-ietf-tls-mldsa/) |
| [SLH-DSA](https://csrc.nist.gov/pubs/fips/205/final) | `0x0911–0x091c` | [Expired individual draft](https://datatracker.ietf.org/doc/draft-reddy-tls-slhdsa/) |

Both families qualify for a green handshake cell. The extension leaves a missing code unknown. A certificate signature cannot supply the missing value.

### Combined results

A cached, service worker, or unobserved response stays unconfirmed. For a network response, a confirmed reason for red takes precedence over missing evidence. For the main heading and each traffic group, Chrome security warnings take priority over plain HTTP, followed by missing or weak symmetric encryption and then classical public-key methods. A certificate estimate alone can turn its cell red without changing the authentication verdict. Server authentication requires a secure connection, a post-quantum handshake with a published TLS specification, and a verified post-quantum path. A green overall result additionally requires qualifying key exchange and symmetric encryption.

The monitor labels a response as prefetched only when Chrome sets [`Network.Response.fromPrefetchCache`](https://chromedevtools.github.io/devtools-protocol/tot/Network/#type-Response). This flag takes precedence over ordinary cache indicators. Service worker handling still takes priority. Earlier TLS details can appear in the disclosure, but the response supplies no current connection ID or certificate estimate. Only the main page gets the inspection prompt.

## Matching certificates to a response

### Response-specific evidence

The standard build uses CDP and omits the `webRequest` permission and listener. Registering the restricted options causes [Chrome 159 to log an error and return](https://github.com/chromium/chromium/blob/159.0.8154.107/extensions/browser/api/web_request/web_request_api.cc#L530-L553) outside JavaScript exception handling. The following response-specific matching applies to the [optional test build](installation.md#load-in-chrome).

The extension prefers DER certificate bytes from [webRequest.SecurityInfo](https://developer.chrome.com/docs/extensions/reference/api/webRequest#type-SecurityInfo). CDP and `webRequest` use distinct request ID spaces. Matching considers the tab, navigation generation, top frame, URL, redirect step, HTTP status, and document ID for resources. Start and response times must each agree within 150 ms.

Only the test build waits 250 ms for a corresponding event. The standard build aggregates other responses immediately and finishes a main certificate comparison as soon as both CDP reads return and the evidence is processed. It skips the match if data is missing or requests are ambiguous. A redirect to the same URL advances the existing request’s step. A distinct request for that URL can still cause an ambiguous match, and competing connections still restrict the estimate. Certificate matching excludes child frames and workers.

If `webRequest` supplies a fingerprint without the leaf DER, two consistent captures can recover the missing public key. The first certificate must match the response attributes and its SHA-256 fingerprint exactly. A confirmed classical key turns the cell red even with a single certificate. A post-quantum key alone leaves the path unconfirmed. A mismatch, timeout, or connection conflict prevents recovery.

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

An overlapping response on a different connection during the two reads or earlier in the same navigation can only restrict the estimate to that key. It must be secure, have a positive connection ID and agree on subject, issuer, validity, SANs and handshake signature scheme. Before the main response, the comparison keeps one set of leaf attributes per origin in memory for up to 16 origins and 128 SANs per set. A mismatch or a missing value blocks the estimate on competing connections. The comparison discards these attributes when capture starts or navigation ends. During the reads, a cached resource may lack a connection ID, but must meet the same attribute checks. Conflicting or missing evidence, service worker responses, and changes between the two DER readings preclude this estimate. These rules never qualify a path for green.

## Data handling

New tabs can attach as soon as the monitoring preferences and session state are available. They take priority over queued startup tabs. The worker sends `Network.enable` first and requests Page events and the frame tree in parallel. A matching active loader ID takes precedence over clock skew.

When `tabs.onCreated` already identifies an eligible URL and the tab has no previous session, pending work or history, automatic monitoring sends `Network.enable` immediately after requesting attachment. Only a successful attachment establishes ownership. If Chrome rejects the early command, the same session retries it once after attaching. Tabs without an initial URL, recovered sessions, explicit checks and reconnects use the regular order. An initial response can still arrive too early.

While waiting for attachment, the worker can hold up to 16 document response, cache and failure events per new tab in memory. It excludes headers and request bodies. Only a successful, still-current attachment can apply those events, in order, after the certificate reader is installed. The frame, loader, URL and certificate checks still apply. Stopping or switching modes cancels the attempt and prevents a late reply from starting another subscription.

Only four debugger attachments can run at once. The worker starts child observation alongside the other commands. It ignores child targets without a known owning document. Setup replies never block the per-tab sequence of attach, ownership writes and detach. A stop during attachment releases the debugger as soon as it attaches. A live protocol setup failure disconnects and reports a conflict. Replies from cancelled sessions cannot update a replacement.

Before the initial frame tree arrives, the monitor holds up to 256 child session IDs and optional frame IDs in memory for 30 seconds. It registers each live session once after confirming that the same top-level document is still active. It checks the attachment, navigation generation, document ID, frame and loader. A pending navigation delays registration. An abort allows another check, while a new document discards the IDs. Nested monitoring starts from registered parents. Missing coverage on the original page sets the existing omission notice. Child requests made before monitoring starts cannot be recovered.

Frames sharing the top-level session need no separate debugger. The initial frame tree supplies their parent, frame and loader IDs. Live changes and removals take precedence, including a new loader on a parent. During discovery, up to 256 frame records and 256 resource records can wait in memory for up to 30 seconds. The latter hold matching keys, origins and response summaries. They contain no headers, body or full request URL. Only a matching frame and loader can contribute to the traffic list. These records cannot supply a main TLS result.

The worker applies the initial top frame immediately when its lookup completes, independently of the child subscription and other setup replies. At startup it checks a stored ownership marker against the tab target ID returned by `Target.getTargetInfo`. The global attached flag alone also includes other clients. Checks on other tabs run independently. Opening the popup reads an existing result or shows a pending check while attachment completes. Resume and manual reconnection do not wait for renderer setup.

If `Network.requestWillBeSent` is missing, a top-level `Document` response can still match the committed page by frame ID, loader ID and URL excluding the fragment. The monitor keeps the matching key in memory for up to 30 seconds. It requires a connection ID and response time for direct network evidence. It never invents a request time for certificate matching. Early reattachment carries the displayed frame and loader IDs and, if known, the pending loader ID. An identified top frame can start certificate capture on the response even if Chrome missed both start events. Only a matching commit and two consistent reads can yield an estimate. Restored pages, cached responses and service worker responses cannot establish a new network result.

If both reads return empty lists, the monitor can make one more comparison within ten seconds of the main response. It waits for a resource the top frame requests on the same origin, loader and reused connection. It checks the connection ID, TLS parameters, certificate attributes and handshake signature. It reads the origin at the resource response and at completion of that same request. Both readings must agree byte for byte and pass the usual checks. A conflicting connection, failed read, permission change or new navigation prevents recovery. This can only yield a classical estimate. It sends no new request and never replaces an existing assessment.

During an external-URL disconnect with a known pending loader, the monitor can carry one ordinary classical estimate into immediate reattachment in the same tab. It keeps the result and its connection and TLS matching fields in memory for at most 30 seconds. This handoff contains no certificate bytes and is never written to session storage. When both new main reads are empty, Chrome must also report connection reuse, and the origin, positive connection ID, certificate attributes and TLS parameters must all match. A match supplies the estimate immediately, without a resource lookup. A recovered result, history entry or estimate from overlapping connections cannot seed another handoff.

Only the inspection button requests a cache-bypassing reload. With **Auto-monitor** on, the selected tab stays attached. Switching on returns after attachment. An explicit inspection waits for setup to complete before reloading. If the user cancels a `beforeunload` prompt, the monitor discards the provisional navigation and restores the original document, detaching for a one-time check. It pauses the five-second start timer while the prompt is open. If no main request starts, it checks that the previous frame and loader are still active and no new URL is pending before restoring the result. The timer ends when the main request starts.

With **Auto-monitor** off, the debugger disconnects after the main response and certificate comparison, on failure or after 15 seconds excluding time in the leave prompt. Accepting resumes the remaining budget. The extension saves a [summary](../../src/summary.ts) of a completed check in [session storage](https://developer.chrome.com/docs/extensions/reference/api/storage#property-session). It includes the tab and document IDs, observation time, protocol and algorithm labels, assessment reasons, estimates and verdicts. URLs, origins, other requests, connection IDs, certificates, fingerprints and NetLog data stay out of the summary.

When the extension worker restarts, it checks the active top frame’s document ID in the same tab before restoring the popup and icon. A new document, a mode change, stopping monitoring or closing the tab clears the previous result. A cancelled navigation, download or no-content response can leave the same document in place. Chrome clears session storage on browser restart and when the extension is disabled, reloaded or updated. A failed one-time recheck, including a debugger conflict or timeout, retains only the earlier summary after checking the active document ID. If the ID is missing or different, the extension discards the summary. The failure message belongs to the current worker session.

**Auto-monitor** keeps up to three recent document summaries per tab in session storage. The history survives a debugger disconnect, a visit to an excluded page and a worker restart. The extension detaches on excluded pages and records no assessment for them. It matches an active top-level commit to the same tab and exact `documentId`. This allows recovery during an attachment gap when CDP misses `BackForwardCacheRestore`. The original timestamp remains visible. A new document at the same URL cannot restore an assessment. The history excludes URLs, origins, certificates, connection IDs and other traffic. Closing the tab, changing modes, stopping monitoring or restarting Chrome clears it.

For an explicit HTTPS check with site access the extension requests [Network.setBypassServiceWorker](https://chromedevtools.github.io/devtools-protocol/tot/Network/#method-setBypassServiceWorker) on that tab. It requests restoration on the main response or commit, cancellation, a change of origin or permissions, failure, or a 15-second timeout. Ordinary reloads leave service worker routing alone. A worker response can carry the script's TLS information even when Chrome reports a network source. The popup explains the source and suppresses those TLS details.

In automatic mode, `target_closed` preserves a completed summary for the same tab and document in session storage. A CDP navigation start for a possible external scheme within the preceding second allows an immediate attempt, even during a pending HTTP(S) navigation. Only the event time is retained. A disconnected tab also tries at the next eligible top-level navigation start. If Chrome refuses early attachment, the new document commit allows one fallback. Success suppresses a second attachment. A download or cancellation leaves the previous assessment intact. Reconnection never reloads the tab. A user cancellation stops monitoring.

The retained summary excludes traffic rows. When the popup shows it for the same document, a notice explains the gap during disconnection or the scope of the new list after reconnection. Only the new rows can trigger the live traffic warning. History and one-time summaries have separate labels.

If automatic reconnection fails, the next distinct active top-level document commit permits one more attempt. The monitor records the new document ID before attaching. A commit during an outstanding retry can trigger recovery if that retry fails. Duplicate notifications, popup reads, aborted navigations and same-document changes do not trigger recovery. A debugger conflict still requires manual action.

Ordinary early attempts share a rolling limit of three per document in 60 seconds. A single [alarm](https://developer.chrome.com/docs/extensions/reference/api/alarms) can resume monitoring when the oldest attempt expires. The worker stores retry times and the document ID in session storage and checks the active document again before attaching. A continuing burst cannot schedule repeated recoveries. A new document or a successful manual retry resets the limit. Popup reads do not start retries.

After the limit, a new eligible top-level navigation can make one extra attempt per source document. The worker records this separately in session storage before attaching. It does not add a fourth timestamp to the rolling window. A rejected attachment keeps the limited state and re-arms the original deadline, even if it has already passed. Cancellation and worker restart preserve the used flag. A new document or a successful manual reconnection clears it. A rejected manual reconnection preserves the used flag and any scheduled retry. If the limit was reached during an existing navigation, the monitor waits for commit. A fast response can still precede attachment.

An error document can replace a page without `webNavigation.onCommitted`. During automatic attachment the monitor records the active document ID when the top frame, navigation generation and URL still match. A body transfer failure on that same document preserves the late-start explanation. When a new error document replaces the old one, the monitor clears any retained result and repaints the action. In one-time mode an error during inspection counts as a failed check. Later navigation errors leave the tab idle.

The extension does not request or log response bodies, cookies, or authorization headers. Matching URLs stay in memory. Pending requests are limited to 256 per API per document. Frames and resources expire after about 30 seconds. One active main request and its optional webRequest match can outlive that limit until a response, failure or replacement navigation. If the document commits first, the pending CDP request has a 30-second window after commit for a delayed response event. Certificate comparisons wait up to 3 seconds. Raw DER is discarded after analysis. Each certificate set is limited to 12 entries, and other traffic to 60 groups. Session summaries may include the recovery source. They exclude the connection identity and TLS matching fields used for the temporary handoff.

For tabs and attached child targets, the monitor sets both [CDP network buffer limits](https://github.com/ChromeDevTools/devtools-protocol/blob/master/pdl/domains/Network.pdl#L994-L1001) to zero (`maxTotalBufferSize` and `maxResourceBufferSize`). The monitor needs TLS metadata and certificates, so it never requests buffered response bodies. It sets `maxPostDataSize` to one byte because [Blink treats zero as unlimited](https://github.com/chromium/chromium/blob/main/third_party/blink/renderer/core/inspector/inspector_network_agent.cc#L1393-L1406). Very short POST bodies can still appear in events. The extension ignores them. These settings apply to the debugger session. They leave the page’s data stream and Chrome’s HTTP cache policies unchanged.

## Merkle Tree Certificates

[Chrome's testing instructions](https://googlechrome.github.io/chromerootprogram/cqrp/testing/) describe a test root store for Chrome Canary 152 and later. Test cosigning keys must use ML-DSA-44. Subscriber keys have no equivalent restriction, so identifying an MTC does not identify the handshake signature.

[The MTC parser](../../src/mtc.ts) recognizes the SHA-256 proof layout in [draft -07](https://datatracker.ietf.org/doc/html/draft-ietf-plants-merkle-tree-certs-07#section-6.2) and [draft -09](https://datatracker.ietf.org/doc/html/draft-ietf-plants-merkle-tree-certs-09#section-6.2) with OID `1.3.6.1.5.5.7.6.67`, and the [draft -05 experimental encoding](https://datatracker.ietf.org/doc/html/draft-ietf-plants-merkle-tree-certs-05#section-6.2) with OID `1.3.6.1.4.1.44363.47.0`. The two signature identifiers must agree with parameters absent. The cosignature list uses a three-byte length in the current layout and two bytes in the experimental one.

The parser checks the issuer ID, serial number, subtree bounds, expected inclusion proof length, ordered extensions and cosigner IDs, and complete consumption of the proof. It retains the format and counts. Duplicate or out-of-order IDs and unsupported encodings get a separate diagnostic. An empty cosignature list can occur with a landmark-relative proof. Counting entries cannot establish which cosigners were trusted.

An MTC may have no conventional issuer chain. We skip the ordinary path estimate. A CA ID can leave the reported issuer name empty. For a classical MTC leaf, two matching captures with matching attributes, a nonempty SAN list and a compatible handshake support an estimated red cell. A directly matched classical key also turns the cell red. A post-quantum leaf alone stays yellow unless it passes the [checks below](#checking-a-post-quantum-mtc). The NetLog report needs both a valid CA signature and an explicit independent mirror decision to show that these requirements were met. This does not establish all signer algorithms.

The reviewed Chrome 159 [Network definition](https://chromium.googlesource.com/chromium/src/+/refs/tags/159.0.8154.107/third_party/blink/public/devtools_protocol/domains/Network.pdl) and [webRequest schema](https://chromium.googlesource.com/chromium/src/+/refs/tags/159.0.8154.107/extensions/common/api/web_request.json) expose no dedicated response-specific MTC verification result or accepted cosignatures. The presence of an MTC alone never produces a post-quantum verdict.

### Checking a post-quantum MTC

[The verifier](../../src/mtc-verify.ts) applies only to the current encoding with a post-quantum server key. The two origin captures and the response must first match as described above, including a compatible handshake signature. The CA must appear in the [bundled signer list](../../src/mtc-signers.json), taken from [Chrome's published root store](https://googlechrome.github.io/chromerootprogram/cqrp/root-store). [Chrome's policy](https://googlechrome.github.io/chromerootprogram/cqrp/policy) limits CA signing keys to ML-DSA-44.

| Certificate | Evidence for an estimated green cell |
| --- | --- |
| **Standalone**, with cosignatures | The extension rebuilds the log entry, evaluates the inclusion proof and verifies two ML-DSA-44 signatures over the subtree ([draft -09 section 7.2](https://datatracker.ietf.org/doc/html/draft-ietf-plants-merkle-tree-certs-09#section-7.2)). One must be from the CA. The other must be from a listed mirror that was usable when the certificate was issued and has no operator in common with the CA. |
| **Landmark-relative**, without signatures | The certificate contains nothing the extension can verify against a key. The estimate relies on Chrome reporting the connection as secure and on the list giving this CA a post-quantum key. This evidence is weaker. |

The cell stays yellow if the CA is not listed, a signature fails, no independent mirror qualifies, or the browser lacks ML-DSA in [Web Crypto](https://wicg.github.io/webcrypto-modern-algos/). Chrome 144 lacks it. A classical server key stays red even when the CA and mirror signatures are valid.

The result remains **Estimated**. It does not show which signatures or landmark Chrome accepted, and it cannot make server authentication or the overall verdict green.

The list ships with the extension and is never downloaded at run time. Maintainers refresh it with `npm run update:signers` and review the difference. Frozen and removed signers are left out. Version 10.0.10, from 2026-12-28, contains only signers for Chrome's test root store. Chrome does not trust them by default, so sites need a publicly trusted CA in an updated list before this check can affect ordinary browsing.

### NetLog

The optional [local report](usage.md#netlog) reads a user-selected NetLog in the extension tab, up to 32 MiB. Only the tab displays the results. Chrome writes the log to disk separately. It can contain other browsing activity. The extension adds no permissions, uploads nothing and does not persist the file or results.

[The importer](../../src/netlog.ts) matches one main-frame response by origin, header time within 150 ms of CDP `responseTime` and a stream job linked to the socket with the observed `connectionId`. It follows that socket’s verifier job to one verification task. The host, successful result, single valid path and leaf bytes must agree across the relevant events. The SHA-256 fingerprint must match the observed MTC. When response-specific DER is unavailable, the CDP leaf can supply the fingerprint for this comparison. The report requires the logged CA signature and additional signer IDs it attributes to the leaf to have matching entries in its proof.

[Chrome 159’s policy implementation](https://chromium.googlesource.com/chromium/src/+/refs/tags/159.0.8154.107/net/cert/internal/trust_store_chrome.cc#807) logs `CERT_MTC_COSIGNER_POLICY_CHECKED`. The extension distinguishes a verified signature from an explicit `satisfies policy` decision. A local trust anchor, disabled enforcement or outdated signer data can yield a positive policy result without a qualifying mirror. Missing links, multiple verification paths or ambiguous events leave the decision unconfirmed. This diagnostic trusts the selected file. It is separate from the signature check above and does not change a verdict.

[Installation](installation.md) · [Usage](usage.md) · [Measurements and test coverage](measurements.md) · [Frequently asked questions](faq.md)
