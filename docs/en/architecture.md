# Architecture and verification

[pqc monitor](../../README.md) · **English** · [日本語](../ja/architecture.md)

## From navigation to toolbar

1. [The service worker](../../src/monitor.ts) attaches to eligible tabs through [chrome.debugger](https://developer.chrome.com/docs/extensions/reference/api/debugger). [Sessions](../../src/sessions.ts) tracks ownership and monitoring state. The worker enables the Chrome DevTools Protocol (CDP) [Network](https://chromedevtools.github.io/devtools-protocol/tot/Network/) and Page domains. Flat sessions provide partial coverage of child targets.
2. [Page](../../src/page.ts) tracks the top frame, loader, navigation generation, and request IDs within each session. It associates the main document response with the committed frame. A navigation clears the previous observations. A late event for a retired loader cannot replace the new page.
3. [Collector](../../src/collector.ts) matches response-specific certificate information when available. [ChainProbe](../../src/chain-probe.ts) independently compares two origin lookups for the main HTTPS document.
4. [Assessment](../../src/assessment.ts) classifies the four fields and combines them into server authentication and overall results. [Presentation](../../src/presentation.ts) selects the icon. [The popup](../../src/popup.ts) displays a snapshot and groups other observed traffic separately.

## Assessment rules

The extension uses a bundled table of exact names and numeric codes. The references below reflect the assessment on 2026-12-15. Changes to an external registry do not automatically update the extension.

### Key exchange

The hybrid groups in [RFC 10024](https://www.rfc-editor.org/rfc/rfc10024.html) are `X25519MLKEM768`, `SecP256r1MLKEM768`, and `SecP384r1MLKEM1024`. The [earlier Kyber group](https://developers.cloudflare.com/ssl/post-quantum-cryptography/) `X25519Kyber768Draft00` is provisional. Matching a substring of an unknown group name is insufficient.

### Handshake signature

The [IANA SignatureScheme registry](https://www.iana.org/assignments/tls-parameters#tls-signaturescheme) identifies the observed TLS signature. The algorithm and the publication status of its use in TLS have separate fields.

| Scheme | Codes | TLS specification on the reference date |
| --- | --- | --- |
| [ML-DSA](https://csrc.nist.gov/pubs/fips/204/final) | `0x0904–0x0906` | [Awaiting RFC publication](https://datatracker.ietf.org/doc/draft-ietf-tls-mldsa/) |
| [SLH-DSA](https://csrc.nist.gov/pubs/fips/205/final) | `0x0911–0x091c` | [Expired individual draft](https://datatracker.ietf.org/doc/draft-reddy-tls-slhdsa/) |

Both families qualify for a green handshake cell. The extension leaves a missing code unknown. A certificate signature cannot supply the missing value.

### Certificate chain

[The certificate parser](../../src/certificates.ts) evaluates the public key and certificate signature separately. It handles RSA-PSS parameters and the pure [ML-DSA](https://www.rfc-editor.org/rfc/rfc9881.html) and [SLH-DSA](https://www.rfc-editor.org/rfc/rfc9909.html) object identifiers. Unsupported composite schemes remain unknown.

A matched classical server public key fails the chain criterion. A positive result requires the actual ordered path, post-quantum public keys through the trust anchor, and matching post-quantum signatures for every certificate below it. The [trust anchor's own signature](https://www.rfc-editor.org/rfc/rfc5280.html#section-6.1) does not affect this check. Chrome performs trust validation. Neither current adapter can supply a verified path bound to the main response.

### Symmetric encryption

The extension accepts AES-128-GCM and AES-256-GCM and distinguishes their key lengths. See [NIST's post-quantum cryptography FAQ](https://csrc.nist.gov/projects/post-quantum-cryptography/faqs). ChaCha20-Poly1305 is assessed separately as authenticated encryption with a 256-bit key. A TLS version, HTTP/3, or a generic AES label alone cannot establish the result.

### Combined results

A cached, service worker, or unobserved response stays unconfirmed. On a network response, a known failure takes precedence over missing evidence. Server authentication requires a secure connection, a post-quantum handshake with a published TLS specification, and a verified post-quantum path. A green overall result additionally requires qualifying key exchange and symmetric encryption.

## Matching certificates to a response

### Response-specific evidence

The extension prefers DER certificate bytes from [webRequest.SecurityInfo](https://developer.chrome.com/docs/extensions/reference/api/webRequest#type-SecurityInfo). CDP and `webRequest` use distinct request ID spaces. Matching considers the tab, navigation generation, top frame, URL, redirect step, HTTP status, and document ID for resources. Start and response times must each agree within 150 ms.

The worker waits 250 ms for the corresponding event. It skips the match if data is missing or requests are ambiguous. Certificate matching excludes child frames and workers.

### Origin-based estimate

[Network.getCertificate](https://chromedevtools.github.io/devtools-protocol/tot/Network/#method-getCertificate) takes an origin. It has no request or connection ID parameter. The extension starts one lookup on `Network.responseReceived` and another on `Page.frameNavigated` for the main document.

A high-confidence estimate requires all of the following.

- Chrome reports a secure network response. The monitor observes no conflicting or missing connection ID for the origin during capture.
- Both lookups yield the same 2–12 distinct, parseable certificates in the same order. The comparison covers the entire DER of each certificate.
- The first certificate agrees with the response's subject and issuer names, validity interval, and subject alternative names. If a matched `webRequest` certificate is available, its SHA-256 fingerprint must also agree.

The estimate treats the first certificate as the server certificate and the last as the trust anchor. When a comparison fails, the first available capture can still appear as reference data. The result stays fixed across later subresource requests and popup opens. Unobserved connections and alternate paths for the same leaf remain possible. Origin lookups never determine a cell or a verdict.

## Data handling

The extension does not request or log response bodies, cookies, or authorization headers. URLs used for matching remain in memory until matching or expiry. Pending requests are limited to 256 per API per tab and expire after about 30 seconds. Certificate comparisons wait up to 3 seconds. Raw DER is discarded after analysis. Each certificate set is limited to 12 entries, and other traffic to 60 groups. Navigation, stopping, and tab closure clear the previous observations.

## Merkle Tree Certificates

**Research only.** [Chrome's testing instructions](https://googlechrome.github.io/chromerootprogram/cqrp/testing/) describe a test root store for Chrome Canary 152 and later. Test cosigning keys must use ML-DSA-44. Subscriber keys have no equivalent restriction, so identifying an MTC does not identify the handshake signature.

[Section 6.2 of IETF draft -09](https://datatracker.ietf.org/doc/html/draft-ietf-plants-merkle-tree-certs-09#section-6.2) defines `id-alg-mtcProof` (`1.3.6.1.5.5.7.6.67`, absent parameters) for both signature algorithm identifiers. The `signatureValue` field carries the proof. Recognition would require suitable DER and a check against the draft versions actually used by Chrome.

The reviewed Chrome 159 [Network definition](https://chromium.googlesource.com/chromium/src/+/refs/tags/159.0.8154.107/third_party/blink/public/devtools_protocol/domains/Network.pdl) and [webRequest schema](https://chromium.googlesource.com/chromium/src/+/refs/tags/159.0.8154.107/extensions/common/api/web_request.json) expose no dedicated response-specific MTC verification result or accepted cosignatures. A future implementation could report the format separately until Chrome exposes enough evidence to assess the verified path.

## Chrome observations

On 2026-12-15, the unpacked build ran in dedicated profiles on Windows NT 10.0.26300 with Chrome for Testing 159.0.8154.107 (win64) and Node.js 24.20.0. Observations included debugger events, extension messages, tab titles, and popup output. These are historical samples. Site configurations change and the extension never classifies a connection by hostname.

### Post-quantum authentication and alternate paths

- **Local private PKI.** Both the root and server certificate used ML-DSA-44. The two certificates Chrome showed for the page matched the test DER. With TLS 1.3, `X25519MLKEM768`, `ML-DSA-44` (`0x0904`), and `AES_256_GCM`, the top row was green/green and the bottom row yellow/green. The popup showed a post-quantum path estimate. Authentication and overall results stayed yellow. This test used conventional X.509 certificates in a private environment.
- **Different chains at one origin.** After each main document capture, three resources used another chain. The test switched in both directions between two different leaves and between two paths with the same leaf and different intermediates. In all four cases, both early captures matched the main path reported by `Security.visibleSecurityStateChanged` in a separate test CDP session. A later lookup returned a different path in two cases. The extension retained the original result in all four. This experiment did not measure races during the two captures.
- **Public sites.** With default settings, example.com, www.wikipedia.org, and badssl.com each yielded four certificates and a classical path estimate. All three certificate cells were yellow. In a separate profile with `WebRequestSecurityInfo` enabled, Wikipedia's leaf fingerprint matched and the response-specific EC key turned the certificate cell red.

### Initial TLS and monitoring tests

| Site | Observed algorithms and transport | Overall |
| --- | --- | --- |
| www.wikipedia.org | TLS 1.3, h2, X25519MLKEM768, ECDSA P-256 SHA-256 (`0x0403`), AES_128_GCM | Red |
| www.cloudflare.com and www.iana.org | h3, X25519MLKEM768, `0x0403`, AES_128_GCM | Red |
| developer.chrome.com and csrc.nist.gov | h2, X25519MLKEM768, `0x0403`, AES_128_GCM | Red |
| badssl.com | TLS 1.2, P-256, RSA PKCS#1 SHA-512 (`0x0601`), AES_128_GCM | Red |

Chrome's [diagnostic](https://chromium.googlesource.com/chromium/src/+/25e6f1fd89b7cd0285e6b529ddc356055d711781/extensions/browser/api/web_request/web_request_api_constants.cc) indicated that `securityInfo` was restricted under the default settings. Wikipedia's four CDP certificates showed EC keys and ECDSA SHA-384 signatures. The experimental profile exposed a single 1,635-byte DER leaf via `webRequest`. Its key and signature matched those observations. Neither configuration established the full path through the extension.

- **Icons and languages.** All 324 grid images matched the expected dimensions and colors across 81 combinations at 16, 32, 48, and 128 px. The welcome page, popup, details, and tab titles were exercised in English and Japanese. French Chrome displayed English when stopped. Wikipedia and example.com showed green/red over yellow/green. badssl.com showed red/red over yellow/green.
- **Navigation.** An early test exposed a race where `webNavigation` discarded a pending CDP loader. The fix preserves it and reapplies the icon at commit. Local HTTP changed from yellow on a missed response to the red padlock after reload. Same-document navigation preserved the result. A redirect, final document, and separate frame remained distinct. Cached, unobserved history, and service worker responses stayed yellow.
- **Monitoring.** Eight tabs were attached. Stopping cleared the indicators, and resuming showed yellow pending new evidence. After another stop and browser restart, the extension stayed disabled and did not attach to new tabs.

## Automated tests and remaining gaps

The [project commands](../../CONTRIBUTING.md) passed type checking, 16 Node.js tests, and the build. Tests cover 192 combined assessments, 15 post-quantum TLS signature codes, key and signature parsing, malformed input, synthetic paths, event ordering, connection conflicts, changed intermediates, timeouts, cancellation, localization, and icons. The [fixtures](../../tests/fixtures) are self-signed test certificates generated with OpenSSL 3.6.0. The repository contains no matching private keys.

For a browser comparison, reload an ordinary HTTPS page after monitoring starts. Compare the key exchange, signature, and cipher with Chrome's observations for the same response. A hostname alone cannot identify the connection.

The serious-error icon, debugger conflicts, and cancellation handling have simulated coverage. Remaining live checks include Chrome 144, SLH-DSA, MTCs, a fully verified path, an all-green verdict, full certificate viewer comparison, pinned toolbar appearance, banner wording and cancellation, and debugger conflicts. Extension reload, worker failure, permission removal, session resumption, long-running memory use, and every localized error have yet to be exercised. The history test did not establish whether Chrome used its back-forward cache.

[Installation](installation.md) · [Usage](usage.md) · [Frequently asked questions](faq.md)
