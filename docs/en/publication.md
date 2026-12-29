# PQC monitor · Publication guide

[English listing and Japanese copy](../chrome-web-store.md) · [日本語](../ja/publication.md) · [Privacy policy](../../PRIVACY.md)

**For maintainers.** This guide covers the Chrome Web Store listing and future updates. To install the extension, see [Installation](installation.md).

**Version 0.2.0 is [published in the Chrome Web Store](https://chromewebstore.google.com/detail/pqc-monitor/fimbdegjehkkgfhkmemnjhkmhofncbkp).** On December 29, 2026, the public listing showed version 0.2.0, updated December 20, in the Developer Tools category. Its English and Japanese descriptions matched the [store copy](../chrome-web-store.md). It disclosed **Web history** and **User activity** and identified the publisher as a non-trader. Settings visible only in the dashboard were not checked.

**Version 0.2.1 is prepared as an update.** The [standard package](../../pqc-monitor-0.2.1.zip) reorganizes certificate assessment and refreshes the bundled MTC signer list. The assessment criteria, permissions, data destinations and stored data are the same as in 0.2.0. Both descriptions and the screenshots still apply. Submission remains with the publisher.

For each update, refresh the [MTC signer list](architecture.md#checking-a-post-quantum-mtc) and raise the version in the [package](../../package.json) and [manifest](../../public/manifest.json). Compare the final ZIP and both localized previews to the store copy before submitting.

The [standard build](../../build.mjs) targets desktop Chrome 144+ and Manifest V3. It requires five API permissions and offers one optional HTTPS host pattern. Only the experimental `--security-info` build requires HTTPS access and `webRequest`. Exclude that build from submission. See the [changelog](../../CHANGELOG.md), [architecture](architecture.md), [usage](usage.md) and [measurements](measurements.md).

## Dashboard map

| Dashboard | What to use | Publisher decision |
| --- | --- | --- |
| Package | [Manifest metadata](../chrome-web-store.md#manifest-metadata--パッケージから反映) | Compare both localized previews and version with the actual ZIP. Name and summary come from the package. |
| Store listing | [Copy](../chrome-web-store.md#copy--転記用原稿) and [URLs](../chrome-web-store.md#urls--リンク) | Enter the two descriptions under en and ja. Choose **Developer Tools** for inspection of browser TLS behavior. English is the fallback. No mature content is proposed. |
| Graphic assets | [Asset inventory](#asset-inventory) | Upload real UI captures. Do not use prepared captions as evidence of an observed result. |
| Privacy | [Single purpose, permissions and explanations](../chrome-web-store.md#copy--転記用原稿), [decisions below](#privacy-decisions) | Select the actual options in the live form. The explanations for checkbox-only questions are for review. |
| Distribution | The 0.2.0 listing is public. Free, all supported regions and deferred publication were proposed | For an update, confirm rights, regional availability, pricing and timing. All visibility modes require review. |
| Test instructions | [English steps and translation](../chrome-web-store.md#test-instructions--審査手順) | Optional. No account, payment, developer flags, test CA or uploaded log required. Leave both credential fields blank. |

## Before submission

Repeat these checks for each update.

- **Consent.** Confirm that a fresh installation remains idle until the user chooses a mode. Test **Not now**, a manual check, automatic monitoring, stopping and withdrawal. [The worker](../../src/monitor.ts) checks [saved consent](../../src/consent.ts) before startup. [The first screen](../../src/popup.ts) explains the two scopes. Keep the installer disclosure in the listing.
- **HTTPS access.** [Debugger access is separate](https://developer.chrome.com/docs/extensions/develop/concepts/declare-permissions#host-permissions). In a visual Chrome session, verify the native allow, deny and remove flows for the current host and all HTTPS sites. A refusal leaves basic TLS observation available. Reload helpers and certificate reads require a site grant.
- **Materials.** Check the public policy and both languages signed out. Verify that the ZIP retains the notices, icon and standard manifest. Preview the screenshots below. Dashboard changes and declarations belong to the publisher.

## Privacy decisions

The [dashboard copy](../chrome-web-store.md#copy--転記用原稿) is a proposal. The icon and popup present one assessment. Child traffic explains its scope, reinspection obtains a fresh observation, history and retries preserve continuity, and optional NetLog matching explains certificate evidence. None is an independent browsing service.

| Permission or question | Proposed answer and implementation evidence | What to verify |
| --- | --- | --- |
| Single purpose | Use the single sentence supplied. [Page](../../src/page.ts) matches the final main response and [presentation](../../src/presentation.ts) maps checks to cells. | Keep the optional report within the same purpose. |
| `debugger` | Required by this design. [Sessions](../../src/sessions.ts) manages attach, release and retries. [Monitor](../../src/monitor.ts) enables Network and Page, queries the frame tree, checks ownership with Target and auto-attaches supported children. Tab metadata cannot supply TLS fields. | Confirm Chrome's warning, stopping, mode changes, tab closure, excluded pages, one-time timeout and detach on cancellation. The extension does not suppress the banner. |
| `tabs` | `scan`, `targetTab`, `details` and the reload handler use tab URL, pending URL and eligibility across HTTP and HTTPS tabs. | Recheck need for broad URL access beyond host grants. A click-only grant misses background tabs. |
| `webNavigation` | Before, commit and error events plus `getFrame` distinguish a cancelled load, replacement document and history restore during gaps in CDP. | Verify document IDs at same-URL transitions. |
| `storage` | [Summaries](../../src/summary.ts), local preferences and session ownership survive worker shutdown. | Validate exclusions below and verify removal on the packaged candidate. |
| `alarms` | `saveRetry`, `onAlarm` and the [retry policy](../../src/retry-policy.ts) allow one wake-up after a burst. A worker timer can disappear. | Confirm deadline cancellation on tab closure and stop. |
| `https://*/*` | Optional. Chrome can grant the selected host or all HTTPS sites, including future background tabs. The extension checks the grant before certificate lookups and explicit reload aids. | Confirm that changes invalidate pending work. No HTTP host grant. Basic debugger observations remain possible. |
| Remote code | **No** proposed. [Build](../../build.mjs) bundles worker, popup and parsers. Certificates and JSON are inputs. | Check all shipped scripts for remote loading, execution, analytics and reporting. |
| Policy URL | Use the [policy link](../chrome-web-store.md#urls--リンク) once the page is publicly accessible. | Confirm the Limited Use statement and both language links. |

### Data usage and certifications

[FAQ 3 and 14](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq) require disclosure and a privacy policy even for local handling. The [troubleshooting guide](https://developer.chrome.com/docs/webstore/troubleshooting) also directs developers to audit off-device collection. Check the exact definition in the live dashboard. No signed-in fields were inspected.

- If the question covers **data handled locally**, propose **Web history** for URLs and times and **User activity** for network monitoring. Review **Website content** for resource URLs and a user-selected NetLog before answering. No DOM, page text or response bodies are extracted. Check whether links and imported logs count under the displayed definition.
- If the field is explicitly about **collection off the device**, no inspection data upload was identified. Propose no categories under that definition only after confirming the final package and treating user-requested page reloads separately. A [December 16 announcement](https://developer.chrome.com/blog/cws-updates-dec-2026) describes a January change with an explicit no-collection option, an Other user data category and a four-week transition. The announcement also calls for a valid policy URL for all new submissions and updates after the transition, even with no collection selected. Check the rollout dates. Do not claim that the extension never accesses data.
- Propose leaving **Personally identifiable information, Health information, Financial and payment information, Authentication information, Personal communications** and **Location** unchecked as independent collection purposes. No profile, login, payment, message or geolocation feature exists. The remote address signal concerns a server. URLs, raw events and complete imported files can incidentally contain sensitive data. Resolve any broader definition, including IP addresses or file contents, before certifying.
- **Publisher only.** Check each declaration against the final product and all third parties. The proposed position is no sale or prohibited transfers, no use or transfer outside the single purpose, and no creditworthiness or lending use. No routine human access to observations, ads or profiling. Apply Limited Use to derived data as well. If any answer is uncertain, resolve it before submission. The 0.1.0 listing shows all three declarations. Review them again for each update.

## Data evidence

Each row separates the information Chrome can supply from what the implementation uses. References point to the [worker](../../src/monitor.ts), [page capture](../../src/page.ts), [sessions](../../src/sessions.ts), [summary allowlist](../../src/summary.ts), [frame tracker](../../src/frame-tracker.ts), [certificate probe](../../src/chain-probe.ts), [favicon hold](../../src/favicon.ts), [popup](../../src/popup.ts) and [NetLog parser](../../src/netlog.ts).

| Data | Source and condition | Actual use | Storage, lifetime and deletion | External destination and purpose | Code evidence | Disclosure |
| --- | --- | --- | --- | --- | --- | --- |
| URLs, hosts, times | Tabs, navigation, requests, redirects and frames, including queries | Check eligibility, correlate documents and responses, show origin. An external scheme sets a time signal. | Memory during matching. Pending main requests can outlive 30 seconds. Replaced or cancelled requests and teardown release records. No URL in saved summaries. | No observation upload | `site`, `targetTab`, `Page.request`, `DocumentCapture.scheduleExpiry`, `externalScheme` | Web history |
| Network events and payloads | Network and Fetch can supply headers, cookies and body fragments | Read status, timing, cache indicators, response source, favicon method and URL. No body request or credential extraction. | Buffer settings 0/0 and POST cap 1. Early document responses omit headers. Temporary matching only. | No event upload | `networkOptions`, `onEvent`, `observe`, `FaviconHold.pause` | User activity, review Website content |
| TLS and certificates | `responseReceived.securityDetails`, connection ID, remote address presence, `getCertificate` with site access | Classify algorithms and compare leaf, chain and connection evidence. Decode key types, signatures, names, validity, fingerprints and MTC proofs. Verify MTC signatures with packaged public keys. | Details in memory for the observation. A reconnect estimate lasts at most 30 seconds. Only assessment fields enter summaries. | No separate probe or analysis server | `observe`, `ChainProbe`, `RecentEstimate`, [parseDer](../../src/certificates.ts) | User activity, examine address definition |
| IDs and control events | Tab, target, child session, frame, loader, request, document and connection IDs. Leave prompts and failure events | Attribute child traffic, cancel or restore a check and avoid stale results | Runtime IDs live with observations. Early frame state is bounded and expires after 30 seconds. Tab and document IDs can persist in session records. | None | `FrameTracker`, `onEvent`, `Sessions.committed` | User activity |
| Preferences | First screen and popup | Consent version, scope, monitoring and manual mode | `storage.local` until withdrawal or removal. Chrome manages site grants separately. No sync. | None | `preferences`, `changeSettings`, `Sessions.set` | Local handling |
| Session and retry records | Current check, disconnect, back/forward navigation and rate limit | Restore assessments, ownership or failure, retry budget and deadline | `storage.session` plus a one-time alarm. Up to three historical summaries per tab plus a current summary when applicable. Close, stop or switch modes to clear associated records. Session storage clears on Chrome restart. | None | `summarize`, `DocumentHistory`, `saveRetry`, `clearProblem`, `Sessions.remove` | Web history and User activity |
| Explicit inspection | User clicks reload | Bypass cache. With HTTPS access, attempt a temporary worker bypass and hold a matching favicon GET for up to 200 ms after interception. | No separate request log. Chrome controls site storage. | Chrome contacts the page and resources again, possibly with cookies or form data. HTTP may be unencrypted. | `onMessage`, `tabs.reload`, `bypassWorker`, `FaviconHold` | User activity, review transmission scope |
| Optional file | User selects NetLog on an eligible MTC connection | Parse the entire JSON up to 32 MiB. Compare origin, timestamps, linked IDs, certificates and verifier decisions. | In-memory report. Close its tab and delete Chrome's disk file separately. | None | `logPage`, `mtcTarget`, `readMtcLog` | Web history, User activity, review file contents |
| Libraries and reporting | Bundled ASN.1 parsers, source and existing JS bundles | Local parsing. No extension telemetry, crash reporting or remote code found. | No extension analytics log or synced record found. | Google handles store statistics separately. GitHub receives only voluntary posts through its service. | [Lockfile](../../package-lock.json), [build](../../build.mjs), [policy](../../PRIVACY.md) | Remote code, sharing |

## Asset inventory

| Asset | Store specification | Current material and next step |
| --- | --- | --- |
| Store icon | A 128 × 128 PNG in the ZIP | [Padded icon](../../public/icons/store-128.png) with a 96 × 96 visible area and 16 transparent pixels on each side. Toolbar grids are unchanged. |
| Screenshots | 1–5 per set, 1280 × 800 preferred or 640 × 400, JPEG or 24-bit PNG without alpha, square corners | Four 1280 × 800 RGB PNGs per language. |
| Small / marquee promo | Optional, one each, 440 × 280 and 1400 × 560, PNG or JPEG. Shared across languages. | [Small tile](../promo/small-tile.png): a 440 × 280 RGB PNG with no text, showing the toolbar's four-cell motif in green, yellow and red. Rendered from its [SVG source](../promo/small-tile.svg) with `@resvg/resvg-js`. No marquee image yet. A localized YouTube video is also optional. |

The first three images pair captions with real Chrome 159 extension views on the local TLS fixture. The fixture grants site access for certificate checks. The fourth shows setup. No real browsing history, private keys or NetLog files are included. Keep the screenshots outside the extension ZIP.

| # | English | 日本語 |
| --- | --- | --- |
| 1 | [Four checks](../en/screenshots/01-overview.png) | [4 項目の判定](../ja/screenshots/01-overview.png) |
| 2 | [Certificate estimate](../en/screenshots/02-chain.png) | [証明書の推定](../ja/screenshots/02-chain.png) |
| 3 | [One-time check](../en/screenshots/03-manual.png) | [単発検査](../ja/screenshots/03-manual.png) |
| 4 | [First choice](../en/screenshots/04-consent.png) | [初回の選択](../ja/screenshots/04-consent.png) |

## Release checklist

Use this list again for each update. The statuses were recorded before 0.1.0 was published and do not show what the publisher has since confirmed. **Checked** means source or public endpoint review on December 17, 2026. **Confirm** requires the publisher or final artifact. **N/A** depends on the proposed free distribution. Agreement numbers below refer to the [Developer Agreement](https://developer.chrome.com/docs/webstore/program-policies/terms).

| Status | Action |
| --- | --- |
| Checked | The standard manifests and locale files agree. The [homepage](https://github.com/shiromatz/pqc-monitor), [Issues](https://github.com/shiromatz/pqc-monitor/issues) and [security policy](https://github.com/shiromatz/pqc-monitor/security/policy) returned HTTP 200 signed out. GitHub reported private reporting enabled. The [form](https://github.com/shiromatz/pqc-monitor/security/advisories/new) redirected to sign-in. No report was submitted. If unavailable, request a private channel only, as in [SECURITY.md](../../SECURITY.md). |
| Confirm | Verify the registered publisher shiromatz, required two-step verification, account notifications and the verified public contact. Keep individual email support and the shared store support feature off under project policy. Route ordinary questions to Issues. Monitor contractual and legal mail. Section 3.4 requires accurate contact details and adequate support. |
| Confirm | Check non-trader status against actual business or professional activity. Without purchases, the account setup guide does not require an address for that reason alone. Revisit the blank address before commercial activity, subscriptions or sales. Trader verification can require public contact details independently. |
| N/A | Under the free, no-transactions proposal, no paid support deadline is promised. For paid products or in-app transactions, §3.4 requires a response within three business days and within 24 hours for concerns Google marks urgent. |
| Confirm | Under §§4.3 and 4.8 reconcile access, consent, secure handling, retention and permissions with the actual UI, package, listing and policy. Verify safe handling of any sensitive information at rest and in transit. Do not infer encryption from local storage. Review HTTP reloads and user-created logs separately. |
| Confirm | Review rights for the software, icon, screenshots and logo, including distribution and promotion under §§5–6. The build includes [LICENSE](../../LICENSE) and `THIRD_PARTY_NOTICES.txt` for the four MIT-licensed `@peculiar` packages and BSD-3-Clause `asn1js`. Check both files in the final ZIP. |
| Confirm | Understand removal, rejection and continuing obligations for distributed copies (§7), Google's usage statistics (§9), termination including 30 days’ prior notice and ceasing credential use if the developer terminates (§10), and potential defense and indemnity for violations, rights issues or third-party claims (§13.1). The publisher decides whether to accept these terms. Confirm the public Limited Use commitment before publishing the policy. |
| Confirm | Inspect the final ZIP root for `manifest.json`, the new version number, correct locales, standard permissions, scripts, icons and notices. Exclude tests, build tools, credentials, signing keys, profiles, logs and unrelated files. Reconcile the [existing test history](measurements.md) with a clean-profile check of the actual candidate and record its version, environment and results. |
| Confirm | Recheck signed-out links, two language previews, screenshots, category, price, territories, visibility and timing. For deferred publication, release within 30 days of approval or expect a return to draft. Record reviewer feedback, affected version, remediating change and resubmission status privately. For updates, compare permissions, data flows, notices and both languages, increase the package version for a new ZIP and disclose changed practices. |

## Sources

Checked December 17, 2026. The agreement and policies define obligations. Dashboard guides and screenshots document form behavior. Confirm example counters in the live form. Distribution, support channels and creative choices are project decisions.

| Official reference | Sections consulted |
| --- | --- |
| [Developer Agreement](https://developer.chrome.com/docs/webstore/program-policies/terms) | §§3.4, 4.3, 4.8, 5–7, 9, 10, 13.1. See the checklist for the publisher’s obligations. |
| [Program Policies](https://developer.chrome.com/docs/webstore/program-policies) · [Privacy](https://developer.chrome.com/docs/webstore/program-policies/privacy) · [Limited Use](https://developer.chrome.com/docs/webstore/program-policies/limited-use) | Be Honest, purpose, data recipients, limits on use and human access, affirmative statement. |
| [Disclosure](https://developer.chrome.com/docs/webstore/program-policies/disclosure-requirements) · [Handling](https://developer.chrome.com/docs/webstore/program-policies/data-handling) · [Permissions](https://developer.chrome.com/docs/webstore/program-policies/permissions) · [User Data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq) | Notice and consent, security, least privilege. FAQ 2–4, 7–10, 12–14 cover local processing, browsing activity and public disclosure. |
| [Google Privacy Policy](https://policies.google.com/privacy?hl=ja) · [Storage API](https://developer.chrome.com/docs/extensions/reference/api/storage) | Google’s collection, use, sharing, retention and user controls. Chrome local and session storage lifetimes. |
| [Registration](https://developer.chrome.com/docs/webstore/register/) · [Account setup](https://developer.chrome.com/docs/webstore/set-up-account) · [2-Step Verification](https://developer.chrome.com/docs/webstore/program-policies/two-step-verification) · [Trader FAQ](https://developer.chrome.com/docs/webstore/program-policies/trader-verification-faq) | Publisher, contact verification, purchases, address and trader status. |
| [Name](https://developer.chrome.com/docs/extensions/reference/manifest/name) · [Description](https://developer.chrome.com/docs/extensions/reference/manifest/description) · [Listing](https://developer.chrome.com/docs/webstore/cws-dashboard-listing) · [Categories](https://developer.chrome.com/docs/webstore/best-practices) · [Images](https://developer.chrome.com/docs/webstore/images) | Metadata, language, links and artwork. See [description counter](https://developer.chrome.com/static/docs/webstore/cws-dashboard-listing/image/detailed-description-the-f8b5c9fda04b9.png) and [localized screenshot format](https://developer.chrome.com/static/docs/webstore/cws-dashboard-listing/image/localize-screenshots-vid-9838a953fc5b7.png). |
| [Privacy practices](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy) · [Test instructions](https://developer.chrome.com/docs/webstore/cws-dashboard-test-instructions) | Official examples for [purpose](https://developer.chrome.com/static/docs/webstore/cws-dashboard-privacy/image/screenshot-the-single-p-9f95a66fd43d9.png), [permissions](https://developer.chrome.com/static/docs/webstore/cws-dashboard-privacy/image/screenshot-the-permissio-09572eee8a7c6.png), [remote code](https://developer.chrome.com/static/docs/webstore/cws-dashboard-privacy/image/screenshot-the-remote-co-1992d371e11a8.png), [data and certifications](https://developer.chrome.com/static/docs/webstore/cws-dashboard-privacy/image/screenshot-data-certifi-1955439870c37.png) and [reviewer fields](https://developer.chrome.com/static/docs/webstore/cws-dashboard-test-instructions/image/test-instructions.png). |
| [Publish](https://developer.chrome.com/docs/webstore/publish/) · [Distribution](https://developer.chrome.com/docs/webstore/cws-dashboard-distribution) · [Review](https://developer.chrome.com/docs/webstore/review-process/) · [Update](https://developer.chrome.com/docs/webstore/update) | ZIP, visibility, regions, review and staged release. Review may take days or weeks. No approval or release date is assured. |
