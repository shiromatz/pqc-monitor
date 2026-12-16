# 仕組みと検証記録

[pqc monitor](../../README.ja.md) · [English](../en/architecture.md) · **日本語**

## ページ遷移からアイコン表示まで

1. [バックグラウンドのワーカー](../../src/monitor.ts)が [chrome.debugger](https://developer.chrome.com/docs/extensions/reference/api/debugger) を介して対象のタブに接続します。[Sessions](../../src/sessions.ts) が接続の所有者と監視状態を管理します。Chrome DevTools Protocol（CDP）の [Network](https://chromedevtools.github.io/devtools-protocol/tot/Network/) と Page を有効にし、子ターゲットは flat session で可能な範囲を観測します。
2. [Page](../../src/page.ts) がトップフレーム、ローダー、ページ世代、セッション内のリクエスト ID を区別し、ページ本体の応答と確定したフレームを対応付けます。ページ遷移で前の観測結果を破棄し、古いローダーのイベントが遅れて届いても新しい結果を上書きしません。
3. [Collector](../../src/collector.ts) は、取得できた証明書情報と応答を照合します。別に [ChainProbe](../../src/chain-probe.ts) が、HTTPS のページ本体について同じ接続先から 2 回取得した証明書を比較します。
4. [判定処理](../../src/assessment.ts)が 4 項目を分類し、サーバー認証と総合判定を求めます。[表示処理](../../src/presentation.ts)がアイコンを選び、[ポップアップ](../../src/popup.ts)に開いた時点の結果とほかの通信の集計を分けて表示します。

## 判定条件

方式名と数値コードは拡張に同梱した表と完全一致で照合します。以下は 2026-12-15 に参照した内容です。外部の登録表が変わっても、拡張の方式表は自動で更新されません。

### 鍵交換

[RFC 10024](https://www.rfc-editor.org/rfc/rfc10024.html) の `X25519MLKEM768`、`SecP256r1MLKEM768`、`SecP384r1MLKEM1024` をハイブリッドとします。[旧 Kyber 方式](https://developers.cloudflare.com/ssl/post-quantum-cryptography/)の `X25519Kyber768Draft00` は暫定扱いです。未知のグループを名前の一部だけで分類することはありません。

### ハンドシェイク署名

[IANA の SignatureScheme 登録表](https://www.iana.org/assignments/tls-parameters#tls-signaturescheme)に基づき、観測した TLS 署名を識別します。署名方式と、その方式を TLS で使う仕様の発行状況は別々に管理します。

| 署名方式 | コード | 参照日時点の TLS 仕様 |
| --- | --- | --- |
| [ML-DSA](https://csrc.nist.gov/pubs/fips/204/final) | `0x0904–0x0906` | [RFC 発行待ち](https://datatracker.ietf.org/doc/draft-ietf-tls-mldsa/) |
| [SLH-DSA](https://csrc.nist.gov/pubs/fips/205/final) | `0x0911–0x091c` | [個人提出の草案が期限切れ](https://datatracker.ietf.org/doc/draft-reddy-tls-slhdsa/) |

いずれもハンドシェイク署名のマスは緑になります。署名コードが取得できない場合は不明とし、証明書の署名で補いません。

### 証明書チェーン

[証明書の解析処理](../../src/certificates.ts)は、公開鍵と証明書の署名を区別します。RSA-PSS のパラメーター、[ML-DSA](https://www.rfc-editor.org/rfc/rfc9881.html) と [SLH-DSA](https://www.rfc-editor.org/rfc/rfc9909.html) の純粋方式のオブジェクト識別子に対応しています。未対応の複合方式は不明とします。

応答に対応するサーバー証明書の公開鍵が従来方式なら非対応です。適合を確認するには、実際の経路と順序、信頼アンカーまでの全公開鍵の耐量子性、アンカーを除く各証明書の耐量子署名と発行者の鍵の方式の一致が必要です。[信頼アンカー自身の署名](https://www.rfc-editor.org/rfc/rfc5280.html#section-6.1)は判定に含めません。信頼性の検証は Chrome が行います。現在の 2 つの取得方法では、ページ本体の応答に対応する検証済みの経路を確定できません。

### 共通鍵暗号

[NIST の耐量子暗号に関する FAQ](https://csrc.nist.gov/projects/post-quantum-cryptography/faqs) を踏まえ、AES-128-GCM と AES-256-GCM はいずれも適合とし、鍵長の余裕を区別します。ChaCha20-Poly1305 は 256 ビット鍵の認証付き暗号として別に評価します。TLS のバージョン、HTTP/3、AES という名前だけでは適合を判定できません。

### サーバー認証と総合判定

キャッシュ、Service Worker、未観測の応答は未確認とします。ネットワーク応答で非対応が判明した場合は、ほかに未確認の項目があっても非対応を優先します。サーバー認証の適合には、安全な接続、TLS 仕様が RFC として発行された耐量子署名、検証済みの耐量子経路が必要です。総合判定が緑になるには、さらに鍵交換と共通鍵暗号の適合が必要です。

## 証明書と応答の照合

### 応答に対応する証明書

[webRequest.SecurityInfo](https://developer.chrome.com/docs/extensions/reference/api/webRequest#type-SecurityInfo) の DER を優先します。CDP と `webRequest` ではリクエスト ID の体系が異なります。照合にはタブ、ページ世代、トップフレーム、URL、リダイレクト段階、HTTP ステータス、リソースの文書 ID を使います。開始時刻と応答時刻の差はそれぞれ 150 ms 以内とします。

対応するイベントを 250 ms 待ち、情報が欠けていたり並行要求のために対応を絞り込めなかったりする場合は結合しません。子フレームやワーカーの証明書は照合対象外です。

### 接続先からの経路推定

[Network.getCertificate](https://chromedevtools.github.io/devtools-protocol/tot/Network/#method-getCertificate) は origin を指定する API です。リクエスト ID や接続 ID は指定できません。ページ本体の応答を観測した時点（`Network.responseReceived`）と、ページの確定時（`Page.frameNavigated`）に取得を開始します。

「高確度の推定」と表示するには、以下の条件をすべて満たす必要があります。

- Chrome が安全と報告したネットワーク応答で、取得中に同じ origin への異なる接続 ID や不明な接続 ID を観測していない。
- 2 回とも解析可能で重複のない証明書が 2〜12 枚あり、すべての DER が順序も含めて一致する。
- 先頭の証明書と応答の主体名、発行者名、有効期間、サブジェクト代替名（SAN）が一致する。対応する `webRequest` の証明書がある場合は、リーフの SHA-256 指紋も一致する。

先頭をサーバー証明書、末尾を信頼アンカーと仮定して推定します。照合が不成立の場合も、最初に取得できた組を参考情報として表示できることがあります。後続リソースの取得やポップアップの表示で結果を上書きしません。観測できない接続や、同じリーフから別の経路が選ばれる可能性が残るため、接続先からの推定は各マスや総合判定、サーバー認証には反映しません。

## データの取り扱い

応答本文、Cookie、認証ヘッダーを要求・記録しません。照合用 URL はメモリー内で扱い、照合後または期限切れで破棄します。未処理要求は各 API でタブごとに最大 256 件、期限は約 30 秒です。証明書の照合は最大 3 秒待ち、解析後に生の DER を破棄します。証明書は 1 組最大 12 枚、ほかの通信の集計は最大 60 グループです。ページ遷移、監視停止、タブを閉じたときに以前の観測結果を破棄します。

## Merkle Tree Certificates

**調査のみです。** [Chrome の試験手順](https://googlechrome.github.io/chromerootprogram/cqrp/testing/)では、MTC の試験用ルートストアは Chrome Canary 152 以降が対象です。共同署名鍵は ML-DSA-44 に限定されますが、サイトの公開鍵には同じ制限がありません。MTC の使用だけではハンドシェイク署名の方式を判断できません。

[IETF 草案 -09 の 6.2 節](https://datatracker.ietf.org/doc/html/draft-ietf-plants-merkle-tree-certs-09#section-6.2)では、内外の署名アルゴリズム識別子に `id-alg-mtcProof`（`1.3.6.1.5.5.7.6.67`、パラメーターなし）を使い、`signatureValue` に証明を格納します。識別するには、対応する DER を取得し、Chrome が実際に使う草案の版と照合する必要があります。

Chrome 159 の [Network 定義](https://chromium.googlesource.com/chromium/src/+/refs/tags/159.0.8154.107/third_party/blink/public/devtools_protocol/domains/Network.pdl) と [webRequest スキーマ](https://chromium.googlesource.com/chromium/src/+/refs/tags/159.0.8154.107/extensions/common/api/web_request.json)に、当該応答の MTC 検証結果や採用された共同署名を直接返す項目は見当たりません。将来は、検証済み経路の判定に必要な情報を Chrome から取得できるようになるまで、形式の識別を参考表示に分ける方法が考えられます。

## Chrome の実測

2026-12-15 に Windows NT 10.0.26300、Chrome for Testing 159.0.8154.107（win64）、Node.js 24.20.0 の環境で、専用プロファイルにビルド済み拡張を読み込みました。デバッガーのイベント、拡張のメッセージ応答、タブ別タイトル、ポップアップの表示を調べました。以下は試験時点の結果です。接続先の設定は変化するため、ホスト名を判定には使いません。

### 耐量子認証と複数経路

- **ローカルのプライベート PKI**　ルートとサーバー証明書に ML-DSA-44 を使用しました。Chrome がページ本体に示した 2 枚の証明書は試験用 DER と一致しました。TLS 1.3、`X25519MLKEM768`、`ML-DSA-44`（`0x0904`）、`AES_256_GCM` で、上段は緑・緑、下段は黄・緑でした。ポップアップは「高確度の推定・耐量子」で、サーバー認証と総合判定は黄でした。プライベートな環境で通常の X.509 証明書を使った試験です。
- **同じ origin で異なるチェーンを使用**　ページ本体の証明書を取得した後、別のチェーンでリソースを 3 件取得しました。異なるリーフの組と、リーフが同一で中間 CA が異なる組をそれぞれ双方向に切り替えました。全 4 条件で、拡張が取得した 2 組は外部の試験用 CDP セッションで観測した `Security.visibleSecurityStateChanged` のページ本体の経路と一致しました。後続通信後に別途検索すると 2 条件で別経路が返りましたが、拡張の結果は全条件で変わりませんでした。2 回の取得中に競合が起きる場合の一致率は測定していません。
- **公開サイト**　通常設定の example.com、www.wikipedia.org、badssl.com では、いずれも証明書 4 枚で「高確度の推定・従来方式」、左下は黄でした。別プロファイルで `WebRequestSecurityInfo` を有効にした Wikipedia では、リーフの指紋も一致し、応答に対応する EC 公開鍵で左下は赤でした。

### TLS と監視機能の初期試験

| 接続先 | 観測した方式と通信プロトコル | 総合判定 |
| --- | --- | --- |
| www.wikipedia.org | TLS 1.3、h2、X25519MLKEM768、ECDSA P-256 SHA-256（`0x0403`）、AES_128_GCM | 赤 |
| www.cloudflare.com、www.iana.org | h3、X25519MLKEM768、`0x0403`、AES_128_GCM | 赤 |
| developer.chrome.com、csrc.nist.gov | h2、X25519MLKEM768、`0x0403`、AES_128_GCM | 赤 |
| badssl.com | TLS 1.2、P-256、RSA PKCS#1 SHA-512（`0x0601`）、AES_128_GCM | 赤 |

通常設定では `securityInfo` が制限されている旨の [Chromium の診断](https://chromium.googlesource.com/chromium/src/+/25e6f1fd89b7cd0285e6b529ddc356055d711781/extensions/browser/api/web_request/web_request_api_constants.cc)を観測しました。Wikipedia の CDP 証明書 4 枚は EC 公開鍵・ECDSA SHA-384 署名でした。実験用プロファイルでは `webRequest` でリーフ 1 枚（DER 1,635 バイト）を取得し、公開鍵と署名の方式が一致しました。どちらも拡張から実経路全体を確定するには至りませんでした。

- **アイコンと言語**　81 通りの組み合わせを 16、32、48、128 px で読み込み、324 枚すべてで寸法と配色が想定と一致しました。日本語と英語で初回説明、ポップアップ、詳細の展開、タブ別タイトルを確認しました。フランス語では監視停止中の画面が英語になりました。Wikipedia と example.com は上段が緑・赤、下段が黄・緑、badssl.com は上段が赤・赤、下段が黄・緑でした。
- **ページ遷移**　初回試験で `webNavigation` の通知が未確定の CDP ローダーを破棄する競合が見つかりました。未確定のローダーを保持し、ページ確定時にアイコンを再設定するよう修正しました。ローカル HTTP は、初回に応答を取り逃したときは黄、再読み込み後は赤の開錠マークでした。同一文書内の遷移では結果を維持し、リダイレクト、最終ページ、別フレームを区別できました。キャッシュ、履歴で戻った際の未観測、Service Worker の応答は黄でした。
- **監視状態**　8 タブに接続しました。停止で灰色、再開直後は次の観測まで黄でした。再び停止して Chrome を再起動しても設定は無効のままで、新規タブへの接続はありませんでした。

## 自動テストと未確認事項

[プロジェクトのコマンド](../../CONTRIBUTING.md)で型チェック、Node.js テスト 16 件、ビルドが成功しました。テスト範囲は 192 通りの総合判定、耐量子 TLS 署名 15 コード、鍵と署名の解析、不正な入力、合成した信頼経路、イベント順序、接続の競合、中間証明書の変更、タイムアウト、接続のキャンセル、日英のメッセージ、アイコンです。[テスト用証明書](../../tests/fixtures)は OpenSSL 3.6.0 で作成した自己署名証明書です。対応する秘密鍵は含めていません。

実機で比較するには、監視開始後に通常の HTTPS ページを再読み込みし、同じ応答について Chrome が示す鍵交換、署名、暗号と拡張の表示を照合します。ホスト名が一致するだけでは同じ接続とは判断できません。

重大な接続エラーのアイコン、デバッガー競合、キャンセル処理は模擬データで試験しました。Chrome 144、SLH-DSA、MTC、検証済み経路の確定、全マス緑の実通信、証明書ビューアーとの全項目照合、ピン留め後の外観、警告バーの文言とキャンセル、デバッガー競合は実機未確認です。拡張の再読み込み、ワーカー異常終了、権限の解除、セッション再開、長時間のメモリー負荷、すべてのエラーの多言語表示も実機での確認が残っています。履歴の試験では、戻る・進むキャッシュの利用自体は確定していません。

[導入方法](installation.md) · [使い方](usage.md) · [よくある質問](faq.md)
