# Installation

[PQC monitor](../../README.md) · **English** · [日本語](../ja/installation.md)

## Requirements

- Desktop Chrome 144 or later. On Windows, we tested startup and a basic TLS assessment in Chrome for Testing 144.0.7559.133 and ran the full [browser suite](measurements.md#chrome-integration-tests) in 159.0.8154.107. The details Chrome supplies depend on its build and settings.
- Node.js 24 or later and npm, only to build from source.

## Installing from the store

1. Review the permissions below and the [privacy policy](../../PRIVACY.md).
2. Open [PQC monitor in the Chrome Web Store](https://chromewebstore.google.com/detail/pqc-monitor/fimbdegjehkkgfhkmemnjhkmhofncbkp), check that the publisher is **shiromatz**, and select **Add to Chrome**.
3. Choose a mode on the first screen. Monitoring stays off until you agree.
4. Pin the icon from the Extensions menu and follow the [usage guide](usage.md).

The build and loading steps below are only for source installations.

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
| `https://*/*` (optional) | Estimate certificates for the HTTPS hosts you allow. During an explicit check, this access also permits bypassing a service worker and briefly pausing a favicon request. |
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
