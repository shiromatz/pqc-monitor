# Measurements and test coverage

[PQC monitor](../../README.md) · **English** · [日本語](../ja/measurements.md)

For the assessment rules, see [Architecture](architecture.md). The [Chrome observations](#chrome-observations) below record earlier measurements and the browser versions used.

## Version 0.2.1 on 2026-12-29

The [standard ZIP](../../pqc-monitor-0.2.1.zip) matched all 346 files in `dist/` byte for byte. All 78 Node.js tests passed.

We ran Chrome for Testing on Windows with `--headless=new`, fresh profiles and a local HTTPS server. Tests without site access used the unmodified build. For tests with access, a temporary copy granted access to the two test hosts. We did not exercise Chrome’s native permission dialog.

- **144.0.7559.133** passed 4 of 4 tests. On the TLS 1.3 test page, the four cells showed hybrid key exchange (X25519MLKEM768), strong encryption (AES_256_GCM), an estimated classical certificate chain and a classical ECDSA P-256 SHA-256 handshake signature.
- **159.0.8154.107** passed 44 of 44 tests. A same-URL redirect preserved the classical estimate. The extension matched a response delayed by 40 seconds and retained a one-time result across worker shutdown only for the same document.

## First responses and store build on 2026-12-17

We opened 20 new tabs per delay in each browser with a running worker and a local TLS 1.3 fixture. Each cell counts TLS observations / estimated certificates. The baseline is `0523e65` with required HTTPS access. The middle column uses the optional-access implementation. The last uses the release candidate after choosing automatic monitoring. Both later runs use host grants in the temporary fixture manifest. A chain estimate is counted only when the chain axis is marked estimated.

| Chrome | Delay | Baseline | Phase 38 | After consent |
| --- | ---: | ---: | ---: | ---: |
| 144 | 0, 12 or 20 ms (each) | 0 / 0 | 0 / 0 | 0 / 0 |
| 144 | 50 ms | 20 / 17 | 20 / 20 | 18 / 16 |
| 159 | 0 ms | 0 / 0 | 0 / 0 | 0 / 0 |
| 159 | 12 ms | 11 / 4 | 20 / 19 | 14 / 10 |
| 159 | 20 ms | 19 / 15 | 20 / 20 | 20 / 20 |
| 159 | 50 ms | 20 / 20 | 20 / 20 | 20 / 20 |

We repeated the 50 ms case on Chrome 144 in baseline, candidate, candidate, baseline order with 20 tabs per block. Both observed TLS on 40 of 40 tabs. The baseline estimated 38 chains and the candidate 40. The initial drop did not recur. These small timing-sensitive samples do not establish a general speedup. Both versions missed immediate responses.

Both browsers loaded the two license files from the build and decoded the 128 px icon with 16 transparent pixels per edge. Choosing **Not now** closed setup and left the test page detached. The [store screenshots](publication.md#asset-inventory) use Chrome 159 in English and Japanese.

## Consent on 2026-12-17

With the old build, a fresh installation attached to the local page before a choice. On Chrome for Testing 144 and 159 the new build made no monitored worker calls (`tabs.get/query`, `debugger.getTargets/attach`, `webNavigation.getFrame`, `storage.session.get`) during test navigations before a choice, in unrelated tabs in manual mode, while stopped or after withdrawal. An ordinary mode switch could not expand a manual-only choice. The test also observed detachment and empty settings, session storage and alarms after withdrawal. It counts API calls after startup, not event deliveries.

## HTTPS access on 2026-12-17

Chrome for Testing 144 and 159 loaded the standard build without host access. A local TLS 1.3 navigation and a manual reload both reported TLS with an unknown chain. Neither issued a certificate read, worker bypass or favicon interception command. For granted-access tests a disposable copy of the same bundle declares only the fixture hosts. Headless Chrome waited for a native permission dialog, so this test does not exercise accepting that dialog.

## Automated tests and remaining gaps

The [project commands](../../CONTRIBUTING.md) passed type checking, 78 Node.js tests, and the build. Tests cover 192 combined assessments, 15 post-quantum TLS signature codes, the three standalone ML-KEM groups using simulated TLS 1.3 and QUIC inputs, history restoration in either event order, key and signature parsing, MTC inclusion proofs and cosignatures, malformed input, synthetic paths, NetLog matching and signer decisions, event ordering, aborted navigations, same-URL redirects, favicon timers, popup updates, automatic mode readiness, connection conflicts, changed intermediates, timeouts, on-demand detachment, cancellation, failed reconnects, sliding retry limits, response-only certificate matches, expiry and rejection of unsafe certificate recovery, delayed and superseded requests, prefetch and cache signals, package and manifest version equality, localization, and icons. The [fixtures](../../tests/fixtures) include self-signed test certificates generated with OpenSSL 3.6.0 and public MTCs from the NAVER Cloud and DigiCert test sites. The repository contains no matching private keys.

### Chrome integration tests

The [CI workflow](../../.github/workflows/ci.yml) builds the extension once and runs both browser suites in the required `test` job. Including the three distribution tests for the Auto-monitor switch, optional access and consent, the suites contain 4 Chrome 144 tests and 44 Chrome 159 tests, counting the parent test as Node.js does. See [Contributing](../../CONTRIBUTING.md#run-the-chrome-tests) for local setup.

In the [switch test](../../tests/chrome/access.ts), Chrome for Testing 144 and 159 each toggled Auto-monitor off and on with Space under two motion preferences. At `8d44b76`, focus left the switch in all eight cases and the thumb never animated. After the fix, focus stayed on the switch in all eight cases. Chrome reported a position transition in all four normal cases and none of the four reduced-motion cases.

On Windows, the [minimum-version test](../../tests/chrome/minimum.ts) loaded the extension in headless Chrome for Testing 144.0.7559.133. A local TLS 1.3 page negotiated `X25519MLKEM768`, `AES_256_GCM` and an ECDSA P-256 SHA-256 handshake signature. The certificate chain was estimated classical. The popup showed two green cells above two red cells. This CI test covers startup and a basic assessment on Chrome 144. The additional Chrome 144 results below come from separate local runs.

On Windows, the twelve original [browser cases](../../tests/chrome/smoke.ts) passed locally in headless Chrome for Testing 159.0.8154.107. They exercised the extension worker and popup against a loopback HTTPS server with a temporary profile.

- A tab and a dedicated worker both used the configured network limits. Chrome omitted the 1 KiB POST payloads from the observed events while both responses reached the page and appeared in the traffic count.
- An attachment response and HTTP 204 and 205 kept the original observation and subsequent resource tracking. Chrome denied downloads for this test, so it did not check file saving.
- A cookie redirect to the same URL produced the same classical certificate estimate as a direct response.
- A Speculation Rules link triggered one prefetch. Following the link made no additional request for the destination. The popup showed four yellow cells and named the inspection button. Clicking it sent one direct request to the server, produced an HTTPS assessment and cleared the prefetch guidance.
- The popup kept its open details, explanation, keyboard focus and scroll position through a resource update and load completion. The test opened the popup page in an inactive tab.
- With a 400 ms server delay, both certificate commands ran between enabling and disabling Fetch.
- Chrome kept the leave prompt open for over five seconds. Cancelling restored the previous assessment and observation time. The page continued to report resources, and accepting the second prompt produced a new HTTPS observation.
- An on-demand check detached the debugger, kept the result on HTTP 204 and cleared it on the next document commit.
- A debugger session opened from the extension’s control page blocked a second attachment. After we released the first session, **Reconnect this tab** restored monitoring without a reload. The next navigation produced a secure observation.
- With the test debugger detached from the extension worker, the worker stopped after 30.3 seconds. Reopening the popup restored the same four cells, observation time, authentication and overall verdicts, and toolbar title. A download and HTTP 204 and 205 left the document in place. Reloading the same URL cleared the summary.
- A second extension embedded its own iframe. Chrome reported `target_closed` and refused the early attempt while the destination response was held. The commit allowed one fallback attachment. The first response was missed. Later resource requests were observed.
- The server waited 40 seconds before returning the main response. The extension matched it to the original request, reported secure network evidence and estimated the certificate chain.

The [navigation tests](../../tests/chrome/navigation.ts) used the same Chrome version with isolated profiles.

- An unregistered scheme triggered `target_closed` from a link, a location assignment and an iframe. Each kept the observation, reattached once and captured the next page. A frame from another extension kept the result without immediate retry. No registered mail or meeting app was launched.
- A one-time inspection stayed active for 15.5 seconds in a leave prompt. Cancelling restored the previous result and detached. Cancelling a first check returned to idle. Accepting a subsequent check captured a new response.
- A frame and worker created while a main response was pending belonged to the old page. HTTP 204 kept them there. The HTTP 200 destination had an empty traffic list.
- Back and Forward both produced a persisted `pageshow` and the original four results and observation time. Reloading the same URL produced a new result.
- Two HTTP/1.1 connections to the same origin with matching attributes permitted a classical server-key estimate. Changing the second connection's certificate subject left the chain unconfirmed.
- An external frame interrupted a pending navigation. The monitor reattached once before the response. HTTP 204 preserved the old result. With HTTP 200, Chrome reported the TLS parameters but both main certificate lookups returned empty lists. A later fetch on the same connection returned two certificates at response and the same two at completion. The open popup updated from unconfirmed to an estimated classical result. In a separate run on a reused connection, the popup identified the pre-disconnect estimate before any resource loaded. A different socket with the same certificate left the cell unconfirmed and triggered no additional lookups.
- Twenty external frames at 300 ms intervals stopped at three immediate retries. A new document reset the limit. Four frames at four-second intervals scheduled one alarm. Monitoring resumed with the original result and a successful manual retry reset the limit.
- Back restored the retained observation and an earlier result after reconnection. Back also recovered two documents in succession after another extension’s iframe disconnected monitoring. An internal `chrome://version` page outlived the idle worker. Back restored the original time and four cells after worker restart, and closing the tab cleared its saved history. We checked `pageshow.persisted` for the restored documents.
- With monitoring reconnected or detached, an active DNS error document cleared the previous summary and restored the four unconfirmed toolbar labels. A download and HTTP 204 kept the observation.
- A second debugger attachment from the same extension and a 15-second timeout each preserved the previous one-time result and saved summary. The late response replaced the document and cleared the summary.
- Enabling automatic monitoring while an HTTPS body was streaming and then cutting the stream short left the original document visible. The popup model reported a late start.
- In one-time mode, a DNS error during a check showed a failure. The same error before or after a check left the tab idle. We checked the popup, toolbar title and removal of the saved result.

In a separate loopback HTTP/3 test, Chrome 159 with `--enable-quic` and `--origin-to-force-quic-on=*` connected to aioquic 1.9.3 using the fixture trust anchor. The monitor reported `h3`, `QUIC`, `X25519MLKEM768`, `AES_256_GCM` and an ECDSA P-256 SHA-256 handshake signature. The client did not offer standalone ML-KEM groups 512, 513 or 514. Only simulated events exercised their classification.

In a separate loopback test, Node.js 24 with OpenSSL 3.5.7 accepted a TLS 1.3 connection with `X25519MLKEM768`. When restricted to `MLKEM512`, `MLKEM768` or `MLKEM1024` individually, the server reported `no suitable key share` for Chrome 159 in all three cases. We did not observe a standalone ML-KEM exchange.

In a separate local TLS 1.2 test with the same browser, `TLS_RSA_WITH_AES_128_GCM_SHA256` and `TLS_RSA_WITH_AES_128_CBC_SHA` both showed red for static RSA. The cipher cell was green for GCM and yellow for CBC. For `TLS_ECDHE_RSA_WITH_AES_128_CBC_SHA`, Chrome reported X25519 and an RSA-PSS signature. Only the cipher cell was yellow.

### MTC fixtures and simulated display

We compared seven public certificates with [BoringSSL's fixture descriptions](https://boringssl.googlesource.com/boringssl/+/be872851b9e047f7ce775481d96454f66ac22f63/pki/testdata/path_builder_unittest/mtc_plants07/README.md). Four MTC samples had the expected proof layouts, including one without a CA cosignature. The parser flagged the duplicate and out-of-order cases and left the ordinary ECDSA leaf unmarked. With a simulated CDP certificate response in Chrome 159, both popup languages displayed the reference MTC separately from the actual ML-DSA handshake. The experimental encoding and fingerprint-only key recovery used synthetic inputs.

### Reproduction and limitations

For a browser comparison, reload an ordinary HTTPS page after monitoring starts. Compare the key exchange, signature, and cipher with Chrome's observations for the same response. A hostname alone cannot identify the connection.

The serious-error icon has simulated coverage. The browser tests exercised a debugger conflict within the extension, leave prompt cancellation and actual back/forward cache restores. Remaining live checks include SLH-DSA, MTCs under default trust settings, a response-bound verified path in the extension, a confirmed green overall verdict, full certificate viewer comparison, pinned toolbar appearance, banner wording and cancellation, and conflicts with a separate debugger extension. Extension reload, worker failure, permission removal, session resumption, long-running memory use, and every localized error have yet to be exercised.

## Chrome observations

On 2026-12-15, the unpacked build ran in dedicated profiles on Windows NT 10.0.26300 with Chrome for Testing 159.0.8154.107 (win64) and Node.js 24.20.0. Observations included debugger events, extension messages, tab titles, and popup output. These are historical samples. Site configurations change and the extension never classifies a connection by hostname.

### Monitoring refactor on 2026-12-17

We compared the standard build at `bd2532c` with the refactored build on local HTTPS pages in headless Chrome 144 and 159. The same eight scenarios passed in each browser before and after. In the separate frame comparison, two nested same-origin frames sent ten requests each after three restarts and one external-link reconnect. The server and monitor counted 80 requests per browser both before and after extracting FrameTracker.

We also opened two unregistered external URLs 20, 25 or 30 ms apart. We ran 12 trials per build per browser and repeated Chrome 159 in the opposite build order. Actual detach counts varied. Monitoring was attached after the next navigation in every trial. On that navigation, TLS was observed in 9 of 12 trials in both Chrome 144 builds and in 23 of 24 before and 22 of 24 after on Chrome 159. The reverse-order run alone saw 11 of 12 in both builds. Every miss showed a late start after reconnecting at commit. The following navigation captured TLS in every trial. This small sample does not establish a change in capture rate.

With the optional security-info build and the WebRequestSecurityInfo feature enabled, six selected scenarios also passed in Chrome 159 before the refactor, after the frame extraction and after the retry policy extraction. These tests check monitoring behavior and do not establish access to a verified certificate path.

### Traffic notices on 2026-12-17

In headless Chrome 144 and 159 on Windows, a local resource triggered the notice for a red result. At `0612702` a disconnect and automatic reconnection cleared that notice and left an empty list with no explanation. With the update, both browsers displayed the new notice, retained the main observation time and showed a separate notice when another resource had a red result. Moving to a new document cleared the notice. A frame from another extension triggered the disconnected notice. We checked both notices in the popup in English and Japanese.

### Frames sharing a session on 2026-12-17

We compared `40c7da1` and the frame-tree fix on Chrome 144 and 159. Two same-origin iframes, one inside the other, sent requests under distinct frame IDs on the top-level debugger session. After each of three restarts and one external-link reconnection, both frames sent ten requests each. For each browser and frame the local server received 40 requests per build. Observed counts rose from 0 to 40. The separate worker and cross-site iframe still recorded all 160 requests combined across both browsers.

A controlled test delayed delivery of the initial frame tree. Requests sent before and after delivery appeared once after a restart, external reconnection or cancelled navigation (HTTP 204). A completed navigation kept the old traffic out. Unit tests simulated stale loaders, frame removal, expiry and overflow.

### Rapid disconnections on 2026-12-17

On local HTTPS pages we opened two unregistered external URLs 20, 25 or 30 ms apart, four trials per interval per browser. At `6361bbe`, monitoring was still disconnected two navigations later in 4 of 12 trials on Chrome 144 and 1 of 12 on Chrome 159. After the change both had 0 of 12. The number of actual disconnects varied. In one Chrome 159 trial the monitor reattached at commit and missed that response, then captured TLS on the following navigation.

In a separate controlled test we deferred the Page subscription during a real reattachment. Both browsers recovered on the next commit after a second disconnect. The Chrome 159 retry-limit test passed 20 of 20 times both before and after the change in four batches of five concurrent runs. We could not reproduce a load-related failure in this sample. The revised test waits for debugger events and still checks the first TLS response.

### Extension worker discovery on 2026-12-17

After the extension worker stopped naturally, we waited 14 seconds from the start of target discovery before waking it with a local tab. The original 12-second wait timed out in both browsers. With a 30-second limit for `/monitor.js` discovery, the test connected after 14.08 s on Chrome 144 and 14.06 s on Chrome 159. We deliberately delayed a restart in this test. It does not establish the cause of previous CI startup delays. Other target waits and individual command timeouts are unchanged.

### Existing workers and frames on 2026-12-17

In Chrome for Testing 144 and 159 we compared `af53fdb` with the child registration fix. A page already had a dedicated worker and a cross-site iframe on a separate debugger session. After each of three stop/resume cycles and one automatic reconnection triggered by an unregistered external scheme, we sent ten requests from each child. In each browser, the server received 40 requests per child per build. The monitor recorded 0 of 40 for each child before the fix and 40 of 40 afterwards. The test used fresh requests only.

A separate regression case checked a cancelled navigation with a 204 response. Both children still reported traffic. The completed-navigation case kept the destination clear of old traffic. Unit tests simulated the expiry and capacity limits.

### New tab comparison on 2026-12-17

We compared the Phase 26-A build (`7cd863c`) with early `Network.enable` in Phase 26-B. Both used the packaged extension with a running worker in headless Chrome for Testing on Windows. For each Chrome version we ran ten pairs of fresh profiles, reversing the build order after each pair. Each profile opened ten active tabs per nominal delay with `tabs.create`, interleaving the delays. Each cell shows the counts before → after per 100 new tabs. The certificate column counts classical estimates for the local HTTPS fixture.

| Chrome | Delay (ms) | Main TLS | Certificate estimate |
| --- | ---: | ---: | ---: |
| 144 | 0 | 0 → 0 | 0 → 0 |
| 144 | 12 | 0 → 0 | 0 → 0 |
| 144 | 20 | 6 → 7 | 6 → 7 |
| 144 | 50 | 95 → 100 | 94 → 97 |
| 159 | 0 | 0 → 0 | 0 → 0 |
| 159 | 12 | 68 → 77 | 59 → 64 |
| 159 | 20 | 99 → 100 | 97 → 98 |
| 159 | 50 | 99 → 100 | 99 → 100 |

All 1,600 tabs made one main request and issued one top-level `Network.enable` each. The presence of TLS details in the main response event agreed with the final result in every tab. All reported origins matched the test server. At 12 ms in Chrome 159, the upper median from calling attach to sending `Network.enable` fell from 2.8 to 0.1 ms. No response preceded the attach callback in these samples. A separate integration test delayed the callback and another case injected a first-command rejection.

In a second 12 ms run on Chrome 159 we reversed the starting order and alternated ten pairs of 30 tabs per build. TLS captures rose from 57 to 101 out of 300 and certificate estimates from 51 to 64. The Chrome regression suite was running concurrently. The upper median notification delay differed between builds (12.77 and 10.65 ms). Both comparisons favored earlier subscription, but scheduling also affected the size of the difference. Immediate responses still escaped observation.

In a separate check, one 50 ms navigation per build and version woke an idle worker. Only Chrome 159 with early subscription obtained the main TLS result, and none yielded a certificate estimate. In 48 link opens from those pages, Chrome never supplied the destination at tab creation, so both builds used the regular path. None of the 16 immediate link responses were captured. Loopback timing varies by browser, hardware and scheduling. The test does not establish a capture rate on public sites.

### First response timing on 2026-12-17

On `1578a4c`, a warm extension worker monitored 10 new tabs per delay and Chrome version. The local HTTPS server received one main request per tab. Test-only listeners measured elapsed time in milliseconds using the upper median of each sample. The first interval starts when the server received the request and ends at the worker's tab creation notification. The next two intervals cover the wait to call attach and the call to its completion. The upper median from the attach call to sending `Network.enable` differed from the attachment time by at most 0.1 ms at the reported precision.

| Chrome | Delay | Notification | Queue | Attach | TLS / estimated chain |
| --- | ---: | ---: | ---: | ---: | ---: |
| 144 | 0 | 20.0 | 0.1 | 7.7 | 0 / 0 |
| 144 | 12 | 20.0 | 0.1 | 7.7 | 0 / 0 |
| 144 | 50 | 20.9 | 0.2 | 4.9 | 10 / 10 |
| 159 | 0 | 11.1 | 0.1 | 6.2 | 0 / 0 |
| 159 | 12 | 10.4 | 0.1 | 3.3 | 6 / 4 |
| 159 | 50 | 10.8 | 0.1 | 3.1 | 10 / 10 |

The notification and attachment delays leave little time for fast responses. These small samples describe timing on this machine. They do not predict capture rates on public sites.

### Attachment and setup on 2026-12-17

In Chrome 159, `Network.enable`, `Page.enable` and `Page.getFrameTree` were still pending after three seconds on a held navigation. Both target commands finished in about 1 ms. Detach and reattach each took about 1 ms. The outstanding commands rejected on detach.

With setup running separately, stopping and switching to manual mode both detached before the server replied and cleared ownership and alarms. Resuming captured the destination TLS response. Four simultaneous held reattachments left room for a fifth tab. A different-origin iframe and a worker continued sending on the old page during a restart. Neither appeared in the destination's traffic. The tests use server release as the boundary, independent of machine speed.

Before implementation, four fresh profiles of 25 new tabs each on `5385cd4` yielded 2, 38 and 97 main TLS responses per 100 tabs at nominal server delays of 0, 12 and 20 ms. Certificate estimates numbered 0, 28 and 89 respectively. These loopback rates depend on scheduling.

### Monitoring controls and new tabs on 2026-12-17

With an HTTPS response held, the popup showed a pending check and an enabled Stop button without a previous result. On Chrome 159, `Target.getTargetInfo` succeeded for the extension's own tab, including when another extension was attached. It failed with only the other extension or only a separate CDP client attached. Chrome 144 also distinguished an owned session from a separate client.

We resumed monitoring with 50 tabs already open on loopback HTTPS pages. In one run the selected tab returned in 168 ms. All 50 attachments, 200 setup commands and 50 ownership writes completed in about 1.7 seconds with no errors. At most four attachments ran concurrently. Stopping left no attachments or ownership records.

We alternated `5385cd4` and the Phase 24 build on Chrome 159. Each batch used a fresh profile. We interleaved three nominal server delays within each batch. Each cell shows TLS responses and classical certificate estimates out of 100 new tabs. The server received exactly one main request per tab.

| Server delay | Previous build | Final Phase 24 build |
| --- | ---: | ---: |
| 0 ms | 5 / 0 | 6 / 1 |
| 12 ms | 77 / 73 | 82 / 70 |
| 20 ms | 100 / 99 | 100 / 98 |

An initial implementation waited for the child subscription before using the frame tree. At 12 ms, estimates fell from 50 to 33 in the first comparison (25 tabs per delay per profile) and from 68 to 54 in a repeat (10 per delay). Traces included responses arriving between the frame-tree reply and the child subscription, with no certificate read. The final comparison used 10 tabs per delay per profile after applying the frame tree immediately. The remaining differences were small compared with the variation between runs. Immediate loopback responses still commonly arrived before attachment. These samples do not predict public-site rates.

### One navigation after the retry limit on 2026-12-17

In Chrome 144 and 159, we used the extra attempt, kept the same document with HTTP 204, reconnected manually and reached the limit again. Before the manual reset fix (`6f0c435`), the attempt still appeared used and neither browser attached while the next response was held. After the fix both browsers attached before the response and recorded its TLS details. A unit test simulated rejection of a manual retry and checked that the original deadline and used flag survived.

On Chrome 159, 20 external frames triggered three immediate reattachments. A fourth attempt started on the next eligible navigation while its HTTPS response was held. The monitor captured that first TLS response and cleared the alarm without another attachment at commit.

In a separate test the extension’s control page held a real debugger connection so Chrome rejected the navigation attempt. HTTP 204 left the document unchanged. The three retry timestamps and original alarm deadline stayed intact. After the idle worker shut down and restarted, a second cancelled navigation caused no retry. The original alarm then reconnected once and preserved the previous observation. Unit tests additionally simulated an alarm deadline passing during a rejected attachment and a document committing before rejection.

### Certificate recovery and public sites on 2026-12-17

We compared `4a750f0` with the recovery build in separate fresh profiles on headless Chrome for Testing 159.0.8154.107 for Windows. We opened the same 20 public homepages in the same order. The table counts main documents with a classical certificate estimate out of 20 per condition.

| Condition | Before | After |
| --- | ---: | ---: |
| First visit in a new tab | 16 | 17 |
| Ordinary reload | 19 | 18 |
| Inspection with automatic monitoring on | 20 | 20 |
| Inspection with automatic monitoring off | 20 | 20 |

Both builds returned 75 estimates in 80 observations. Path estimates changed from 51 to 50 and server-key-only estimates from 24 to 25. All four checks matched in 78 observations. One first visit missed the main response before the change and produced a server-key estimate afterwards. One ordinary reload switched from a network response to a service worker response. Neither recovery method supplied a public-site result. These differences do not demonstrate a recovery benefit or regression. The loopback navigation tests above exercised both methods directly.

We counted main-document results even when the tab was still busy at the sampling deadline (three observations before and seven after). We repeated the baseline sequence for two slow sites with a longer wait because the original inspection attempts had returned the preceding observation. No public page showed four green cells.

### Network buffer measurements on 2026-12-16

We compared the standard build at `b9af96f` with the revised build on Windows using headless Chrome for Testing 159.0.8154.107. Each build ran twice with fresh profiles. Four monitored tabs each sent a 1 KiB test POST and then streamed 16 separate 4 MiB binary responses from a loopback HTTPS server. Each response used `Cache-Control: no-store`. The page counted bytes as it consumed the stream and discarded the chunks.

The table shows mean Windows private bytes in MiB, sampled two seconds after each stage. We used `SystemInfo.getProcessInfo` to select processes belonging to the test browser. The renderer columns are a subset of the Chrome totals.

| Measurement | Chrome before | Chrome after | Renderers before | Renderers after |
| --- | ---: | ---: | ---: | ---: |
| Before the binary transfers | 501.7 | 513.6 | 246.2 | 258.8 |
| After 128 MiB | 727.8 | 538.3 | 471.8 | 282.7 |
| After 256 MiB | 867.7 | 514.2 | 634.7 | 270.6 |
| After navigating all four tabs | 881.8 | 525.5 | 629.1 | 273.3 |

Renderer growth from baseline to 256 MiB averaged 388.5 MiB before and 11.8 MiB after. The original build started with one fewer renderer. Both builds had 11 renderers at the end of the transfers. These short measurements include other browser allocations and do not predict savings on arbitrary sites or long sessions.

Both builds received all 64 binary responses per run. Each tab counted 17 resources including the POST, kept the same four cells and path estimate, then reset the count on navigation. The POST event included the 1 KiB body with default settings and only indicated its presence with the revised settings.

### Navigation and popup checks on 2026-12-16

We used the standard builds in separate profiles on Windows with headless Chrome for Testing 159.0.8154.107. On a loopback HTTPS site, an attachment response, HTTP 204 and HTTP 205 each used to erase the result and lose the next resource request. After the fix, each kept the original observation time and counted the next request. The browser reported the attachment response and aborted the navigation. The test file did not finish saving. Stopping a slow load also kept the observation. A committed connection error cleared it.

A cookie-setting redirect back to the same URL changed from unknown to the same classical estimate as a direct response. A redirect that switched connections and leaf certificates on the same origin stayed unknown. With a 400 ms response delay, Fetch previously disabled at 216 ms, before the first certificate read at 414 ms. After the fix, reads started at 431 and 440 ms and Fetch disabled at 460 ms. In a separate test that delayed delivery of the certificate results by 350 ms, the favicon resumed about 216 ms after Chrome paused it. The conflicting connection left the certificate cell yellow.

In the Japanese and English popup pages, open details, help, focus and scroll position survived polling, a new resource and load completion. The Japanese baseline lost both open controls and keyboard focus on polling. On the local ML-DSA-44 test site, both explicit check modes showed four green cells with an estimated certificate path.

We repeated the four conditions on the same 20 public home pages as the earlier comparison below, using a fresh baseline from `220e273`. All 80 main responses per build returned HTTP 200. The number of pages with a certificate estimate stayed at 20 on initial navigation and at 20 for each of the two explicit checks. On a normal reload it fell from 19 to 18. Only one four-cell result changed. A direct network response became a service worker response with four unknowns. The baseline had also recorded an extra reload on that site's initial visit. The measurements do not isolate a code effect. Both builds yielded 53 path estimates. Server-key-only estimates fell from 26 to 25. Neither build showed four green cells on a public site.

### Public site comparison on 2026-12-16

We compared the previous and revised builds on the same 20 public home pages in dedicated profiles on Windows with headless Chrome for Testing 159.0.8154.107. The test read the extension's main document result and CDP navigation events. Each column below counts pages with a yellow certificate cell out of 20.

| Action | Before | After |
| --- | ---: | ---: |
| Open a new tab | 4 | 1 |
| Ordinary reload | 7 | 1 |
| Inspect with Auto-monitor on | 5 | 0 |
| Inspect with Auto-monitor off | 5 | 0 |

All remaining certificate cells were estimated red. Full path estimates went from 59 to 53 across 80 observations. The revised build also reported 25 classical server key estimates, including 9 with incomplete paths and 16 with overlapping cached responses. A new tab had a connection conflict and an ordinary reload used a service worker. Both remained unconfirmed. All 40 explicit checks in the revised build recorded the service worker bypass and its removal. Ordinary browsing triggered neither command.

One main document result was complete while the tab was still loading. We collected the missing follow-up inspection separately. These samples measure the evidence available to the extension. They do not establish which path Chrome validated or how often these results occur elsewhere.

### Explicit inspection and site icons on 2026-12-16

Chrome for Testing 159.0.8154.107 on Windows loaded the standard build in a dedicated profile against the local ML-DSA-44 HTTPS fixture. We used the Japanese popup in both switch positions and repeated the same inspection through the popup message handler. With no injected delay, all 12 automatic and 12 one-time inspections showed four green cells with an **Estimated** path. Two ordinary browser reloads never enabled Fetch. The debugger remained attached with Auto-monitor on and disconnected after each one-time inspection.

For timing tests, we delayed delivery of real certificate command results to the extension. With a 50 ms delay all five inspections in each switch position still showed four green cells. With a 350 ms delay, both inspections released the favicon on the timer and left the certificate cell unknown due to a connection conflict. The timer fired about 203 and 208 ms after enabling Fetch. Across the 38 loads, all 76 certificate lookups matched the fixture DERs, all site icon responses returned HTTP 200 and no Fetch command failed. These results cover one controlled origin.

### Certificate capture timing on 2026-12-16

On Windows, Chrome for Testing 159.0.8154.107 reloaded a loopback TLS 1.3 page served by OpenSSL. We recorded permission checks, CDP events and certificate command completions in a dedicated profile for each build. The test compared every lookup with the two DER certificates served by its local fixture. All 48 reads per build matched. The extension did not have the fixture data.

| Explicit reloads with an estimated green certificate cell | Before | After |
| --- | --- | --- |
| Auto-monitor on | 5/12 | 12/12 |
| Auto-monitor off | 8/12 | 10/12 |

In every unconfirmed case a response for `/favicon.ico` arrived on a different connection to the same origin before both lookups finished. Checking permission before reload reduced these conflicts from 11 to 2. The remaining two results stayed unknown under the original matching rules. These timings depend on scheduling and do not predict success rates on other sites.

### Initial navigation and shared button on 2026-12-16

We compared CDP events with the extension's results in Chrome for Testing 159.0.8154.107 using a dedicated profile and a loopback HTTPS server. An immediate new-tab load finished before the monitor captured a response. The popup reported the late start. With a 1.2-second delay, the monitor missed the request start but received the main response before commit. The previous build discarded it. The updated build matched it and showed four green cells, including an estimated certificate path. An already attached tab also showed four green cells. These observations do not establish a capture rate for public sites.

The Japanese popup showed one inspection button with the switch in either position. Both triggered `reloadBypassingCache`. Monitoring stayed attached when enabled and disconnected after a one-time check. Across two runs, each setting produced four green cells once and an unknown certificate cell once. In the second run the automatic check reported a connection ID conflict. The first run did not record the cause of the one-time check's unknown cell.

### Reload behavior on 2026-12-16

We compared the same two public home pages in both modes on Windows with Chrome for Testing 159.0.8154.107. Before the fix, reloading immediately after switching back to Automatic missed the main response on both sites. After the fix, both responses had an observation time. The note.com reload provided network evidence. Google News returned a service worker response, which can [inherit the script’s TLS information](https://github.com/chromium/chromium/blob/159.0.8154.107/content/browser/service_worker/service_worker_main_resource_loader.cc#L1313-L1319). The four cells stayed yellow for that response.

Both new tabs initially loaded before attachment. In Automatic, the explicit reload button recovered network evidence on both sites and also after the Google News service worker response. The four cells agreed with On demand for each site. The popup updated and the debugger remained attached in Automatic. Results can vary across visits.

### Four green cells on 2026-12-16

On Windows, Chrome for Testing 159.0.8154.107 loaded the standard build in a fresh profile with a test root scoped to the local fixture. OpenSSL 3.6.0 served TLS 1.3 on loopback. We used no certificate validation override. Automatic and on-demand inspections both showed four green cells for `X25519MLKEM768`, `ML-DSA-44` in the handshake and the two-certificate chain, and `AES_256_GCM`. Chrome’s verified leaf and root in the test NetLog and the independent CDP capture matched both fixture DERs. Only the test harness had that independent evidence. The extension correctly labeled the chain **Estimated** and kept authentication and the overall verdict incomplete.

The Japanese popup displayed all four explanations. The debugger was attached in automatic mode and detached while idle and after the on-demand check. Navigation cleared the result. The browser log contained no restricted `securityInfo` registration errors.

### Live post-quantum MTC connection on 2026-12-19

Temporary Windows profiles ran a development build after 0.1.0 in Chrome for Testing 159.0.8154.107. `VerifyMTCs` and `TestRootStore` were enabled, and HTTPS host access was granted in the test copy’s manifest. Chrome for Testing did not download the current PKI Metadata component, so we copied version 1868 from a temporary profile of Chrome 159.0.8154.113. These are experimental trust settings.

| Site | Observed connection | Toolbar cells |
| --- | --- | --- |
| [NAVER Cloud test site](https://mtc-test.automation.navercloudtrust.com:4443/) | TLS 1.3, `X25519MLKEM768`, AES-128-GCM and an ML-DSA-44 handshake. ML-DSA-44 server key, no inclusion nodes, two cosignatures | Four green, certificate marked **Estimated** |
| [TrustAsia demo](https://mtcdemo.trustasia.cn/) | TLS 1.3, `X25519MLKEM768`, AES-128-GCM and an ECDSA P-256 handshake. EC server key, three cosignatures | Top row green, bottom row red |

On the NAVER site the extension verified the CA signature and TrustAsia’s mirror signature. Server authentication and the overall verdict stayed incomplete. The English and Japanese popups both gave the basis for the estimate.

Automated tests cover certificates from the NAVER and DigiCert test sites, including a seven-node inclusion proof, and synthetic certificates with altered contents, signatures or signers. The landmark-relative case used synthetic certificates only. A separate probe found no ML-DSA support in Web Crypto in Chrome 144. Default trust settings and publicly trusted MTCs remain untested.

### Live MTC connection on 2026-12-16

Two isolated Windows profiles ran the final build in Chrome for Testing 159.0.8154.107 with `VerifyMTCs` and `TestRootStore` enabled. These are experimental trust settings. The Japanese profile also enabled `WebRequestSecurityInfo`. The English profile relied on the CDP leaf. Both connections to [TrustAsia’s public demo](https://mtcdemo.trustasia.cn/) used HTTP/1.1 over TLS 1.3 with `X25519MLKEM768`, ECDSA P-256 SHA-256 and AES-128-GCM. Each MTC contained zero inclusion nodes and three cosignatures.

| Signer ID | Chrome’s decision in both captures |
| --- | --- |
| `44494.3.1.4` | Valid CA signature |
| `44494.3.2.1` | Valid additional signature from the same operator as the CA |
| `66252.128.0` | Valid signature from the independent mirror that satisfied policy |

The extension’s tracing session did not expose the decision. We recorded real traffic with `--log-net-log`. For the file input test we packaged complete events from each still-open log as JSON in memory. Both reports agreed with the parser results from the corresponding complete files after Chrome exited. The manual `chrome://net-export/` file dialog, default trust settings, HTTP/2 and QUIC were outside this MTC test.

A subsequent run with the revised policy and the standard build identified the classical EC leaf as an estimate. The English report showed a valid CA signature and qualifying independent mirror.

### Post-quantum authentication and alternate paths (earlier policy)

- **Local private PKI.** Both the root and server certificate used ML-DSA-44. The two certificates Chrome showed for the page matched the test DER. With TLS 1.3, `X25519MLKEM768`, `ML-DSA-44` (`0x0904`), and `AES_256_GCM`, the top row was green/green and the bottom row yellow/green. The popup showed an attribute estimate by default and a high-confidence estimate with `WebRequestSecurityInfo` enabled. Both estimates indicated post-quantum algorithms. Authentication and overall results stayed yellow. This test used conventional X.509 certificates in a private environment.
- **Different chains at one origin.** After each main document capture, three resources used another chain. The test switched in both directions between two different leaves and between two paths with the same leaf and different intermediates. In all four cases, both early captures matched the main path reported by `Security.visibleSecurityStateChanged` in a separate test CDP session. A later lookup returned a different path in two cases. The extension retained the original result in all four. This experiment did not measure races during the two captures.
- **Public sites.** Before the two estimate labels were introduced, example.com, www.wikipedia.org, and badssl.com each yielded four certificates and a classical path estimate. All three certificate cells were yellow. In a separate profile with `WebRequestSecurityInfo` enabled, Wikipedia's leaf fingerprint matched and the response-specific EC key turned the certificate cell red.

### Initial TLS and monitoring tests

| Site | Observed algorithms and transport | Overall |
| --- | --- | --- |
| www.wikipedia.org | TLS 1.3, h2, X25519MLKEM768, ECDSA P-256 SHA-256 (`0x0403`), AES_128_GCM | Red |
| www.cloudflare.com and www.iana.org | h3, X25519MLKEM768, `0x0403`, AES_128_GCM | Red |
| developer.chrome.com and csrc.nist.gov | h2, X25519MLKEM768, `0x0403`, AES_128_GCM | Red |
| badssl.com | TLS 1.2, P-256, RSA PKCS#1 SHA-512 (`0x0601`), AES_128_GCM | Red |

Chrome's [diagnostic](https://chromium.googlesource.com/chromium/src/+/25e6f1fd89b7cd0285e6b529ddc356055d711781/extensions/browser/api/web_request/web_request_api_constants.cc) indicated that `securityInfo` was restricted under the default settings. Wikipedia's four CDP certificates showed EC keys and ECDSA SHA-384 signatures. The experimental profile exposed a single 1,635-byte DER leaf via `webRequest`. Its key and signature matched those observations. Neither configuration established the full path through the extension.

- **Icons and languages.** All 324 grid images matched the expected dimensions and colors across 81 combinations at 16, 32, 48, and 128 px. The welcome page, popup, details, and tab titles were exercised in English and Japanese. French Chrome displayed English when stopped. In the previous layout, with the signature at top right and the cipher at bottom right, Wikipedia and example.com showed green/red over yellow/green. badssl.com showed red/red over yellow/green.
- **Navigation.** An early test exposed a race where `webNavigation` discarded a pending CDP loader. The fix preserves it and reapplies the icon at commit. Local HTTP changed from yellow on a missed response to the red padlock after reload. Same-document navigation preserved the result. A redirect, final document, and separate frame remained distinct. Cached, unobserved history, and service worker responses stayed yellow.
- **Monitoring.** Eight tabs were attached. Stopping cleared the indicators, and resuming showed yellow pending new evidence. After another stop and browser restart, the extension stayed disabled and did not attach to new tabs.

[Installation](installation.md) · [Usage](usage.md) · [Architecture](architecture.md) · [Frequently asked questions](faq.md)
