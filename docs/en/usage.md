# Usage

[pqc monitor](../../README.md) · **English** · [日本語](../ja/usage.md)

## Inspect a page

Open an HTTPS page in a regular window. Hover over the pinned **pqc monitor** icon for a text summary. Click it to see the origin, the time of the main response, and the algorithms Chrome reported. Expand **Assessment details** to see why each cell received its result.

The toolbar and popup use the same layout. Each of the four cells has three possible states, giving 81 combinations.

| Cell | What it describes | Example that meets the criterion |
| --- | --- | --- |
| Top left | Key exchange for establishing shared keys | `X25519MLKEM768` |
| Top right | Server signature on the TLS handshake | `ML-DSA-44` |
| Bottom left | Server key and signatures along the verified certificate path | A verified, response-specific path with post-quantum keys and signatures |
| Bottom right | Symmetric encryption for application data | `AES_128_GCM` |

### Interpret the symbols

| Symbol | Meaning |
| --- | --- |
| Green check | The observed method meets the criterion for this cell. |
| Yellow dot | Information is missing, ambiguous, or provisional. |
| Red bar | A classical public-key algorithm, weak cipher, or other failing condition was observed. |
| Red open padlock | The page arrived over unencrypted HTTP. |
| Red shield with an exclamation mark | Chrome reported a serious connection security issue. |
| Gray logo | Monitoring is off or the tab is outside the extension's scope. |

A red bar alone does not mean the certificate is invalid or someone can decrypt the traffic today. Key exchange affects whether recorded traffic could be decrypted in the future. Server authentication affects resistance to impersonation.

During navigation, or when the monitor lacks a network observation, all four cells are yellow. A cached or service worker response may have earlier TLS details. Expand **Details from the earlier response** to read them.

## Read an example

In a private test setup, Chrome negotiated `X25519MLKEM768`, `ML-DSA-44`, and `AES_256_GCM`. The popup showed the following results.

| | Left | Right |
| --- | --- | --- |
| Top | Green · Hybrid | Green · Post-quantum |
| Bottom | Yellow · Unconfirmed | Green · Strong |

The certificate section showed **High-confidence estimate · Post-quantum**. The extension could match the certificate data but could not prove which path Chrome verified for that response. The handshake cell identifies the signature algorithm. The popup shows the TLS specification's publication status separately.

**Server authentication** combines the handshake and verified certificate path. Green also requires a published TLS specification. The overall result stays incomplete if required evidence is missing, unless a known failure makes it red.

## Compare certificate evidence

- **Matched certificates** come from a matching HTTPS response. A classical server public key is sufficient to turn the certificate cell red.
- **High-confidence path estimate** means the ordered certificates agreed at two points during navigation and matched the response details.
- **Reference certificates** may belong to another connection. Expand the section to see why the comparison was inconclusive.

Estimates and reference certificates never change the toolbar, authentication, or overall result.

## Inspect other responses

Expand **Other observed traffic** for redirects, frames, and resources. Responses are grouped by origin, role, algorithms, and assessment. The count measures responses. Several responses can share one TLS connection. These groups do not change the main icon. Reopen the popup to refresh the snapshot.

## Control monitoring and language

**Stop monitoring** detaches the extension from all tabs. If Chrome sends `canceled_by_user` when the debugging banner is dismissed, monitoring also stops. Select **Resume monitoring** and reload the page to capture a new response. The extension never reloads an existing tab automatically.

The interface follows [Chrome's UI language](https://developer.chrome.com/docs/extensions/reference/api/i18n). Japanese locales use Japanese. Other locales use English. Restart Chrome if prompted after a language change.

[Installation](installation.md) · [Architecture and verification](architecture.md) · [Frequently asked questions](faq.md)
