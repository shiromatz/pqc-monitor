# Frequently asked questions

[pqc monitor](../../README.md) · **English** · [日本語](../ja/faq.md)

## Why are all four cells yellow?

The monitor might have attached after the main response, especially in a new tab. Confirm that monitoring is on, wait for the page to load, and reload it once. A cached response, a `304` response, or a service worker can also leave all four cells yellow. The extension leaves the browser cache enabled.

If the popup reports a debugger conflict, close DevTools or the other debugger for that tab, then stop and resume monitoring. The extension does not take over another debugging session.

## Why does the certificate cell stay yellow on a trusted site?

Chrome can accept a certificate while the extension lacks enough information to identify the verified path. More than one connection to the same origin can use different chains, even with the same server certificate. Two matching observations support an estimate. The toolbar requires a verified path tied to the response for a green certificate cell.

If no certificates appear, check the extension's site access in `chrome://extensions/`. Some Chrome builds restrict the response-specific certificate API even with permission. The [Chrome observations](architecture.md#chrome-observations) describe what was available in the tested build.

## Can all four cells turn green?

The current Chrome adapters cannot confirm the entire trust path for a response, so a live connection cannot currently earn four green cells. A green handshake cell is possible. We observed one with ML-DSA-44 in a private test environment. Green server authentication also requires a published TLS specification for the signature scheme.

## Why is key exchange green while authentication is red?

A server can use a hybrid key exchange and still sign the handshake with ECDSA or RSA. The two operations serve different purposes. The popup can also show a different algorithm for a certificate signature because the issuer signs the certificate and the server signs the handshake.

Chrome may omit the signature on a resumed session. A reused connection may carry information from an earlier handshake. The extension leaves missing values unconfirmed.

## What does a gray icon mean?

Monitoring is stopped or the tab is outside its scope. The extension excludes Incognito windows, internal Chrome pages, the Chrome Web Store, and non-HTTP(S) URLs. Discarded tabs are detached. Open a regular HTTPS page and select **Resume monitoring** if needed.

## Why is there a debugging banner?

The extension uses Chrome's debugger API to observe TLS details. Chrome controls the warning and the extension leaves it visible. **Stop monitoring** disconnects all tabs. If you dismiss the banner, check the monitoring state in the popup.

## Does the result cover the entire website?

The icon covers the final main document on the browser's connection to its endpoint. A content delivery network can terminate that connection. The extension cannot see the next connection to the origin server. **Other observed traffic** may omit out-of-process frames, shared workers, service workers, WebSockets, and WebTransport.

Client authentication, delegated credentials, the origin of pre-shared keys, and early data are outside the assessment. The extension does not block traffic.

## Does pqc monitor recognize Merkle Tree Certificates?

There is no dedicated MTC assessment yet. Recognizing the certificate format alone would not establish which cosignatures Chrome accepted or how the server signed the handshake. See the [MTC research notes](architecture.md#merkle-tree-certificates).

[Installation](installation.md) · [Usage](usage.md) · [Architecture and verification](architecture.md)
