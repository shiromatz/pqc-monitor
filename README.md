# PQC monitor

**English** · [日本語](README.ja.md)

PQC monitor is a Manifest V3 extension for desktop Chrome. It shows which parts of the TLS connection that delivered the current page use post-quantum cryptography. It reads Chrome's observations locally, without opening a second connection to the site.

**Before you install.** Choose one-time checks or **Auto-monitor** before monitoring begins. Auto-monitor covers eligible background tabs as well. The extension processes URLs (including query strings), timing, TLS and certificate information locally. Chrome shows a debugging banner while connected. Review the [permissions](docs/en/installation.md#review-permissions) and [privacy policy](PRIVACY.md).

The icon covers the connection that delivered the main page. Other traffic appears separately. The icon cannot guarantee the safety of the entire site. See [what the result covers](docs/en/faq.md#does-the-result-cover-the-entire-website).

## Read the toolbar icon

Each cell answers a different question about the main document. Hover over the icon to read the four results, or open the popup to see algorithm names and the time of the observation.

| Position | Left | Right |
| --- | --- | --- |
| Top · Confidentiality | Key exchange | Symmetric encryption |
| Bottom · Server authentication | Certificate chain | Handshake signature |

A **green check** means the algorithm meets the criterion for that cell. A **yellow dot** means the result is unconfirmed or provisional. A **red bar** indicates a classical public-key method or a symmetric cipher that does not meet the encryption criteria.

**Some methods are not post-quantum** describes the algorithms used on this connection. The site may also support other methods. A separate shield icon indicates a Chrome security warning.

In a private TLS 1.3 test on Chrome 159, all four cells turned green with `X25519MLKEM768`, `ML-DSA-44` for the handshake and certificate chain, and `AES_256_GCM`.

**What four green checks mean.** The observed algorithms meet the four criteria. When two consistent certificate captures pass the [path checks](docs/en/architecture.md#origin-based-estimate), the tooltip and popup label the result **Estimated**. Chrome validates the connection. The extension keeps the server authentication and overall verdicts incomplete when it cannot confirm the exact verified path.

PQC monitor recognizes [Merkle Tree Certificate (MTC) proof formats](docs/en/architecture.md#merkle-tree-certificates). The popup shows the proof structure separately from the server key and the TLS handshake signature. Recognizing an MTC alone cannot turn the certificate cell green. On supported connections, [open a local NetLog report](docs/en/usage.md#netlog) to see which cosigner met Chrome’s independent mirror requirement.

When a root is missing or several connections share certificate attributes, the monitor can still flag a classical server key in red. The popup distinguishes this **Estimated server key** from a path estimate and explains why a certificate check stays yellow.

## Install from source

Use desktop Chrome 144 or later, Node.js 24 or later, and npm. From the repository root, run the following commands.

```sh
npm ci
npm run build
```

Open `chrome://extensions/`, enable **Developer mode**, select **Load unpacked**, and choose `dist/`. Pin **PQC monitor** and reload an HTTPS page.

Choose a mode on the welcome page or from the toolbar. **Not now** leaves monitoring off. For certificate estimates, expand **Optional HTTPS checks**, allow this host or all HTTPS sites, and inspect again. Save edits before **Reload and inspect without cache**. **Stop monitoring** pauses checks. **Withdraw consent** also removes the choice and optional site grants.

After a one-time check, the four results remain available for that document even if Chrome stops the extension worker. See [data handling](docs/en/architecture.md#data-handling) for what the session summary contains and when it is cleared.

## Documentation

English is the authoritative version. Each guide links to its Japanese translation.

| Guide | What it covers |
| --- | --- |
| [Installation](docs/en/installation.md) | Build, permissions, updates, and removal |
| [Usage](docs/en/usage.md) | Icon states, certificate evidence, and controls |
| [Architecture](docs/en/architecture.md) | Event matching, assessment rules, and data handling |
| [Measurements and test coverage](docs/en/measurements.md) | Chrome 144 and 159 results, past measurements, and remaining gaps |
| [FAQ](docs/en/faq.md) | Missing data, certificate estimates, and troubleshooting |

## Support

For questions, bug reports and feature requests, search [GitHub Issues](https://github.com/shiromatz/pqc-monitor/issues) or open an issue in English or Japanese. Posting requires a GitHub account. We do not provide individual support by email.

Issues are public. Keep browsing history, raw network logs and credentials out of posts. Follow the [security policy](SECURITY.md) to report a suspected vulnerability privately.

## Project

[Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security policy](SECURITY.md) · [Code of conduct](CODE_OF_CONDUCT.md)

[MIT License](LICENSE) © 2026 shiromatz
