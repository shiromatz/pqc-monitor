# Installation

[PQC monitor](../../README.md) · **English** · [日本語](../ja/installation.md)

## Requirements

- Desktop Chrome 144 or later. The [manifest](../../public/manifest.json) sets 144 as the minimum based on Chrome's documentation for [webRequest.SecurityInfo](https://developer.chrome.com/docs/extensions/reference/api/webRequest#type-SecurityInfo). Availability depends on the Chrome build and settings. On Windows, we tested startup and a basic TLS assessment in Chrome for Testing 144.0.7559.133 and ran the full [browser suite](measurements.md#chrome-integration-tests) in 159.0.8154.107.
- Node.js 24 or later and npm to build from source. If you already have a trusted build, skip to the Chrome steps.

## Installing from the store

When the Chrome Web Store version is available, check the publisher, the permissions below and the [privacy policy](../../PRIVACY.md) before installing. Choose a mode on the first screen. Monitoring stays off until you agree. Pin the icon from the Extensions menu and follow the [usage guide](usage.md). Only source installations require Node.js, Developer mode and the build and loading steps below.

## Build the extension

From a local checkout of [PQC monitor](https://github.com/shiromatz/pqc-monitor), run these commands in the directory containing `package.json`.

```sh
npm ci
npm run build
```

The build replaces `dist/`, copies the extension files, generates the toolbar icons, and bundles the background worker and popup. The result includes `dist/manifest.json`. Keep this directory in place while Chrome uses it. It also includes the project `LICENSE` and `THIRD_PARTY_NOTICES.txt`.

## Review permissions

Agree to one-time checks or start automatic monitoring in regular windows. You can close the screen and decide later. Chrome displays a debugging banner while the extension is attached. The `debugger` permission grants broad access to tabs. Review the [monitoring code](../../src/monitor.ts) before loading an unfamiliar build.

| Permission | How PQC monitor uses it |
| --- | --- |
| `debugger` | Observe network and navigation events, attach to supported child targets and request certificate data. During explicit HTTPS checks it can temporarily bypass the site's service worker and briefly pause a site icon request. |
| `tabs` | Identify eligible existing and new tabs and the active tab for the popup. |
| `webNavigation` | Track top-level navigation, committed document IDs, and load failures. |
| `https://*/*` (optional) | Check access to the HTTPS host before a certificate lookup and before bypassing a service worker or briefly pausing a favicon request during an explicit check. |
| `storage` | Save consent and monitoring preferences locally. Keep debugger state, retry times, one-time and disconnected assessments, and up to three recent document summaries per tab in session storage. |
| `alarms` | Wake the worker once to retry after the rate limit expires. |

The extension analyzes traffic locally. It has no telemetry, remote analysis service, or remote code. See [data handling](architecture.md#data-handling) for retention limits.

The standard build does not request `webRequest`. Optional HTTPS access controls certificate lookups and the two reload aids. The debugger can still report other TLS information. You can revoke optional grants from **Optional HTTPS checks** or withdraw consent to end all checks and clear settings.

## Load in Chrome

1. Open `chrome://extensions/` and turn on **Developer mode**.
2. Select **Load unpacked** and choose the **`dist/` directory** containing the built manifest.
3. Read the disclosure and choose one-time checks or automatic monitoring. Open Chrome's Extensions menu and pin **PQC monitor**.
4. Open an ordinary HTTPS page. For one-time checks, press **Reload and inspect without cache**. If the first response arrived before monitoring started, reload the page once. The popup shows the origin and observation time when a response is available.

The standard installation requires no experimental flags. For a separate test environment, use a dedicated Chrome profile. The default build skips the restricted `securityInfo` registration. Only for a test browser that already has `WebRequestSecurityInfo` enabled, use `npm run build -- --security-info`. Run `npm run build` again to restore the standard build, then reload the extension.

## Update or remove

After updating the source, run the build commands again. On `chrome://extensions/`, select the extension's reload button, then reload the page you want to inspect.

To pause across tabs, select **Stop monitoring** in the popup. The preference survives a browser restart. To uninstall, select **Remove** on the extension's card in `chrome://extensions/`.

[Usage](usage.md) · [Architecture](architecture.md) · [Measurements and test coverage](measurements.md) · [Frequently asked questions](faq.md)
