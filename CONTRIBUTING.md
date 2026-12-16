# Contributing to pqc monitor

## Report a problem

Search [existing issues](https://github.com/shiromatz/pqc-monitor/issues) first. For an ordinary bug, include the extension version or commit, Chrome version and channel, operating system, steps to reproduce, and expected and actual results. For an assessment issue, identify the cell and copy the algorithm label if safe to share.

Use a public example or a local test case. Omit personal browsing history, private hostnames, query strings, cookies, credentials, profiles, and private keys. Follow the [security policy](SECURITY.md) for suspected vulnerabilities and the [code of conduct](CODE_OF_CONDUCT.md) in all discussions.

## Develop and test

Use a development branch based on `main`. Install Node.js 24 or later and npm. From the repository root, run the project checks and build the extension.

```sh
npm ci
npm run typecheck
npm test
npm run build
```

Load [the unpacked build](docs/en/installation.md) in a dedicated Chrome profile. The build replaces `dist/`. Edit source files in `src/` and `public/`. Keep generated builds, local handoff notes, browser data, and private keys out of commits.

## Propose a change

- Explain which observation or user action changes. For a new algorithm mapping, cite the specification and distinguish the TLS signature scheme from certificate algorithms.
- Describe automated tests and actual Chrome observations separately. For browser results, include the version, relevant flags, and what you compared. Label simulations and untested cases.
- Keep the English and Japanese messages aligned in `public/_locales/`. Use English as the source for [the README](README.md) and [the guides](docs/en/usage.md). Update the corresponding [Japanese README](README.ja.md) and [guides](docs/ja/usage.md) when their content changes.
- Open a focused pull request against `main`. Include the verification results and any remaining limitations.
