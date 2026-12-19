# PQC monitor privacy policy

**English** · [日本語](PRIVACY.ja.md) · [PQC monitor](README.md)

Updated December 19, 2026 · Standard Chrome extension, version 0.2.0 · Published by shiromatz

**Monitoring starts only after you agree.** Choose one-time checks or automatic monitoring. Closing the first screen or choosing **Not now** leaves monitoring off. PQC monitor processes browsing and connection information in Chrome to explain how the page’s connection is protected. The developer receives no browsing logs or inspection results.

## What the extension reads and why

- **Tabs and navigation.** One-time mode uses the selected tab and tabs with inspection results to keep each result tied to its document. Auto-monitor checks existing and new tabs, including background tabs, in regular windows. It reads current and pending URLs, navigation events, timestamps and tab, frame and document identifiers to find eligible pages, match responses and avoid showing a result for the wrong page. Full URLs can contain private paths or query values. The popup usually shows only the origin (scheme, host and port). Internal Chrome pages, the Chrome Web Store, discarded tabs and Incognito windows are outside monitoring.
- **Connections.** Through Chrome's debugger, the extension receives request and response events, including redirects and some frame, worker and resource traffic. It uses URLs, timing, status, cache and service worker signals, connection identifiers, the presence of a remote address, TLS parameters, security state and certificate information. These support the four checks and the separate traffic list. Certificate data can include domain names, issuers, validity dates, keys, signatures, fingerprints and proof information. For Merkle Tree Certificates, the extension verifies signatures locally with public keys included in the package. It does not contact the signers.
- **Data present in events.** Debugger access is broad. Events may carry headers, cookies or request data. The checks do not extract passwords, cookies, form values or page text. The extension does not request response bodies or execute scripts in pages. It uses the type and outcome of a leave-page prompt to handle cancellation.
- **Optional file.** For an eligible Merkle Tree Certificate (MTC), you can select a Chrome NetLog JSON file up to 32 MiB. The extension parses the file locally and matches events, timestamps, URLs, connection and certificate data to explain Chrome's cosigner decision. The file may contain sensitive activity from other tabs. Use a log you recorded yourself and keep it private.

## What stays on the device

| Where | Contents and duration | How to clear it |
| --- | --- | --- |
| Working memory | Pending URL matches, connection and certificate details, other traffic and temporary identifiers for the observation. A page can stay active while a navigation is pending. | Close the tab or stop monitoring. A new document replaces the live observation. Close any open report separately. |
| Chrome session storage | Tab and document identifiers, attachment or failure state, retry times and flags, and summaries of one-time or disconnected results. Automatic monitoring also keeps up to three recent document summaries per tab for history restores. Summaries include time, protocol and algorithm labels, reasons and assessments. They exclude URLs, origins, other traffic, connection IDs, certificates, fingerprints and logs. | Closing the tab, changing monitoring mode or stopping clears the corresponding records in normal operation. Disabling, reloading or updating the extension, or restarting Chrome, clears session storage. |
| Local extension storage | Consent version, authorized scope, enabled state and monitoring mode persist across restarts. No Chrome sync storage. Chrome manages the optional HTTPS site grants separately. | Withdraw consent to clear these choices and optional grants, or uninstall the extension. |
| NetLog report tab | File contents are processed in memory. The extension does not save the file or the report. Chrome's original file remains on disk. | Close the report tab. Delete the file yourself when finished. |

**Stop monitoring** disconnects all tabs, clears summaries and retry alarms, and keeps your choice. Before consent and while stopped, Chrome may deliver tab events, but PQC monitor skips URL processing. **Review consent** reopens the disclosure. **Withdraw consent** also removes your choice and optional site access. A new disclosure version requires consent again. Chrome’s own history and files remain. Disable or remove PQC monitor at `chrome://extensions/` to turn off the extension entirely.

**Optional HTTPS checks** lets you allow certificate lookups for a host or all HTTPS sites. Without site access, the debugger can still observe TLS metadata. Use **Remove HTTPS access** to end those optional checks without stopping other observations.

## Requests and sharing

The extension has no analytics, advertising, tracking or crash-reporting service. It does not sell user data, share it with a data broker or transmit observations or selected files to the publisher or another analysis service. It does not probe sites independently.

**Reload and inspect without cache** asks Chrome to load the current page again. The site and its resources receive normal browser requests, which may include cookies or a resubmitted form. With HTTPS site access, the check can temporarily bypass a service worker and briefly delay a site icon request. Save your work first.

Google may process store and product usage information under [Google's privacy policy](https://policies.google.com/privacy?hl=en). GitHub processes information you choose to post under [GitHub's privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement). The extension does not post on your behalf.

## Limited Use

PQC monitor's use of information received from Google APIs adheres to the Chrome Web Store User Data Policy, including the [Limited Use requirements](https://developer.chrome.com/docs/webstore/program-policies/limited-use). The extension uses this information only to inspect and explain the browser connections shown to you.

## Questions and reports

Ask general privacy questions in [GitHub Issues](https://github.com/shiromatz/pqc-monitor/issues) in English or Japanese. Posting requires an account and is public. We do not provide individual support by email. Never post browsing history, private URLs, raw logs or credentials. For suspected vulnerabilities, follow the [private reporting instructions](SECURITY.md).
