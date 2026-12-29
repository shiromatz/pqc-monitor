# Changelog

## 0.2.1 - Unreleased

Prepared for the Chrome Web Store. The four assessment criteria, permissions and data handling are unchanged.

### Changed

- Make the existing priority of direct certificate evidence over estimates explicit. Share the code that updates results from new observations and recovered estimates.
- Consolidate the algorithm lookups for certificate keys and TLS signatures. Compute server authentication once per assessment.
- Refresh the bundled MTC signer list to 10.0.10. The 14 issuers and 9 mirrors are unchanged.

## 0.2.0 - 2026-12-20

The [Chrome Web Store](https://chromewebstore.google.com/detail/pqc-monitor/fimbdegjehkkgfhkmemnjhkmhofncbkp) lists December 20, 2026 as the update date.

### Added

- Verify the CA and independent mirror signatures of Merkle Tree Certificates against a bundled copy of Chrome's signer list. A certificate with a post-quantum server key that passes can turn the certificate cell green, marked **Estimated**. For certificates without signatures the estimate relies on Chrome's acceptance and the listed CA key. The list currently contains only test signers.
- Add `npm run update:signers` to refresh that list.

### Changed

- Reorganize the English and Japanese README, usage guide, FAQ and installation guide. Link the Chrome Web Store listing and clarify that the standard build cannot confirm server authentication.
- Update the changelog and publication guide for the published 0.1.0 release.
- Revise the store description, remote code explanation and privacy policy for the new certificate checks. Permissions and stored data are unchanged.

## 0.1.0 - 2026-12-19

First release on the [Chrome Web Store](https://chromewebstore.google.com/detail/pqc-monitor/fimbdegjehkkgfhkmemnjhkmhofncbkp). The date is the one shown on the store listing.

- Check key exchange, symmetric encryption, the certificate chain and the handshake signature for the page you are viewing.
- Choose one-time checks or automatic monitoring. Nothing is monitored until you agree.
- Allow optional HTTPS access to estimate certificates. The standard build cannot identify the exact path Chrome verified.
- Use the extension in English or Japanese on desktop Chrome 144 or later.

The entries below record the development history that led to this release.

### Added

- Provide a text-free 440 × 280 small promo tile for the Chrome Web Store, rendered from an SVG source with the toolbar's four-cell motif.

- Provide the privacy policy, localized publishing guide, store text and four screenshots per language. Document the permission and timing comparisons.

- Ship the project license and the five bundled packages’ notices. Use a separately padded 128 px store icon without changing the toolbar grids.

- Show localized data handling and separate choices for one-time and automatic checks. Reopen the explanation, change optional site access or withdraw from the popup.

- Require a current, explicit choice before browsing activity is processed. Keep manual inspections scoped to selected tabs and distinguish pausing from withdrawing consent.

- Offer per-host or all-site HTTPS access for certificate lookups and manual reload aids. The standard build can observe other TLS fields without a host grant.

- Allow one early navigation attempt per document after the retry limit. Keep the original cooldown deadline if Chrome rejects the attachment.

- Show a pending popup during attachment and check session ownership without waiting for the renderer.

- Separate debugger attachment from protocol readiness so slow navigations cannot block stopping, switching modes or attaching other tabs. Ignore unassigned child traffic until the displayed document is known.

- Recover a classical certificate estimate after two empty Chrome readings using a recent result or a later resource on the same TLS connection. Identify the source in the popup. Recovery sends no extra requests and cannot turn the cell green.

- Recognize standalone ML-KEM in TLS 1.3 and QUIC and show its pending TLS specification status.

- Keep up to three recent document summaries per tab in session storage. Match the original assessment by document ID across debugger disconnects, excluded pages and worker restarts.

- Exercise startup and a basic TLS assessment on Chrome 144 alongside the Chrome 159 suite in CI. Require the GitHub Actions `test` check on `main`.
- Check the package and extension manifest versions for equality in the unit tests.
- Identify prefetched responses separately from ordinary cache hits. Explain why all four cells stay yellow and point to the inspection button for a fresh page load.
- Run type checking, unit tests, the standard build and local HTTPS browser tests in GitHub Actions on pushes and pull requests.
- Allow users to reconnect a single tab after a debugger conflict without reloading it or restarting other sessions.
- Inspect one tab on demand, detach automatically and explain each of the four checks in the popup.

- Monitor the main document in each eligible Chrome tab. Inspect redirects, frames, and other responses separately.
- Show key exchange, symmetric encryption, certificate chain, and handshake signature in a four-cell toolbar icon and popup.
- Show the interface in Japanese for Japanese Chrome users and in English for other UI languages.
- Provide English and Japanese guides for installation, use, architecture, and troubleshooting.
- Adopt the [MIT License](LICENSE).
- Recognize current and experimental Merkle Tree Certificate proof formats and display inclusion proof node and cosignature entry counts.
- Match an optional local Chrome NetLog to the observed MTC connection. Show the CA signature result, verified additional signers and Chrome’s independent mirror decision separately.

### Changed

- Show the four cells in gray as Not checked yet before a one-time check and while the first check runs. Yellow now always means that expected evidence is missing or provisional.
- With Auto-monitor on and a result available, show the result first and move the inspection button below the four cells as a secondary action.
- Move Stop monitoring from the popup header to the footer beside the consent controls. Show Resume monitoring as the main action while monitoring is off.
- Follow the system or Chrome dark appearance in the popup, welcome and setup pages. Animate the Auto-monitor switch unless reduced motion is requested.
- Show handshake signature names without the TLS code point in the four cells. Assessment details still show the code point.
- Remove the note that repeated the hybrid key exchange and classical server authentication shown by the cells and the server authentication tag.
- Keep long English check names on one line beside the help mark.
- Open the store description with what the four checks show, and move the scope statement after the explanation of the cells. Update the character counts.
- Recapture store screenshots 1 to 3 in English and Japanese on Chrome 159 with the new popup layout.
- Describe classical methods on the observed connection separately from Chrome security warnings, plain HTTP and symmetric encryption results. Update the English and Japanese popup, toolbar text, guides and store screenshots.

- Separate reconnect decisions and time limits from debugger operations. Keep reservations synchronous and preserve the session storage format.

- Isolate the bounded queue for early iframe and worker events in FrameTracker. Page still decides which document can accept them.

- Remove unused declarations, test-only accessors and obsolete translations. Reuse each tab's existing document history and check unused locals and parameters during type checking.

- Explain when a retained assessment has lost its earlier traffic list and warnings. Show new warnings independently after reconnection.

- Give Chrome tests up to 30 seconds to find the extension worker on startup. Keep the existing timeouts for other targets and commands. Update the test counts in both measurement guides.

- Renew the extra early navigation attempt along with the retry limit after a successful manual reconnection. Keep the previous deadline if Chrome rejects the retry.

- Start network monitoring earlier on new tabs with a known eligible URL. Retry a rejected command once after attachment and keep the original document and certificate matching rules.

- Explain missed first responses in the popup. The inspection button checks the response on reload, which can resubmit a form.

- Show failed one-time rechecks alongside the previous assessment only while the original document is still active.

- Clear stale assessments and repaint the toolbar when Chrome replaces a page with an error document.
- Preserve the late-start explanation when an existing document stops receiving data. Show unrelated errors after a one-time check as idle and keep inspection failures visible.

- Reconnect before an eligible navigation commits and fall back once if needed. Limit early attempts to three per document in 60 seconds, with one alarm recovery per burst and a manual reset.
- Start the two-read certificate comparison for matching main responses after early reattachment, even when the request start was missed.

- Compare earlier same-origin connections during navigation. Matching attributes can identify a classical server key by estimate only.

- Keep frames and workers created during a pending navigation in the originating document’s traffic list.

- Pause the one-time inspection deadline for leave prompts. Cancelling detaches and restores the previous result or the idle state.

- Keep the last assessment on debugger disconnect for the same document.

- Separate [browser measurements and test coverage](docs/en/measurements.md) from the [architecture guide](docs/en/architecture.md).
- Set the debugger’s response body buffers to zero for tabs and child targets. Limit inline POST data to one byte while retaining TLS observations and response counts.
- Show a warning for other traffic only when a response has a red overall result. Keep incomplete results in the list.
- Explain why AES-CBC remains unconfirmed and remove the unused certificate API message.
- Group the two confidentiality checks in the top row and the two server authentication checks in the bottom row. The tooltip and assessment details follow the same order.

- Label classical server key estimates separately when the root is missing or matching same-origin responses overlap certificate capture. Keep full path checks for green cells.
- Explain unconfirmed certificate checks below the four cells and distinguish service worker response sources. Explicit HTTPS inspections can temporarily bypass the site's service worker.

- Use one reload button and an Auto-monitor switch. Explain missed requests, unmatched responses and restored pages in the popup.
- Enlarge the four toolbar marks, label qualifying path estimates and separate MTC server key assessment from CA and mirror policy.

- Display ML-DSA and SLH-DSA as post-quantum handshake signatures. Show the publication status of the TLS specification separately.
- Compare certificate captures at response and navigation time. Reserve high-confidence estimates for matching leaf fingerprints and label attribute-only estimates separately.
- Use an exact response fingerprint to recover a missing server key classification. An estimated path never establishes verified authentication.

### Fixed

- Keep keyboard focus on the Auto-monitor switch when changing modes. The switch now animates in both directions unless reduced motion is enabled.

- Restore existing nested frames on the top-level debugger session and match early resource summaries to the confirmed document.

- Retry a failed automatic reconnection once at the next eligible document commit. Protect the replacement session from late attach replies. Synchronize the retry-limit test with actual debugger events.

- Resume monitoring existing workers and out-of-process frames after a restart or reconnect when the same document is still active. Keep old traffic out of replacement pages.

- Reconnect once on the next eligible page after Chrome disconnects an automatic session. Keep manual retries available and respect cancellation.
- Retain the active main request through slow responses while keeping the normal expiry for frames and resources.

- Restore the main assessment and observation time for the same document after the extension worker stops. Save only a one-time summary in session storage.
- Restore the previous observation and allow another check when the user cancels Chrome's leave prompt during automatic monitoring.

- Recognize static RSA key exchange in TLS 1.2 when Chrome reports RSA without a group. Keep the absent handshake signature unconfirmed.
- Skip the 250 ms response matching delay in standard builds. Preserve the two certificate reads and the optional securityInfo build’s matching interval.
- Keep the current page’s result and continue monitoring its requests when a download, cancellation or HTTP 204 or 205 response leaves that page in place.
- Allow a redirect back to the same URL to retain a certificate estimate when the request ID is unchanged. Separate requests and competing connections still trigger the existing checks.
- Start the 200 ms favicon timer when Chrome pauses the request. Stop waiting for a request after five seconds.
- Preserve expanded details, help text, keyboard focus and scrolling during popup updates for the same observation.
- Briefly pause the same-origin `/favicon.ico` request during explicit HTTPS checks to reduce certificate capture conflicts. Ordinary navigation and browser reloads are unaffected.
- Check site access before certificate capture to reduce conflicts with later connections to the same origin. Keep both certificate comparisons and the connection ID safeguards.
- Enable network events first, prioritize new tabs and recover main document responses that match the committed page when the request start is missing.
- Wait for automatic monitoring to attach before completing a switch. Keep monitoring active during a manual reload.

- Omit the developer-only securityInfo listener and webRequest permission from standard builds.

- Preserve the pending document when Chrome reports navigation events in a different order.
- Keep later requests to the same origin from replacing the main document's certificate estimate.
