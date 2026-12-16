# pqc monitor

**English** · [日本語](README.ja.md)

pqc monitor is a Manifest V3 extension for desktop Chrome. It shows which parts of the TLS connection that delivered the current page use post-quantum cryptography. It reads Chrome's observations locally, without opening a second connection to the site.

## Read the toolbar icon

Each cell answers a different question about the main document. Hover over the icon to read the four results, or open the popup to see algorithm names and the time of the observation.

| Position | Left | Right |
| --- | --- | --- |
| Top | Key exchange | Handshake signature |
| Bottom | Certificate chain | Symmetric encryption |

A **green check** means the algorithm meets the criterion for that cell. A **yellow dot** means the result is unconfirmed or provisional. A **red bar** means the observed method falls short of the criterion.

For example, Chrome reported `X25519MLKEM768`, ECDSA, and AES-128-GCM on a test page. The top row showed green and red. The bottom row showed yellow and green because the extension could not confirm the certificate path.

**Why the certificate cell stays yellow even with a post-quantum estimate.** Chrome can return certificates for an origin without identifying the connection they came from. The popup shows a matching path as an estimate. The current APIs cannot establish the full verified path for the main response, so an all-green result is unavailable on live connections.

## Install from source

Use desktop Chrome 144 or later, Node.js 24 or later, and npm. From the repository root, run the following commands.

```sh
npm ci
npm run build
```

Open `chrome://extensions/`, enable **Developer mode**, select **Load unpacked**, and choose `dist/`. Pin **pqc monitor** and reload an HTTPS page.

Monitoring starts in regular windows. Chrome shows a debugging banner while the extension is attached. Select **Stop monitoring** in the popup to disconnect from all tabs. Chrome's UI language determines the display language. Japanese uses Japanese text and all other languages use English.

## Documentation

English is the authoritative version. Each guide links to its Japanese translation.

| Guide | What it covers |
| --- | --- |
| [Installation](docs/en/installation.md) | Build, permissions, updates, and removal |
| [Usage](docs/en/usage.md) | Icon states, certificate evidence, and controls |
| [Architecture](docs/en/architecture.md) | Event matching, assessment rules, Chrome 159 observations, and test coverage |
| [FAQ](docs/en/faq.md) | Missing data, certificate estimates, and troubleshooting |

## Project

[Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security policy](SECURITY.md) · [Code of conduct](CODE_OF_CONDUCT.md)

[MIT License](LICENSE) © 2026 shiromatz
