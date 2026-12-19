# Frequently asked questions

[PQC monitor](../../README.md) · **English** · [日本語](../ja/faq.md)

## Why are all four cells yellow?

**The extension could not confirm the network connection for this page load.** It does not mean the site lacks post-quantum support. Save your work, then select **Reload and inspect without cache**. If a form submission led to this page, reloading may submit it again.

Check the observation time and the message below the status to find the cause.

- **No observation time.** Monitoring may have started after the page opened, the request may lack a matching response, or Chrome may have restored a page from history without a matching summary. A new tab can load before the debugger attaches.
- **An observation time is shown.** The response may have come from a cache or a service worker, been a `304`, or lacked TLS details.

The inspection button checks the response on reload. It cannot retrieve the original response. PQC monitor never reloads automatically to fill a missing result. If only the request start was missed, a matching main page response can still supply the TLS details.

Even when Chrome lists the network as the source, a [service worker response can inherit TLS information from its script](https://github.com/chromium/chromium/blob/159.0.8154.107/content/browser/service_worker/service_worker_main_resource_loader.cc#L1313-L1319). The monitor hides those details. With HTTPS site access, the inspection button temporarily bypasses the service worker. This leaves **Auto-monitor** unchanged. Normal browsing retains its usual cache and service worker behavior.

## Why does the popup mention prefetching on my first visit?

**Chrome can fetch a destination before you follow its link.** Opening the link can reuse that response, even on your first visit. Yellow means the connection for this page load is unconfirmed.

Save any edits and choose **Reload and inspect without cache** to ask Chrome for another response. Chrome may reuse a connection.

## Why did monitoring disconnect?

**External links or frames from another extension can disconnect the debugger.** Chrome’s notification alone does not identify the cause.

- **To retry now,** choose **Reconnect this tab**. If DevTools or another debugger is blocking the connection, close it first.
- **To get a fresh result,** use the inspection button. Reconnecting leaves the page open and can miss its first response.
- **With Auto-monitor off,** start another check manually.

Cancelling Chrome’s debugging banner stops monitoring in all tabs.

**Auto-monitor** also retries by itself within these limits.

| When | Automatic attempts |
| --- | --- |
| Early attempts after a disconnect | Up to three per document in 60 seconds |
| A new page navigation after that limit | One extra early attempt per document |
| After a burst of external links | One retry when a slot opens. Chrome can delay it. |
| After automatic reconnection fails | One attempt when the next eligible page opens |

If Chrome refuses the extra attempt, the original retry schedule remains in effect. Repeated disconnections can require a manual retry or a new page. A frame from another extension can block attachment until the new page opens.

A new page or a successful manual reconnection resets both the three-attempt limit and the extra navigation attempt. Changing the URL within a document, downloading a file and receiving HTTP 204 do not reset the limit.

## Why does the certificate cell stay yellow on a trusted site?

**Chrome can trust a site even when the extension cannot match its certificates to this response.** Read the reason below the four cells.

First check **Optional HTTPS checks**. Certificate estimates need access to the current host or all HTTPS sites. Allow access and inspect again. Without a grant, the other TLS details can still be available.

With access granted, common causes are the following.

- **Certificate capture timed out or the two readings differed.** Use the [inspection button](usage.md) for a fresh observation.
- **Another connection to the same origin overlapped.** Even a site icon can use a second connection, and the popup may report a connection ID conflict. The inspection button can briefly delay `/favicon.ico` to reduce this risk. Other resources or a slow lookup can still cause conflicts.
- **The response could not be matched.** Matching names alone cannot turn this cell green.

The other three checks can still use TLS details from the main response. A conflict alone does not mean Chrome rejected the certificate.

**The cell can turn red without a complete path.** If the path stops short of the root, two matching readings and the handshake may still identify a classical server key. The same rule can apply to overlapping connections with matching attributes. Conflicting attributes prevent it. The popup labels this result **Estimated** and explains the evidence.

**After an early reconnect,** Chrome can return two empty lists. A recent estimate on the same connection can fill the gap. So can a later resource on that connection, if Chrome reports both its response and completion. The monitor does not fetch a resource itself.

The standard build compares certificate readings for an origin. Granting access does not identify the exact path Chrome verified for a response. Only the [test build](installation.md) requests additional response-specific information.

## Can all four cells turn green?

**Yes, with the certificate cell marked Estimated.** Chrome for Testing 159 showed four green cells in the [private TLS test](measurements.md#chrome-observations).

The four cells describe algorithms. Confirming server authentication also requires the verified path and a published TLS specification for the signature scheme. The standard build cannot identify the verified path, so the separate server authentication and overall verdicts cannot turn green.

## Why is key exchange green while authentication is red?

**They use different algorithms.** A server can use a hybrid key exchange and still sign the handshake with ECDSA or RSA. The popup then shows **Includes classical methods** for server authentication. This describes the handshake Chrome observed. A separate **Chrome security warning** refers to the security of the connection.

The certificate signature can use another algorithm again, because the issuer signs the certificate and the server signs the handshake.

Chrome may omit the signature on a resumed session. A reused connection may carry information from an earlier handshake. The extension leaves missing values unconfirmed.

## What does a gray icon mean?

**The extension is not checking this tab right now.** Open a regular HTTPS page and select **Resume monitoring** if needed.

- **Auto-monitor is off** and the tab is waiting for a check. This includes connection errors on pages opened after a check. A failed inspection still shows yellow if no prior result is available.
- **Monitoring is stopped.**
- **The tab is outside its scope.** The extension excludes Incognito windows, internal Chrome pages, the Chrome Web Store, and non-HTTP(S) URLs. It also detaches from tabs Chrome discarded to save memory.

## Why is there a debugging banner?

**The extension uses Chrome's debugger API to observe TLS details.** Chrome controls the warning and the extension leaves it visible.

Turn off **Auto-monitor** to limit the connection to a single inspection. **Stop monitoring** disconnects all tabs. If you dismiss the banner, check the monitoring state in the popup.

## Does the result cover the entire website?

**No. The icon covers the final main document on the browser's connection to its endpoint.** A content delivery network can terminate that connection. The extension cannot see the next connection to the origin server.

**Other observed traffic** lists other responses separately. It may omit out-of-process frames, shared workers, service workers, WebSockets, and WebTransport.

Client authentication, delegated credentials, the origin of pre-shared keys, and early data are outside the assessment. The extension does not block traffic.

## Does PQC monitor recognize Merkle Tree Certificates?

**Yes, when the extension receives a supported proof in the certificate bytes.** It reports malformed or unsupported proofs separately. An MTC with a classical server key is red. With a post-quantum key, it can be an estimated green if its CA is in the bundled list and the [required checks](architecture.md#checking-a-post-quantum-mtc) pass. That list currently contains only test CAs. The proof alone cannot identify which cosignatures Chrome accepted. See [MTC recognition and limits](architecture.md#merkle-tree-certificates).

For the main page, use the [NetLog report](usage.md#netlog) to identify the mirror Chrome accepted. A valid cosignature can come from the same operator as the CA and fail the independence requirement. The report needs a log of the original verification. Simply reloading an existing connection may reuse a cached result.

## What remains when I stop monitoring?

**Your consent and settings remain.** **Stop monitoring** ends checks, disconnects the debugger and clears session results and retries. While stopped, the extension ignores URLs in tab events.

**Withdraw consent** also removes the preferences and optional site grants. Delete any NetLog file yourself. See [storage and deletion](../../PRIVACY.md).

## Where can I ask questions or report bugs?

Search [GitHub Issues](https://github.com/shiromatz/pqc-monitor/issues) or post questions, bugs or feature requests in English or Japanese. Posting requires a GitHub account. We do not provide individual support by email.

Issues are public. Omit browsing history, raw network logs, private URLs and credentials.

## Private vulnerability reports

Follow the [security policy](../../SECURITY.md), sign in to GitHub and use the [private report form](https://github.com/shiromatz/pqc-monitor/security/advisories/new). If unavailable, ask only for a private security contact in Issues. Keep details, reproduction steps and screenshots private until you have a secure channel.

[Installation](installation.md) · [Usage](usage.md) · [Architecture](architecture.md) · [Measurements and test coverage](measurements.md)
