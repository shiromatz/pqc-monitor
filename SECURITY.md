# Security policy

[日本語の非公開報告手順](docs/ja/faq.md#脆弱性の非公開報告)

## Report a vulnerability privately

**Keep vulnerability details out of public issues, pull requests, and comments.** This includes reproduction steps, affected sites, browser traces, and screenshots.

1. Sign in to GitHub and use [Report a vulnerability](https://github.com/shiromatz/pqc-monitor/security/advisories/new) to send a private report.
2. If the form is unavailable, [open an issue](https://github.com/shiromatz/pqc-monitor/issues/new) asking only for a private security contact. A suitable message is “How can I contact the maintainer privately about a security concern?”
3. Wait for a private channel before sharing details. Include the affected version or commit, Chrome version, operating system, impact, and a minimal reproduction using test data.

Never send real credentials, private keys, or a browser profile. Replace any sensitive origin, URL, or account identifier with a test value. See [GitHub's reporting guidance](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability).

## What to report

Examples include exposing browsing data, attaching to excluded tabs, continuing to monitor after a stop request, or presenting unverified certificate evidence as a verified path. If sensitive data may be involved, stop monitoring and disable the extension while investigating.

A yellow certificate cell can be expected even when Chrome accepts a connection. See the [assessment rules](docs/en/architecture.md) and [FAQ](docs/en/faq.md) for known limitations.
