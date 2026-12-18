# Usage

[PQC monitor](../../README.md) · **English** · [日本語](../ja/usage.md)

Choose **Agree to one-time checks** to inspect a selected tab only when you request it, or **Agree and start monitoring** to include all eligible regular tabs, including background tabs. **Not now** leaves monitoring off. Reopen the toolbar popup to choose later. See [permissions](installation.md#review-permissions) and the [privacy policy](../../PRIVACY.md).

For certificate estimates, open **Optional HTTPS checks** and choose **Allow this host** or **Allow all HTTPS sites**. Approve Chrome’s prompt and inspect again. **Remove HTTPS access** removes those grants. The debugger can still observe other TLS fields.

**Save edits before using the inspection button.** Chrome requests the page and its resources again. Reloading a page reached through a form submission may resend the form.

## Inspect a page

Open an HTTPS page in a regular window. Hover over the pinned **PQC monitor** icon for a text summary. Click it to see the origin, the time of the main response, and the algorithms Chrome reported. Expand **Assessment details** to see why each cell received its result.

The toolbar and popup show confidentiality in the top row and server authentication in the bottom row. The tooltip and assessment details follow the same order, from left to right across each row. Each cell has three possible states, giving 81 combinations. Select a name marked **?** to read what that check measures and why it matters. The cells show the algorithm name. **Assessment details** adds the TLS code point for a handshake signature. The popup follows the light or dark appearance of your system or Chrome.

| Cell | What it describes | Example that meets the criterion |
| --- | --- | --- |
| Top left | Key exchange for establishing shared keys | `X25519MLKEM768` |
| Top right | Symmetric encryption for application data | `AES_128_GCM` |
| Bottom left | Public keys and certificate signatures on the observed path | A matching, structurally complete path with post-quantum keys and issuer signatures, labeled **Estimated** unless verified |
| Bottom right | Server signature on the TLS handshake | `ML-DSA-44` |

### Interpret the symbols

| Symbol | Meaning |
| --- | --- |
| Green check | The observed method meets the criterion for this cell. |
| Yellow dot | Information is missing, ambiguous, or provisional. |
| Red bar | A public-key method is not post-quantum, or the symmetric cipher does not meet the encryption criteria. |
| Red open padlock | The page arrived over unencrypted HTTP. |
| Red shield with an exclamation mark | Chrome reported a security warning for this connection. |
| Gray logo | Waiting for a check, monitoring stopped, or tab outside the extension's scope. |

**Some methods are not post-quantum** applies to this connection. A red bar alone does not mean the certificate is invalid or someone can decrypt the traffic today. Key exchange affects whether recorded traffic could be decrypted in the future. Server authentication affects resistance to impersonation.

The icon keeps the current page’s result until Chrome commits a new document. A download, a cancelled navigation or an HTTP 204 or 205 response can leave the page in place. With **Auto-monitor** on, the extension continues tracking that page’s requests. Frames and workers created by the current page while it waits for a new one stay in the current page’s traffic list. If a network error replaces the document, the toolbar clears the earlier result and shows four yellow cells.

When Chrome restores the same document with Back or Forward, **Observation before history restore** shows its original results and time. **Auto-monitor** keeps up to three recent document summaries per tab, even across a disconnect or a visit to an internal Chrome page. Select **Reload and inspect without cache** for a fresh observation.

Without a network observation, all four cells are yellow. For a cached response, expand **Details from the earlier response** to read any saved TLS details. For a service worker response, the popup explains how the worker supplied the page when Chrome reports the source. It hides TLS details that may belong to the worker script.

If Chrome fetched the page before you opened it and reports a prefetch hit, the popup identifies the prefetched response. The four cells stay yellow because opening the page supplied no fresh connection evidence. The popup points to **Reload and inspect without cache**. The page stays open until you choose to reload it.

If monitoring misses the request start, the popup can still show a response matched to this page. A note identifies these results. If the entire response was missed or came from cache or a service worker, save any edits and select **Reload and inspect without cache**. The same button works with **Auto-monitor** on or off. Only the current tab reloads. Chrome can reuse an existing connection, and some responses still lack network evidence.

With site access on HTTPS, the button temporarily bypasses the site's service worker to request the page directly. Sites that rely on the worker for offline content may load differently. The extension also briefly pauses a request for `/favicon.ico` on the same origin while it reads certificates. The 200 ms timer starts when the request is paused. Regular browsing and Chrome's reload button trigger neither change.

## Read an example

In a private test setup, Chrome negotiated `X25519MLKEM768`, `ML-DSA-44`, and `AES_256_GCM`. The table shows those results in the current layout.

| | Left | Right |
| --- | --- | --- |
| Top | Green · Hybrid | Green · Strong |
| Bottom | Green · Post-quantum · Estimated | Green · Post-quantum |

The popup showed **All four meet criteria · Estimated path**. The two chain captures matched the response attributes. This identifies the algorithms without proving which path Chrome verified. The bottom right cell shows the handshake signature algorithm, with the publication status of its TLS specification underneath.

**Server authentication** combines the handshake and verified certificate path. Green also requires a published TLS specification. For example, a hybrid key exchange with an ECDSA handshake shows **Includes classical methods** for server authentication. That signature alone establishes the use of a classical method, even when the certificate path is unknown.

A standalone ML-KEM group reported for TLS 1.3 or QUIC appears as **Post-quantum** with a note about pending RFC publication. This applies to the key exchange cell only.

## Compare certificate evidence

The standard build uses certificate readings for the origin and labels qualifying paths **Estimated**. The **Matched certificates** and fingerprint-based **High-confidence path estimate** cases below require response-specific data available only in a supported [test build](installation.md).

- **Matched certificates** come from a matching HTTPS response. If Chrome supplies only the SHA-256 fingerprint, the extension can recover the server key from a matching certificate. A confirmed classical server key turns the certificate cell red.
- **Path estimate from matching attributes** means two snapshots agreed in order, adjacent issuer and subject names matched, and the leaf attributes agreed with the response.
- **High-confidence path estimate** additionally requires a matching SHA-256 fingerprint from the response. The fingerprint identifies the leaf only.
- **Estimated server key** means two captures agree with the page's certificate attributes and handshake. A classical key can turn the cell red even if the root is missing or a matching resource overlaps the capture. The rest of the path stays unconfirmed. This check can never turn the cell green.
- After a missed request start, a note below the cells identifies a certificate estimate recovered from **a later resource on the same connection** or **the same connection before disconnection**. Both can flag a classical key or path in red. Neither confirms the path Chrome used.
- **Reference certificates** may belong to another connection. Expand the section to see why the comparison was inconclusive.

An eligible estimate can turn the certificate cell green or red. Hover over the toolbar icon or expand the certificate section to see the evidence. A certificate estimate alone cannot determine the PQC status of server authentication. See the [path checks](architecture.md#origin-based-estimate).

### Read an MTC proof

The popup distinguishes a Merkle Tree Certificate (MTC) in a matched response from one in reference data. It shows the proof format, inclusion proof node count, and cosignature entry count. Zero entries are possible when the browser already has trusted subtree information. Even several entries cannot tell the extension which signatures Chrome accepted. The server key and handshake signature retain their own assessments. A classical server key can make the certificate cell red. An MTC with a post-quantum server key stays yellow if the trusted cosigners’ algorithms are unknown. A matching report shows whether Chrome recorded a valid CA signature and a qualifying independent mirror.

### NetLog

On a secure main page with a recognized MTC leaf, a connection ID and a fingerprint, you can inspect the decision Chrome recorded. For experimental MTC sites use a dedicated test profile and follow [Chrome’s testing instructions](https://googlechrome.github.io/chromerootprogram/cqrp/testing/). The test root store changes which issuers Chrome trusts. Keep it separate from everyday browsing.

1. Before connecting, open `chrome://net-export/` in another tab. Leave the [capture mode](https://www.chromium.org/for-testers/providing-network-details/) at its default and select **Start Logging to Disk**. Leave that tab open.
2. Visit the site with monitoring enabled. If the first response was missed, reload while logging. Stop logging and leave the site open.
3. From the site’s popup, select **Check MTC cosignatures with NetLog**. Confirm the origin and observation time, then select the JSON file (up to 32 MiB).

The report separates the CA result, valid additional signatures and the independent mirror Chrome selected. A policy exemption is shown separately. An earlier verification, a resumed session or a missing connection link can leave the result unknown. Try capturing a fresh connection in a new test profile.

**Keep the file private.** A NetLog can include traffic from other tabs. Use only a log you recorded yourself. The extension reads it locally without uploading or storing it. Chrome’s file remains on disk. The report cannot authenticate that file and does not change the icon or verdict.

## Inspect other responses

After monitoring resumes, existing workers and frames, including nested frames that share the page’s debugger session, can appear here as they send new requests. The monitor first checks that the same page is still open. Traffic from before the child session was monitored is unavailable.

If monitoring disconnects while the main assessment is still available, the popup explains that the previous list and its results were cleared. After reconnection only new observations appear. An empty list does not tell you whether earlier traffic passed the checks.

Expand **Other observed traffic** for redirects, frames, and resources. Responses are grouped by origin, role, algorithms, and assessment. The count measures responses. Several responses can share one TLS connection. A note appears only if at least one group has a red overall result. Each group has its own assessment. Groups with incomplete evidence remain available here. These groups do not change the main icon. During loading, updates to the same observation preserve open details, help text, keyboard focus and scroll position. Reopen the popup to refresh the snapshot after loading ends.

## Control monitoring and language

Press **Space** or **Enter** on the **Auto-monitor** switch to change modes. Keyboard focus stays on the switch. If you prefer reduced motion, the switch changes position without animating.

**Auto-monitor** watches eligible tabs and stays connected after a check. Once a result is available, the popup shows it first and moves **Reload and inspect without cache** below the four cells. If Chrome asks whether to leave the page and you cancel, the previous result stays visible. You can inspect again without navigating away.

Turn **Auto-monitor** off to disconnect the debuggers. You can still check the current tab on demand. Until the first check, the four cells appear in gray as **Not checked yet**. The debugger disconnects after the main check, on failure or after 15 seconds of active time. The leave prompt pauses the timer. Cancelling disconnects the debugger and restores the previous result or the idle state. Reopen the popup if it closed during navigation. If a recheck fails while the same document remains open, the popup shows the error alongside the previous assessment and its original time. A later navigation clears that result. If you navigate to an error page after the check, the tab returns to **Ready to inspect**. A connection error during inspection still shows a failure.

If Chrome stops the extension worker, reopening the popup restores a [session summary](architecture.md#data-handling) for the same document. It includes the four checks and observation time. Inspect again for certificate details, other traffic or NetLog matching. A new document, even at the same URL, clears the summary. So do changing the switch, stopping monitoring, closing the tab and restarting Chrome.

With **Auto-monitor** on, the monitor can wait longer than 30 seconds for the main page to respond. The 15-second limit still applies when the switch is off.

If monitoring disconnects, the same document keeps its previous assessment and time. **Auto-monitor** tries to reconnect after external links, even while a page is loading. It can retry when a navigation starts and fall back to the new document commit. Reconnection leaves the page open. If the first response was missed, select **Reload and inspect without cache**. When **Reconnect this tab** succeeds, the monitor can retry three times in 60 seconds and once more on navigation. [See possible causes and limits](faq.md).

**Stop monitoring**, at the bottom of the popup next to the consent controls, detaches the extension from all tabs. If Chrome sends `canceled_by_user` when the debugging banner is dismissed, monitoring also stops. Select **Resume monitoring** in the popup and reload the page to capture a new response. Automatic monitoring does not reload tabs. **Review consent** lets you revisit the disclosure. **Withdraw consent** clears your choices and optional HTTPS grants. Turning on automatic monitoring after a manual-only choice requires agreement to the broader scope.

The interface follows [Chrome's UI language](https://developer.chrome.com/docs/extensions/reference/api/i18n). Japanese locales use Japanese. Other locales use English. Restart Chrome if prompted after a language change.

[Installation](installation.md) · [Architecture](architecture.md) · [Measurements and test coverage](measurements.md) · [Frequently asked questions](faq.md)
