# Usage

[PQC monitor](../../README.md) · **English** · [日本語](../ja/usage.md)

Choose how to check connections on the first screen, or later from the toolbar popup.

| Choice | What happens |
| --- | --- |
| **Agree to one-time checks** | Inspects a selected tab only when you request it. |
| **Agree and start monitoring** | Checks all eligible tabs in regular windows automatically, including background tabs. |
| **Not now** | Leaves monitoring off. |

See [permissions](installation.md#review-permissions) and the [privacy policy](../../PRIVACY.md).

**Save edits before using the inspection button.** Chrome requests the page and its resources again. Reloading a page reached through a form submission may resend the form.

## Inspect a page

1. Open an HTTPS page in a regular window.
2. Hover over the pinned **PQC monitor** icon for a text summary, or click it to open the popup. The popup shows the origin, the time of the main response and the algorithms Chrome reported.
3. If there is no result, or you use one-time checks, select **Reload and inspect without cache**.
4. Select a name marked **?** to read what that check measures. Expand **Assessment details** to see why each cell received its result.

The top row shows confidentiality and the bottom row shows server authentication.

| Cell | What it describes | Example that meets the criterion |
| --- | --- | --- |
| Top left | Key exchange for establishing shared keys | `X25519MLKEM768` |
| Top right | Symmetric encryption for application data | `AES_128_GCM` |
| Bottom left | Public keys and certificate signatures on the observed path | A matching, structurally complete path with post-quantum keys and issuer signatures, labeled **Estimated** unless verified |
| Bottom right | Server signature on the TLS handshake | `ML-DSA-44` |

**Assessment details** also shows the TLS code point for a handshake signature. The popup follows the light or dark appearance of your system or Chrome.

### Interpret the symbols

| Symbol | Meaning |
| --- | --- |
| Green check | The observed method meets the criterion for this cell. |
| Yellow dot | Information is missing, ambiguous, or provisional. |
| Red bar | A public-key method is not post-quantum, or the symmetric cipher does not meet the encryption criteria. |
| Red open padlock | The page arrived over unencrypted HTTP. |
| Red shield with an exclamation mark | Chrome reported a security warning for this connection. |
| Gray logo | Waiting for a check, monitoring stopped, or tab outside the extension's scope. |

In the popup, the four cells can also be gray. **Not checked yet** means no check has run, and **Checking…** means one is in progress.

**Some methods are not post-quantum** applies to this connection. A red bar alone does not mean the certificate is invalid or someone can decrypt the traffic today. Key exchange affects whether recorded traffic could be decrypted in the future. Server authentication affects resistance to impersonation.

### Get a certificate estimate

Open **Optional HTTPS checks** and choose **Allow this host** or **Allow all HTTPS sites**. Approve Chrome’s prompt and inspect again. **Remove HTTPS access** removes those grants. The debugger can still observe other TLS fields.

### When a result is missing or comes from an earlier response

Without a network observation, all four cells are yellow. The popup explains the reason.

| Situation | What the popup shows |
| --- | --- |
| The response came from the cache | Expand **Details from the earlier response** to read any saved TLS details. |
| A service worker supplied the page | How the worker supplied the page, when Chrome reports the source. TLS details that may belong to the worker script are hidden. |
| Chrome prefetched the page | A prefetch notice. Opening the page supplied no fresh connection evidence. |
| Monitoring missed the request start | Results from a response matched to this page, with a note. |
| Monitoring missed the entire response | No result for the original response. |

For a fresh observation, save any edits and select **Reload and inspect without cache**. Some responses still lack network evidence after a reload.

### What the inspection button does

**Reload and inspect without cache** reloads only the current tab. It works with **Auto-monitor** on or off. Chrome can reuse an existing connection.

With site access on HTTPS, the button also does the following. Regular browsing and Chrome's reload button trigger neither change.

- It temporarily bypasses the site's service worker to request the page directly. Sites that rely on the worker for offline content may load differently.
- It briefly pauses a request for `/favicon.ico` on the same origin while it reads certificates. The 200 ms timer starts when the request is paused.

### When the page changes

The icon keeps the current page’s result until Chrome commits a new document.

- **The page stays open.** A download, a cancelled navigation or an HTTP 204 or 205 response can leave the page in place. With **Auto-monitor** on, the extension continues tracking that page’s requests. Frames and workers it creates while waiting for a new page stay in its traffic list.
- **An error replaces the page.** If a network error replaces the document, the toolbar clears the earlier result. With **Auto-monitor** on, it shows four yellow cells.
- **You go Back or Forward.** When Chrome restores the same document, **Observation before history restore** shows its original results and time. **Auto-monitor** keeps up to three recent document summaries per tab, even across a disconnect or a visit to an internal Chrome page.

## Read an example

In a private test setup, Chrome negotiated `X25519MLKEM768`, `ML-DSA-44`, and `AES_256_GCM`. The table shows those results in the current layout.

| | Left | Right |
| --- | --- | --- |
| Top | Green · Hybrid | Green · Strong |
| Bottom | Green · Post-quantum · Estimated | Green · Post-quantum |

The popup showed **All four meet criteria · Estimated path**. The two chain captures matched the response attributes. This identifies the algorithms without proving which path Chrome verified. The publication status of the TLS specification appears under the handshake signature.

**Server authentication is a separate result.** It combines the handshake and the verified certificate path, and green also requires a published TLS specification. The standard build cannot confirm the verified path, so this result and the overall verdict never turn green.

It can still turn red. For example, a hybrid key exchange with an ECDSA handshake shows **Includes classical methods** for server authentication. That signature alone establishes the use of a classical method, even when the certificate path is unknown.

A standalone ML-KEM group reported for TLS 1.3 or QUIC appears as **Post-quantum** with a note about pending RFC publication. This applies to the key exchange cell only and cannot produce a green overall verdict.

## Compare certificate evidence

The standard build uses certificate readings for the origin and labels qualifying paths **Estimated**. An eligible estimate can turn the certificate cell green or red. It cannot determine the PQC status of server authentication on its own. Hover over the toolbar icon or expand the certificate section to see the evidence.

| Label in the popup | What it means | Effect on the certificate cell |
| --- | --- | --- |
| **Path estimate from matching attributes** | Two snapshots agreed in order, adjacent issuer and subject names matched, and the leaf attributes agreed with the response. | Green or red if eligible |
| **Estimated server key** | Two captures agree with the page's certificate attributes and handshake. The root may be missing, or a matching resource may overlap the capture. The rest of the path stays unconfirmed. | Red for a classical key, never green |
| **Reference certificates** | They may belong to another connection. Expand the section to see why the comparison was inconclusive. | None |

After a missed request start, a note below the cells identifies a certificate estimate recovered from **a later resource on the same connection** or **the same connection before disconnection**. Both can flag a classical key or path in red. Neither confirms the path Chrome used.

Two more labels require response-specific data available only in a supported [test build](installation.md).

- **Matched certificates** come from a matching HTTPS response. If Chrome supplies only the SHA-256 fingerprint, the extension can recover the server key from a matching certificate. A confirmed classical server key turns the certificate cell red.
- **High-confidence path estimate** additionally requires a matching SHA-256 fingerprint from the response. The fingerprint identifies the server certificate only.

See the [path checks](architecture.md#origin-based-estimate) for the full conditions.

### Read an MTC proof

A Merkle Tree Certificate (MTC) carries a proof that the certificate is included in a signed tree. The popup distinguishes an MTC in a matched response from one in reference data. It shows the proof format, inclusion proof node count, and cosignature entry count.

- **The counts do not show which signatures Chrome accepted.** Zero entries are possible when the browser already has trusted subtree information.
- **The server key and handshake signature retain their own assessments.** A classical server key can make the certificate cell red.
- **A post-quantum server key can make the cell green, marked Estimated,** if the CA is in the bundled list. With signatures present, the extension must also verify those of the CA and an independent mirror. Otherwise the cell stays yellow. See [how this is checked](architecture.md#checking-a-post-quantum-mtc).

A matching NetLog report shows whether Chrome recorded a valid CA signature and a qualifying independent mirror.

### NetLog

On a secure main page with a recognized MTC leaf, a connection ID and a fingerprint, you can inspect the decision Chrome recorded. For experimental MTC sites use a dedicated test profile and follow [Chrome’s testing instructions](https://googlechrome.github.io/chromerootprogram/cqrp/testing/). The test root store changes which issuers Chrome trusts. Keep it separate from everyday browsing.

1. Before connecting, open `chrome://net-export/` in another tab. Leave the [capture mode](https://www.chromium.org/for-testers/providing-network-details/) at its default and select **Start Logging to Disk**. Leave that tab open.
2. Visit the site with monitoring enabled. If the first response was missed, reload while logging. Stop logging and leave the site open.
3. From the site’s popup, select **Check MTC cosignatures with NetLog**. Confirm the origin and observation time, then select the JSON file (up to 32 MiB).

The report separates the CA result, valid additional signatures and the independent mirror Chrome selected. A policy exemption is shown separately. An earlier verification, a resumed session or a missing connection link can leave the result unknown. Try capturing a fresh connection in a new test profile.

**Keep the file private.** A NetLog can include traffic from other tabs. Use only a log you recorded yourself. The extension reads it locally without uploading or storing it. Chrome’s file remains on disk. The report cannot authenticate that file and does not change the icon or verdict.

## Inspect other responses

Expand **Other observed traffic** for redirects, frames, and resources. These groups do not change the main icon.

- Responses are grouped by origin, role, algorithms, and assessment. Each group has its own result, including groups with incomplete evidence.
- The count measures responses. Several responses can share one TLS connection.
- A note appears only if at least one group has a red overall result.
- During loading, updates to the same observation preserve open details, help text, keyboard focus and scroll position. Reopen the popup to refresh the snapshot after loading ends.

**The list can be incomplete.** After monitoring resumes, existing workers and frames can appear as they send new requests, once the monitor confirms that the same page is still open. Traffic from before a worker or frame was monitored is unavailable. If monitoring disconnects, the popup explains that the previous list was cleared. An empty list does not tell you whether earlier traffic passed the checks.

## Control monitoring and language

| Control | Monitoring | Saved results | Consent and settings | Optional HTTPS access |
| --- | --- | --- | --- | --- |
| Turn **Auto-monitor** off | Switches to one-time checks and disconnects the debuggers | Cleared | Consent kept | Kept |
| **Stop monitoring** | Stops in all tabs | Cleared | Kept | Kept |
| **Withdraw consent** | Stops in all tabs | Cleared | Cleared | Removed |

**Review consent** lets you revisit the disclosure. If you agreed only to one-time checks, turning on automatic monitoring requires agreement to the broader scope. Select **Resume monitoring** after a stop, then reload the page to capture a new response. Cancelling Chrome's debugging banner can also stop monitoring in all tabs.

### Auto-monitor on

- The extension watches eligible tabs, stays connected after a check and never reloads tabs by itself.
- Once a result is available, the popup shows it first. The inspection button moves below the four cells.
- The monitor can wait longer than 30 seconds for the main page to respond.
- If Chrome asks whether to leave the page and you cancel, the previous result stays visible.

### Auto-monitor off

- The debugger connects only for the check you request. It disconnects after the main check, on failure or after 15 seconds of active time. The leave prompt pauses the timer.
- Cancelling the leave prompt restores the previous result or the idle state. Reopen the popup if it closed during navigation.
- If a recheck fails while the same document remains open, the popup shows the error alongside the previous assessment and its original time. A later navigation clears that result.
- If you navigate to an error page after the check, the tab returns to **Ready to inspect**. A connection error during inspection still shows a failure.

If Chrome stops the extension worker, reopening the popup restores a [session summary](architecture.md#data-handling) for the same document. It includes the four checks and observation time. Inspect again for certificate details, other traffic or NetLog matching. A new document, even at the same URL, clears the summary. So do changing the switch, stopping monitoring, closing the tab and restarting Chrome.

### If monitoring disconnects

The same document keeps its previous assessment and time. **Auto-monitor** tries to reconnect automatically after external links and on later page loads, within a limit. To retry at once, select **Reconnect this tab**.

Reconnection leaves the page open. If the first response was missed, select **Reload and inspect without cache**. See [possible causes and limits](faq.md#why-did-monitoring-disconnect).

### Keyboard and language

Press **Space** or **Enter** on the **Auto-monitor** switch to change modes. Keyboard focus stays on the switch. If you prefer reduced motion, the switch changes position without animating.

The interface follows [Chrome's UI language](https://developer.chrome.com/docs/extensions/reference/api/i18n). Japanese locales use Japanese. Other locales use English. Restart Chrome if prompted after a language change.

[Installation](installation.md) · [Architecture](architecture.md) · [Measurements and test coverage](measurements.md) · [Frequently asked questions](faq.md)
