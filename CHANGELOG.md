# Changelog

## Unreleased

The manifest and package currently use version `0.1.0`.

### Added

- Monitor the main document in each eligible Chrome tab. Inspect redirects, frames, and other responses separately.
- Show key exchange, handshake signature, certificate chain, and symmetric encryption in a four-cell toolbar icon and popup.
- Show the interface in Japanese for Japanese Chrome users and in English for other UI languages.
- Provide English and Japanese guides for installation, use, architecture, and troubleshooting.
- Adopt the [MIT License](LICENSE).

### Changed

- Display ML-DSA and SLH-DSA as post-quantum handshake signatures. Show the publication status of the TLS specification separately.
- Capture the certificate chain when the main response arrives and when navigation commits. The popup now shows a high-confidence estimate when both captures and the response metadata agree. Estimates do not change the verdict.

### Fixed

- Preserve the pending document when Chrome reports navigation events in a different order.
- Keep later requests to the same origin from replacing the main document's certificate estimate.
