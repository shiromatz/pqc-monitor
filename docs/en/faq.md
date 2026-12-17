# Frequently asked questions

[PQC monitor](../../README.md) · **English** · [日本語](../ja/faq.md)

## Why are all four cells yellow?

If the observation time is missing, check the message below the status. Monitoring may have started after the page opened, the request may lack a matching response, or Chrome may have restored a page from history without a matching summary. A new tab can load before the debugger attaches. If only the request start was missed, a matching main page response can still supply the TLS details.

If the first response was missed, **Reload and inspect without cache** checks the response on reload. The original response cannot be retrieved this way. Save your work first. If a form submission led to this page, reloading may submit it again. PQC monitor never reloads automatically to fill a missing result.

An observation time with four yellow cells can mean a cached response, a `304`, a service worker, or missing TLS details. Even when Chrome lists the network as the source, a [service worker response can inherit TLS information from its script](https://github.com/chromium/chromium/blob/159.0.8154.107/content/browser/service_worker/service_worker_main_resource_loader.cc#L1313-L1319). The monitor hides those details. Select **Reload and inspect without cache** to request the page directly. With HTTPS site access this temporarily bypasses the service worker. This leaves **Auto-monitor** unchanged. Normal browsing retains its usual cache and service worker behavior.

## Why does the popup mention prefetching on my first visit?

Chrome can fetch a destination before you follow its link. Opening it can reuse that response, even on your first visit. Yellow means the connection for this page load is unconfirmed. Save any edits and choose **Reload and inspect without cache** to ask Chrome for another response. Chrome may reuse a connection.

## Why did monitoring disconnect?

External links or frames from another extension can disconnect the debugger. Chrome’s notification alone does not identify the cause. **Auto-monitor** can try early up to three times per document in 60 seconds. Once that limit is reached, one new page navigation per document can still trigger an early attempt. If Chrome refuses it, the original retry schedule remains in effect. After a burst of external links, one automatic retry is possible when a slot opens. Chrome can delay this retry. Repeated disconnections can require a manual retry or a new page. A frame from another extension can block attachment until the new page opens. A successful manual reconnection resets both the three-attempt limit and the extra navigation attempt. Changing the URL within a document, downloading a file and receiving HTTP 204 do not reset the limit.

After automatic reconnection fails, the monitor tries once when the next eligible page opens. To retry immediately, choose **Reconnect this tab**. Close another debugger only if it is blocking the connection. Reconnecting leaves the page open and can miss its first response. Use the inspection button for a fresh result. With **Auto-monitor** off, start another check manually. Cancelling Chrome’s debugging banner still stops monitoring globally.

## Why does the certificate cell stay yellow on a trusted site?

Read the reason below the four cells. Chrome may trust the site even if certificate capture timed out, the two readings differed or the response could not be matched. Matching names alone cannot turn this cell green.

If the path stops short of the root, the monitor may still identify a classical server key from two matching readings and the handshake. It labels this red result **Estimated** and explains which evidence was available. The same rule can apply to overlapping connections with matching attributes. Conflicting attributes prevent this estimate.

When Chrome returns two empty lists after an early reconnect, a recent estimate on the same connection can fill the gap. The monitor can also use a later resource on that connection if Chrome reports both its response and completion. It does not fetch a resource itself. If neither source qualifies, the cell stays yellow. Use the [inspection button](usage.md) for a fresh observation.

Even a site icon can use a second connection to the same origin. If its response arrives during certificate capture, the popup may report a connection ID conflict. The [inspection button](usage.md) can briefly delay a request for `/favicon.ico` to reduce this risk. Other resources or a slow certificate lookup can still cause conflicts. The other three checks can still use TLS details from the main response. A conflict alone does not mean Chrome rejected the certificate.

Expand **Optional HTTPS checks**, allow the current host or all HTTPS sites, then inspect again. Without a grant, TLS metadata can still be available. The standard build compares certificate readings for an origin. Granting access does not identify the exact path Chrome verified for a response. Only the [test build](installation.md) requests additional response-specific information.

## Can all four cells turn green?

Yes. Chrome for Testing 159 showed four green cells in the [private TLS test](measurements.md#chrome-observations). The certificate cell was marked **Estimated**. The four cells describe algorithms. Confirming server authentication also requires the verified path and a published TLS specification for the signature scheme.

The standard build cannot identify the verified path, so the separate server authentication and overall verdicts cannot turn green.

## Why is key exchange green while authentication is red?

A server can use a hybrid key exchange and still sign the handshake with ECDSA or RSA. The popup then shows **Includes classical methods** for server authentication. This describes the handshake Chrome observed. A separate **Chrome security warning** refers to the security of the connection. The popup can also show a different algorithm for a certificate signature because the issuer signs the certificate and the server signs the handshake.

Chrome may omit the signature on a resumed session. A reused connection may carry information from an earlier handshake. The extension leaves missing values unconfirmed.

## What does a gray icon mean?

With **Auto-monitor** off, the gray icon can mean the tab is waiting for a check. This includes connection errors on pages opened after a check. A failed inspection still shows yellow if no prior result is available. Otherwise monitoring is stopped or the tab is outside its scope. The extension excludes Incognito windows, internal Chrome pages, the Chrome Web Store, and non-HTTP(S) URLs. Discarded tabs are detached. Open a regular HTTPS page and select **Resume monitoring** if needed.

## Why is there a debugging banner?

The extension uses Chrome's debugger API to observe TLS details. Chrome controls the warning and the extension leaves it visible. **Stop monitoring** disconnects all tabs. If you dismiss the banner, check the monitoring state in the popup. Turn off **Auto-monitor** to limit the connection to a single inspection.

## Does the result cover the entire website?

The icon covers the final main document on the browser's connection to its endpoint. A content delivery network can terminate that connection. The extension cannot see the next connection to the origin server. **Other observed traffic** may omit out-of-process frames, shared workers, service workers, WebSockets, and WebTransport.

Client authentication, delegated credentials, the origin of pre-shared keys, and early data are outside the assessment. The extension does not block traffic.

## Does PQC monitor recognize Merkle Tree Certificates?

Yes, when the extension receives a supported proof in the certificate bytes. It reports malformed or unsupported proofs separately. An MTC can contain a classical server key, and the proof alone cannot identify which cosignatures Chrome accepted. See [MTC recognition and limits](architecture.md#merkle-tree-certificates).

For the main page, use the [NetLog report](usage.md#netlog) to identify the mirror Chrome accepted. A valid cosignature can come from the same operator as the CA and fail the independence requirement. The report needs a log of the original verification. Simply reloading an existing connection may reuse a cached result.

## What remains when I stop monitoring?

**Stop monitoring** ends checks, disconnects the debugger and clears session results and retries. Your consent and settings remain. While stopped, the extension ignores URLs in tab events. **Withdraw consent** removes the preferences and optional site grants. Delete any NetLog file yourself. See [storage and deletion](../../PRIVACY.md).

## Where can I ask questions or report bugs?

Search [GitHub Issues](https://github.com/shiromatz/pqc-monitor/issues) or post questions, bugs or feature requests in English or Japanese. Posting requires a GitHub account. We do not provide individual support by email. Issues are public. Omit browsing history, raw network logs, private URLs and credentials.

## Private vulnerability reports

Follow the [security policy](../../SECURITY.md), sign in to GitHub and use the [private report form](https://github.com/shiromatz/pqc-monitor/security/advisories/new). If unavailable, ask only for a private security contact in Issues. Keep details, reproduction steps and screenshots private until you have a secure channel.

[Installation](installation.md) · [Usage](usage.md) · [Architecture](architecture.md) · [Measurements and test coverage](measurements.md)
