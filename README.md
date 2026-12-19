# PQC monitor

**English** · [日本語](README.ja.md)

See whether the connection that delivered the current page uses post-quantum cryptography (PQC). PQC monitor is an extension for desktop Chrome that shows four checks in the toolbar and explains each result in a popup.

It analyzes the TLS details Chrome observed, without opening a second connection to the site. It sends no browsing logs or results to the developer.

**[Install from the Chrome Web Store](https://chromewebstore.google.com/detail/pqc-monitor/fimbdegjehkkgfhkmemnjhkmhofncbkp)** · [Usage](docs/en/usage.md) · [FAQ](docs/en/faq.md) · [Privacy policy](PRIVACY.md)

**Before you install**

- Monitoring stays off until you agree to one-time checks or **Auto-monitor**. Auto-monitor includes eligible background tabs.
- Chrome shows a debugging banner while the extension is connected to a tab.
- The extension processes URLs (including query strings), timing, TLS and certificate information on your device. See the [permissions](docs/en/installation.md#review-permissions).

## Read the toolbar icon

The icon has four cells. Each one answers a different question about the connection that delivered the main page.

| Position | Left | Right |
| --- | --- | --- |
| Top · Confidentiality | Key exchange | Symmetric encryption |
| Bottom · Server authentication | Certificate chain | Handshake signature |

| Mark | Meaning |
| --- | --- |
| Green check | The method meets the criterion for this cell. |
| Yellow dot | The result is unconfirmed or provisional. |
| Red bar | The method is a classical public-key method or a symmetric cipher that does not meet the encryption criteria. |

Hover over the icon to read the four results. Click it to see the algorithm names, the observation time and the reasons. Plain HTTP, Chrome security warnings and inactive tabs have [separate icons](docs/en/usage.md#interpret-the-symbols).

**Red does not mean the site is broken.** **Some methods are not post-quantum** describes the algorithms used on this connection. The site may also support other methods.

**Four green checks do not confirm everything.** The observed algorithms meet the four criteria, but the certificate result is **Estimated**. The standard build cannot identify the exact certificate path Chrome verified, so the separate server authentication and overall verdicts stay incomplete. See [how paths are estimated](docs/en/architecture.md#origin-based-estimate).

The icon does not cover other traffic or guarantee the safety of the entire site. See [what the result covers](docs/en/faq.md#does-the-result-cover-the-entire-website).

## Check your first page

1. Install the extension and pin **PQC monitor** from Chrome's Extensions menu.
2. On the first screen, choose one-time checks or automatic monitoring. **Not now** leaves monitoring off.
3. Open an HTTPS page and click the icon. For a one-time check, save any edits and select **Reload and inspect without cache**.
4. To get a certificate estimate, expand **Optional HTTPS checks**, allow this host or all HTTPS sites, and inspect again.

**Stop monitoring** pauses all checks. **Withdraw consent** also clears your choice and the optional site access. The [usage guide](docs/en/usage.md) explains each control.

## Install from source

You need desktop Chrome 144 or later, Node.js 24 or later, and npm. From the repository root, run the following commands.

```sh
npm ci
npm run build
```

Open `chrome://extensions/`, enable **Developer mode**, select **Load unpacked**, and choose `dist/`. See [Installation](docs/en/installation.md) for permissions, updates and removal.

## Documentation

English is the authoritative version. Each guide links to its Japanese translation.

| Guide | What it covers |
| --- | --- |
| [Installation](docs/en/installation.md) | Store and source installation, permissions, updates, and removal |
| [Usage](docs/en/usage.md) | Icon states, certificate evidence, and controls |
| [FAQ](docs/en/faq.md) | Missing data, certificate estimates, and troubleshooting |
| [Architecture](docs/en/architecture.md) | Event matching, assessment rules, and [data handling](docs/en/architecture.md#data-handling) |
| [Measurements and test coverage](docs/en/measurements.md) | Chrome 144 and 159 results, past measurements, and remaining gaps |

For sites that use experimental Merkle Tree Certificates (MTCs), see [MTC recognition](docs/en/architecture.md#merkle-tree-certificates) and the [local NetLog report](docs/en/usage.md#netlog).

## Support

For questions, bug reports and feature requests, search [GitHub Issues](https://github.com/shiromatz/pqc-monitor/issues) or open an issue in English or Japanese. Posting requires a GitHub account. We do not provide individual support by email.

Issues are public. Keep browsing history, raw network logs and credentials out of posts. Follow the [security policy](SECURITY.md) to report a suspected vulnerability privately.

## Project

[Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security policy](SECURITY.md) · [Code of conduct](CODE_OF_CONDUCT.md)

[MIT License](LICENSE) © 2026 shiromatz
