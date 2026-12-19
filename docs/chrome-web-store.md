# PQC monitor · Chrome Web Store

[English publication guide](en/publication.md) · [公開ガイド](ja/publication.md) · [Privacy](../PRIVACY.md) · [プライバシー](../PRIVACY.ja.md)

**0.2.0 · Standard build · 通常版**

English is the source. Copy only the text inside the relevant block. The publisher must review the privacy choices and certifications.

英語が正本です。日本語は掲載原稿または担当者向けの対訳です。転記するのは該当する枠の中だけです。申告の選択・宣誓は[公開前の確認事項](ja/publication.md)を読んでから行ってください。

## Manifest metadata · パッケージから反映

| Field | English | 日本語 |
| --- | --- | --- |
| Name | PQC monitor | PQC monitor |
| Summary | Check the post-quantum readiness of TLS connections on demand or across regular tabs. Analysis stays in Chrome. | ページの TLS 通信の耐量子対応を、単発検査または通常タブの常時監視で確認できます。解析は Chrome 内で行います。 |

[Manifest](../public/manifest.json) → [en](../public/_locales/en/messages.json) / [ja](../public/_locales/ja/messages.json) · `appName`, `description`. Keep these values for this build. The detailed description clarifies the scope of certificate estimates.

この版では上記を維持し、証明書の推定範囲は詳細説明で補います。

## Field lengths · 文字数

Counts include spaces and internal LF line breaks, excluding the final newline. Limits come from the [field references](en/publication.md#sources). Verify counters in the live form.

空白と本文中の改行（LF）を含め、末尾の改行を除きました。上限は[公式資料と画面例](ja/publication.md#参照資料)に基づきます。転記時に現行画面でも確認してください。

| Field | English | 日本語 | Limit · 上限 |
| --- | ---: | ---: | ---: |
| Name | 11 | 11 | 75 |
| Summary | 111 | 61 | 132 |
| Store listing · Description | 3586 | 1777 | 16,000 |
| Single purpose | 195 | 86 | 1,000 |
| debugger | 741 | 375 | 1,000 |
| tabs | 421 | 169 | 1,000 |
| webNavigation | 342 | 131 | 1,000 |
| storage | 424 | 187 | 1,000 |
| alarms | 293 | 120 | 1,000 |
| Host permissions | 467 | 210 | 1,000 |
| Test instructions | 445 | 275 | 500 |
| Remote code · optional explanation | 238 | 127 | 1,000 |
| Data use · supporting text | 383 | 160 | — |
| Credentials · Username / Password | 0 / 0 | 0 / 0 | 100 / 100 |

## URLs · リンク

| Field | Value | Status · 状態 |
| --- | --- | --- |
| Homepage URL | https://github.com/shiromatz/pqc-monitor | Proposed · 候補 |
| Support URL | https://github.com/shiromatz/pqc-monitor/issues | GitHub Issues · 通常の問い合わせ |
| Privacy policy URL | https://github.com/shiromatz/pqc-monitor/blob/main/PRIVACY.md | Check signed out before submission · 申請前に未ログインで確認 |
| Official URL | — | Leave empty unless verified · 所有確認済みの候補がなければ空欄 |

## Copy · 転記用原稿

### Store listing · Description · 掲載情報の詳細説明

Enter once per locale. · 言語を切り替えて各欄に入力します。

**English**

```text
See at a glance whether the page you are viewing uses post-quantum cryptography. PQC monitor turns the TLS details Chrome observed for the page into four checks: key exchange, symmetric encryption, certificate chain and handshake signature. Each check shows a color, the algorithm name and the reason for the result.

Monitoring stays off until you agree to one-time checks or automatic monitoring. One-time checks inspect a selected tab on request. Auto-monitor covers eligible HTTP and HTTPS tabs in regular windows, including background tabs. The extension matches pages to responses using full URLs including queries, navigation times, resource requests, connection details and certificates in Chrome. It sends no browsing logs or results to the developer.

Pin the icon and open an HTTPS page. Click the icon for the origin, observation time and algorithm names. Select a check marked ? for an explanation. Other observed traffic lists some redirects, frames and resources separately. These do not change the main icon.

Read the four cells from left to right. The top row shows key exchange and symmetric encryption. The bottom row shows the certificate chain and handshake signature. A green check means the method meets that cell’s criterion. A yellow dot means information is missing, ambiguous or provisional. A red bar indicates a classical public-key method or a symmetric cipher that does not meet the encryption criteria. “Some methods are not post-quantum” describes this connection. The site may also support other methods. Plain HTTP and Chrome security warnings have separate icons. The checks cover the connection that delivered the main page. They cannot guarantee the safety of a site or change its encryption.

Chrome may return certificates for the same origin without identifying the exact path it verified. The popup labels inferences Estimated. Even four green cells do not confirm the verified path. Cache hits, prefetches, service workers or a response that arrived before monitoring began can leave checks unconfirmed.

Chrome’s debugger supplies TLS information and displays a warning banner while connected. For certificate estimates, open Optional HTTPS checks, allow this host or all HTTPS sites and inspect again. Without access, the debugger can still observe TLS. Save edits before selecting Reload and inspect without cache. Chrome may resubmit a form. With site access, a check can temporarily bypass the service worker and briefly delay a favicon request. Stop monitoring disconnects all tabs. Withdraw consent also removes settings and optional grants.

Preferences stay on the device. Chrome keeps limited assessment summaries for the session. For Merkle Tree Certificates, the extension checks the certificate authority and mirror signatures on your device against a packaged signer list. A matching post-quantum certificate is marked Estimated. The list in this version contains only test signers, so ordinary sites are not affected yet. You can also choose a Chrome NetLog file to examine Chrome’s cosigner decisions locally. Keep that file private. The extension does not upload it.

For questions, bug reports, and feature requests, search GitHub Issues or open an issue in English or Japanese. Posting requires a GitHub account. We do not provide individual support by email.
https://github.com/shiromatz/pqc-monitor/issues

Issues are public. Do not post browsing history, raw network logs, or credentials. To report a suspected vulnerability privately, follow the security policy.
https://github.com/shiromatz/pqc-monitor/security/policy
```

**日本語**

```text
表示中のページが耐量子暗号に対応しているかを、ひと目で確認できます。PQC monitor は、Chrome がそのページについて観測した TLS 情報をもとに、鍵交換、共通鍵暗号、証明書チェーン、ハンドシェイク署名の 4 項目を判定します。各項目には色、方式名、判定の理由を表示します。

単発検査か常時監視に同意するまで監視は始まりません。単発検査では、検査を指示したタブを調べます。常時監視では、通常ウィンドウの対象 HTTP・HTTPS タブを背面も含めて調べます。ページと応答を照合するため、検索条件を含む URL、移動時刻、関連リソースの通信、接続情報、証明書を Chrome 内で処理します。閲覧ログや判定結果を開発者に送りません。

アイコンを固定して HTTPS ページを開いてください。アイコンをクリックすると、接続先のオリジン、観測時刻、方式名が表示されます。「?」の付いた項目名を選ぶと解説を読めます。「その他の観測した通信」には、リダイレクト、フレーム、リソースなど、観測できた通信を別に表示します。これらの通信はアイコンの判定に影響しません。

4 マスは、上段左から鍵交換、共通鍵暗号、下段左から証明書チェーン、ハンドシェイク署名です。緑のチェックはその項目の基準に適合、黄の点は情報不足・判別不能・暫定、赤の横線は PQC に未対応の従来方式か、共通鍵暗号の基準を満たさない方式を示します。「PQC に未対応の項目あり」は今回の接続についての判定です。サイトがほかの方式にも対応している場合があります。平文 HTTP と Chrome のセキュリティ警告には、それぞれ専用のアイコンが出ます。判定の対象はページ本体を取得した通信です。サイト全体の安全性を保証したり、暗号方式を変更したりする機能はありません。

Chrome から同じ接続先の証明書を取得できても、実際に検証した経路は特定できない場合があります。照合結果から判断した場合は「推定」と表示します。4 マスがすべて緑でも検証済み経路の確定を意味しません。キャッシュ、先読み、Service Worker、監視開始前の応答などで未確認になる場合もあります。

TLS 情報の取得には Chrome のデバッガーを使い、接続中は警告バーが表示されます。証明書を推定するには「HTTPS の追加検査（任意）」でこのホストか全 HTTPS サイトを許可し、再検査してください。未許可でも TLS は観測できます。「キャッシュを使わずに再読み込みして検査」の前に編集内容を保存してください。フォームが再送される場合があります。サイトを許可すると、検査時に Service Worker を一時的に迂回したり、アイコンの要求を短時間保留したりすることがあります。「監視を停止」で全タブから切断します。「同意を取り消す」で設定と任意の許可も解除します。

設定は端末に保存し、判定の要約は Chrome のセッション内に限って保持します。Merkle Tree Certificate では、認証局とミラーの署名を、同梱の署名者一覧を使って端末内で検証します。条件を満たした耐量子の証明書は「推定」と表示します。この版の一覧にあるのは試験用の署名者だけなので、一般のサイトの判定にはまだ影響しません。ご自身で Chrome NetLog を選んで、Chrome による共同署名の判定を端末内で確認することもできます。ファイルは公開しないでください。拡張機能はアップロードしません。

質問・不具合報告・機能要望は GitHub Issues で受け付けています。既存の投稿を検索し、解決しない場合は日本語または英語でご投稿ください。投稿には GitHub アカウントが必要です。メールでの個別サポートは行っていません。
https://github.com/shiromatz/pqc-monitor/issues

投稿は公開されます。閲覧履歴、未加工の通信ログ、認証情報は掲載しないでください。脆弱性の疑いがある場合は、以下の手順で非公開でご報告ください。
https://github.com/shiromatz/pqc-monitor/security/policy
```

### Single purpose · 単一目的

Privacy → Single purpose description · 以下の Privacy 欄は英語を使用します。

**English**

```text
PQC monitor helps users assess post-quantum readiness by showing the cryptographic methods Chrome observed on the connection that delivered the current page and explaining the available evidence.
```

**日本語**

```text
PQC monitor は、現在のページ本体を取得した接続で Chrome が観測した暗号方式とその判定根拠を示し、利用者が耐量子暗号への対応状況を確認できるようにします。
```

### debugger · デバッガー

Privacy → Permission justification

**English**

```text
Chrome's tab and navigation APIs do not expose the negotiated TLS algorithms. After consent we attach to eligible regular tabs automatically or during a user-requested inspection. Network.responseReceived supplies securityDetails, connectionId and cache signals. Page and Target events match the main document and separate child traffic. Network.getCertificate provides origin-based readings for estimates. An explicit inspection with HTTPS access can temporarily bypass the service worker and pause a matching favicon request to reduce interference. Chrome shows a debugging banner. One-time inspections disconnect on completion, failure or timeout. Stop monitoring disconnects all tabs. We do not request response bodies or inject scripts.
```

**日本語**

```text
タブや移動の API だけでは TLS の合意方式を取得できません。同意後、通常ウィンドウの対象タブに自動または手動検査時に接続し、Network.responseReceived の securityDetails、connectionId、キャッシュ情報を読みます。Page と Target の通知で文書と子の通信を区別し、Network.getCertificate で得た接続先の証明書から経路を推定します。HTTPS のアクセス権がある手動検査では、照合への干渉を減らすため、Service Worker を一時的に迂回し、該当のアイコン要求を短時間保留する場合があります。Chrome の警告バーが表示されます。単発検査は完了・失敗・時間切れで切断し、「監視を停止」で全タブから切断します。応答本文の取得やスクリプトの注入は行いません。
```

### tabs · タブ

**English**

```text
After consent we read current and pending tab URLs and tab state to find eligible HTTP and HTTPS pages during automatic startup, on navigation and in the popup. We also check that the tab still shows the intended page before a requested reload. A temporary grant for the active tab would miss existing background tabs, new tabs and navigations without a user gesture. HTTPS access alone would miss unencrypted HTTP pages.
```

**日本語**

```text
同意後、常時監視の起動時や移動時、ポップアップ表示時に、現在と移動先の URL やタブの状態から対象の HTTP・HTTPS ページを特定します。手動の再読み込み直前にも対象を確認します。操作したタブへの一時的な許可だけでは、背面のタブ、新規タブ、操作を伴わない移動を監視できません。HTTPS だけでは平文 HTTP を識別できません。
```

### webNavigation · ページ移動

**English**

```text
We match top-level navigation starts, commits and errors to the active document ID. This keeps a download or cancelled navigation from replacing the displayed result and limits history restores to the original document. Tab URLs alone cannot distinguish different documents at the same URL. Debugger events may be missing during reconnection.
```

**日本語**

```text
最上位ページの移動開始、確定、失敗を有効な文書 ID と照合します。ダウンロードや移動のキャンセルで結果が消えるのを防ぎ、元の文書だけに履歴の結果を復元します。URL だけでは同じ URL の別文書を識別できず、再接続中はデバッガーの通知も欠けることがあります。
```

### storage · 設定とセッション

**English**

```text
Local storage keeps the disclosure version, consent scope and two monitoring preferences across restarts. Session storage holds debugger ownership, retry state and limited assessment summaries, including up to three recent documents per tab for history restores. An extension worker can stop between checks and lose memory. We do not sync data or put URLs, certificates, fingerprints, connection IDs or logs in these stores.
```

**日本語**

```text
同意した開示内容の版、許可範囲、監視に関する 2 設定を再起動後も維持するためにローカルストレージを使います。セッションストレージにはデバッガーの接続状態、再試行情報、履歴復元用のタブごと最大 3 文書を含む判定要約を保持します。メモリだけでは検査の合間にワーカーが停止すると失われます。同期はせず、URL、証明書、指紋、接続 ID、ログをこれらの保存領域に書き込みません。
```

### alarms · 再試行

**English**

```text
After repeated external-link disconnects reach the retry limit, a one-time alarm can wake the worker to retry on the same eligible document. An in-memory timer cannot wake a stopped worker. The alarm is cleared when the retry is no longer needed. There is no periodic browsing or polling task.
```

**日本語**

```text
外部リンクによる切断が続いて上限に達したとき、単発のアラームでワーカーを起こし、同じ対象文書での再接続を試みます。メモリ内のタイマーでは停止中のワーカーを起こせません。不要になったアラームは解除します。定期的な巡回や問い合わせは行いません。
```

### Host permissions · ホスト権限

Privacy → Host permissions · `https://*/*`

**English**

```text
HTTPS access is optional. Users can allow certificate lookups for the current host or all HTTPS sites. The all-sites option covers unknown future and background sites without a click on each one. We check the host grant before each navigation’s certificate reads and before a requested reload can temporarily bypass a service worker or pause a favicon request. Users can remove grants from the popup. Debugger access is separate and still supplies basic TLS metadata.
```

**日本語**

```text
HTTPS のアクセス権は任意です。利用者が現在のホストまたは全 HTTPS サイトへの証明書照会を許可できます。全サイトの許可を選ぶと、初めて訪れるサイトや背面のタブも個別の操作なしで照合できます。ページ移動ごとの証明書照会と、手動再読み込みでの Service Worker の一時迂回やアイコン要求の保留の前に権限を確認します。ポップアップで解除できます。デバッガーは別の権限で基本的な TLS 情報を取得します。
```

### Remote code · リモートコード

Proposed choice **No**. Use the explanation only if requested. · 選択案は「いいえ」。補足を求められたときだけ使います。

**English**

```text
No. The extension packages its scripts, certificate parsing libraries and the public signer list used to check Merkle Tree Certificates. It treats certificates and optional NetLog JSON as data and does not download or execute remote code.
```

**日本語**

```text
いいえ。スクリプト、証明書解析ライブラリ、Merkle Tree Certificate の検証に使う公開の署名者一覧は拡張機能に同梱します。証明書と任意で選択した NetLog の JSON はデータとして扱い、リモートコードの取得や実行は行いません。
```

### Data use · データの用途

Explanatory text only. See [checkbox decisions](en/publication.md#privacy-decisions). · 補足欄用です。[チェック項目の選択案](ja/publication.md#プライバシー申告)もご確認ください。

**English**

```text
The extension processes browsing URLs, timing, network activity and certificate data locally to match each page to its TLS response and explain its four checks. It can read a user-selected NetLog locally. A requested reload contacts the page and its resources. There is no sale, advertising, analytics, credit assessment or transfer of observations to the developer or third parties.
```

**日本語**

```text
閲覧 URL、時刻、通信状況、証明書を端末内で処理し、ページと TLS 応答を照合して 4 項目の判定を説明します。利用者が選んだ NetLog も端末内で読み取れます。再読み込みの操作により、ページやリソースの配信元に要求が届きます。販売、広告、利用状況の解析、信用評価は行わず、観測結果を開発者や第三者に送りません。
```

### Certification review · 宣誓の確認

The publisher must decide each item personally. These statements explain the proposed choices. They do not record acceptance. Check the live wording and the [data review](en/publication.md#privacy-decisions) first.

各項目を担当者本人が判断します。以下は選択案の説明で、同意の記録ではありません。現行の文言と[データの取り扱い](ja/publication.md#プライバシー申告)を照合してください。

| Item | English | 日本語 |
| --- | --- | --- |
| Sale or transfer | The extension does not sell user data or transfer inspection records to third parties. | 利用者データの販売や検査記録の第三者への移転は行いません。 |
| Purpose | The extension uses the information only to perform and explain the connection checks. | 情報は通信の検査と結果の説明に限って使います。 |
| Credit | The extension does not use or transfer user information for credit or lending decisions. | 信用評価や融資判断のための利用・移転は行いません。 |

### Test instructions · 審査手順

Optional → Additional instructions. Leave username and password blank. Proposed walkthrough, not a test report. · 任意欄。認証情報は空欄です。以下は審査の手順案で、実施記録ではありません。

**English**

```text
Chrome 144+, regular window. No login. Choose Agree and start monitoring and open https://example.com/. Chrome shows a debug banner. Pin the icon and open the popup. Expect four TLS checks. A missing result can be yellow. Open Optional HTTPS checks, allow this host and reload to inspect. Colors vary. Turn Auto-monitor off and select Reload and inspect without cache. Reopen for the one-time result. Withdraw consent to stop and clear settings.
```

**日本語**

```text
Chrome 144 以降の通常ウィンドウでログインせずに試せます。「常時監視に同意して開始」を選び、https://example.com/ を開きます。デバッグ警告バーを確認し、アイコンを固定して開きます。4 項目の判定が表示され、未取得の情報は黄色になることがあります。「HTTPS の追加検査（任意）」でこのホストを許可して再検査します。色は環境によって異なります。「常時監視」をオフにして「キャッシュを使わずに再読み込みして検査」を押し、ポップアップを開き直して単発検査の結果を確認します。「同意を取り消す」で監視を停止し設定を消去します。
```
