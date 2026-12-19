# PQC monitor · 公開ガイド

[英日掲載原稿](../chrome-web-store.md) · [English](../en/publication.md) · [プライバシーポリシー](../../PRIVACY.ja.md)

**管理者向けの文書です。** Chrome ウェブストアの掲載内容と、今後の更新手順を扱います。拡張機能を導入する方は[導入方法](installation.md)をご覧ください。

**0.1.0 は [Chrome ウェブストアで公開済み](https://chromewebstore.google.com/detail/pqc-monitor/fimbdegjehkkgfhkmemnjhkmhofncbkp)です。** 2026年12月19日の公開ページでは、版番号は 0.1.0、カテゴリは「デベロッパー ツール」で、日英の説明文は[掲載原稿](../chrome-web-store.md)と一致していました。データの取り扱いは「ウェブ履歴」と「ユーザーのアクティビティ」、提供者は非事業者と表示されていました。ダッシュボードでしか見られない設定は確認していません。

**0.2.0 を更新版として用意しました。** [ZIP](../../pqc-monitor-0.2.0.zip) では Merkle Tree Certificate の署名検証を追加しました。権限、データの送信先、保存するデータは 0.1.0 と同じです。ストアの詳細説明は日英とも改訂版を転記してください。リモートコードの補足文も変わりました。スクリーンショットはそのまま使えます。申請は公開担当者が行います。

更新するときは、[MTC の署名者一覧](architecture.md#耐量子の-mtc-の確認)を更新し、[パッケージ](../../package.json)と[マニフェスト](../../public/manifest.json)の版番号を上げ、申請前に最終 ZIP と日英のプレビューを掲載原稿と照合してください。

[通常版](../../build.mjs)はデスクトップ版 Chrome 144 以降の Manifest V3 です。必須の API 権限は 5 種で、HTTPS のホストパターン 1 件は任意です。HTTPS と `webRequest` の両方を要求する実験用の `--security-info` ビルドは申請対象外です。[変更履歴](../../CHANGELOG.md)、[判定条件](architecture.md)、[使い方](usage.md)、[測定記録](measurements.md)を参照してください。

## ダッシュボードとの対応

| 欄 | 転記元 | 担当者の判断 |
| --- | --- | --- |
| Package | [パッケージから反映](../chrome-web-store.md#manifest-metadata--パッケージから反映) | 実際の ZIP と両言語のプレビュー、版番号を照合します。名前と短い説明はパッケージから反映されます。 |
| Store listing | [原稿](../chrome-web-store.md#copy--転記用原稿)と[リンク](../chrome-web-store.md#urls--リンク) | en と ja で詳細説明を入力します。ブラウザーの TLS 通信を診断するため **Developer Tools** を推奨します。既定言語は英語で、成人向けの指定は不要と考えます。 |
| Graphic assets | [掲載素材](#掲載素材) | 実画面を撮影します。キャプション案を実測結果として使わないでください。 |
| Privacy | [単一目的、権限理由、説明文](../chrome-web-store.md#copy--転記用原稿)と[選択案](#プライバシー申告) | 現行画面の設問を確認して選択します。チェックだけの設問の説明は判断用です。 |
| Distribution | 0.1.0 は一般公開済み。無料、対応全地域、審査後の手動公開を提案していました | 更新時は権利、対象地域、価格、公開時期を確認します。どの公開範囲でも審査があります。 |
| Test instructions | [英文と日本語対訳](../chrome-web-store.md#test-instructions--審査手順) | 任意欄です。アカウント、支払い、実験フラグ、テスト用認証局、ログの提出は不要です。認証情報は両方とも空欄です。 |

## 申請前に解決する事項

更新のたびに確認してください。

- **開示と同意。** 新規導入後に検査方法を選ぶまで監視を始めないこと、「今は許可しない」、単発検査、常時監視、停止、同意取り消しの動作を確認します。[ワーカー](../../src/monitor.ts)は起動時に[保存済みの同意](../../src/consent.ts)を確認し、[初回画面](../../src/popup.ts)では両モードの対象範囲を説明します。掲載文にも導入前の説明を残します。
- **HTTPS の許可。** [デバッガー権限は別です](https://developer.chrome.com/docs/extensions/develop/concepts/declare-permissions#host-permissions)。通常の Chrome 画面でこのホストと全 HTTPS サイトの許可・拒否・解除を確認します。拒否しても基本的な TLS 情報は観測できます。証明書照会と手動再読み込みの補助にはサイトの許可が必要です。
- **公開資料。** 公開ポリシーをログアウト状態で日英とも確認します。ZIP にライセンス、アイコン、通常版のマニフェストが入っていることを確認し、下記の画像をプレビューします。ダッシュボードでの設定・宣誓は公開担当者が行います。

## プライバシー申告

[転記文](../chrome-web-store.md#copy--転記用原稿)は申告案です。アイコンとポップアップは同じ判定を伝えます。関連通信は観測範囲の説明、再検査は新しい応答の取得、履歴と再接続は判定の継続、任意の NetLog 照合は証明書の根拠の説明に使います。独立した閲覧サービスは提供しません。

| 権限・設問 | 選択案と実装上の根拠 | 確認事項 |
| --- | --- | --- |
| 単一目的 | 原稿の 1 文を使用します。[Page](../../src/page.ts) で最終的なページ本体の応答を照合し、[表示処理](../../src/presentation.ts)で 4 マスに対応付けます。 | 任意のレポートも同じ目的に限定します。 |
| `debugger` | 現行設計で使用します。[Sessions](../../src/sessions.ts) が接続、解除、再試行を管理します。[監視処理](../../src/monitor.ts)は Network と Page を有効化し、フレームツリー、Target による接続の所有確認、対象の子への自動接続を使います。タブ情報だけでは TLS の方式を取得できません。 | Chrome の警告、停止、モード変更、タブの終了、対象外ページ、単発検査の時間切れとキャンセル時の切断を確認します。警告は隠しません。 |
| `tabs` | `scan`、`targetTab`、`details`、再読み込み処理で HTTP・HTTPS タブの現在と移動先の URL、状態を確認します。 | ホスト権限以外にも URL アクセスが必要な理由を確認します。クリック時だけの許可では背面のタブを扱えません。 |
| `webNavigation` | 移動開始、確定、失敗の通知と `getFrame` で、CDP が切れている間も移動中止、別文書への切り替え、履歴復元を区別します。 | 同じ URL で文書 ID の違いを確認します。 |
| `storage` | [要約](../../src/summary.ts)、設定、接続の所有状態をワーカー停止後も使います。 | 下表の保存除外項目と消去を提出候補で確認します。 |
| `alarms` | `saveRetry`、`onAlarm` と[再接続判定](../../src/retry-policy.ts)で、連続切断後にワーカーを 1 回起こします。メモリ上のタイマーは消える場合があります。 | タブ終了や監視停止で予約が取り消されることを確認します。 |
| `https://*/*` | 任意です。対象ホストのみ、または今後開く背面のタブも含む全 HTTPS サイトを許可できます。証明書照会と手動再読み込みの補助処理の前に許可を確認します。 | 許可変更時の処理の無効化を確認します。HTTP のホスト権限はありません。デバッガーによる基本的な観測は継続できます。 |
| リモートコード | **いいえ**を提案します。[ビルド](../../build.mjs)でワーカー、ポップアップ、解析ライブラリを同梱します。証明書と JSON は入力データです。 | 全同梱スクリプトの外部読み込み、実行、利用解析、報告機能を確認します。 |
| ポリシー URL | [ポリシーのリンク](../chrome-web-store.md#urls--リンク)は一般公開後に使います。 | Limited Use の表明と英日リンクを確認します。 |

### データ区分と宣誓

[FAQ 問 3・14](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)では、端末内だけで扱う場合も開示とポリシーが必要です。[違反時の対処ガイド](https://developer.chrome.com/docs/webstore/troubleshooting)は端末外への収集の点検も求めています。ログイン後の画面は確認していないため、実際の設問の定義を確認してください。

- **端末内で扱うデータを含む場合**は、URL と時刻に **Web history**、通信監視に **User activity** を選ぶ案です。**Website content** はリソースの URL と任意の NetLog を含めるか要確認です。DOM、ページ本文、応答本文は抽出しません。リンクや読み込んだファイルが定義に含まれるかを確認してください。
- **端末外への収集に限定する設問**では、検査データのアップロードは見つかっていません。利用者が指示したページ再読み込みを別に評価し、提出物を確認した上で、その定義に限って該当区分なしを提案します。[12 月 16 日の発表](https://developer.chrome.com/blog/cws-updates-dec-2026)では、翌 1 月に収集なしの明示欄と Other user data の追加、4 週間の移行期間が予定されています。移行後は収集なしを選んでも、新規申請・更新のすべてで有効なポリシー URL が必要になるとの告知です。実際の開始日を確認してください。利用者情報にアクセスしないという意味ではありません。
- **個人を特定できる情報、健康情報、財務・支払い情報、認証情報、個人的な通信、位置情報**は、それぞれを収集する機能がないため非選択案です。プロフィール、ログイン、決済、メッセージ、位置測定の機能はありません。アドレスの有無は接続先サーバーに関する情報です。URL、生の通知、読み込むファイル全体に機密情報が含まれる可能性があります。IP アドレスやファイル内容を含む広い定義の場合は宣誓前に判断してください。
- **宣誓は本人が行います。** 最終提出物と第三者の取り扱いを照合し、販売・禁止された移転をしない、単一目的外で使用・移転しない、信用評価・融資に使わないという 3 項目をそれぞれ確認してください。観測データの恒常的な人手での閲覧、広告利用、プロファイリングは行いません。派生データにも Limited Use を適用します。不明点は申請前に解決します。0.1.0 の公開ページには 3 項目の宣誓がすべて表示されています。更新のたびに見直してください。

## データの根拠

API が渡し得る情報と実際の用途を区別します。根拠は[ワーカー](../../src/monitor.ts)、[ページ観測](../../src/page.ts)、[セッション](../../src/sessions.ts)、[保存項目](../../src/summary.ts)、[フレーム追跡](../../src/frame-tracker.ts)、[証明書照合](../../src/chain-probe.ts)、[アイコン要求の保留](../../src/favicon.ts)、[ポップアップ](../../src/popup.ts)、[NetLog 解析](../../src/netlog.ts)です。

| データ | 取得元と条件 | 実際の用途 | 保存先・期間・消去 | 外部送信先と目的 | 根拠 | 申告欄 |
| --- | --- | --- | --- | --- | --- | --- |
| URL・ホスト・時刻 | タブ、移動、要求、転送、フレーム。クエリも含む | 対象判定、文書と応答の照合、オリジン表示。外部形式の URL では時刻を記録 | 照合中のメモリ。待機中のページ本体は 30 秒を超える場合あり。置き換え、中止、終了で破棄。要約には URL なし | 観測結果の送信なし | `site`、`targetTab`、`Page.request`、`DocumentCapture.scheduleExpiry`、`externalScheme` | Web history |
| 通信イベントと内容 | Network、Fetch の通知にヘッダー、Cookie、本文の一部が含まれ得る | 応答状態、時刻、キャッシュ、取得元、アイコン要求のメソッドと URL を確認。本文要求・認証情報の抽出なし | バッファ設定は 0/0、POST の上限設定は 1。接続直前の文書応答の保留時はヘッダーを除外。一時照合用 | 通知の送信なし | `networkOptions`、`onEvent`、`observe`、`FaviconHold.pause` | User activity、Website content 要確認 |
| TLS と証明書 | `responseReceived.securityDetails`、接続 ID、接続先アドレスの有無、サイトアクセス時の `getCertificate` | 方式の分類とサーバー証明書、経路、接続の比較。鍵種、署名、名称、期間、指紋、MTC 証明を解析。MTC の署名は同梱の公開鍵で検証 | 詳細は観測中のメモリ。再接続用の推定情報は最長 30 秒。要約には判定項目だけ | 別の試験接続・解析サーバーなし | `observe`、`ChainProbe`、`RecentEstimate`、[parseDer](../../src/certificates.ts) | User activity、アドレスの定義を確認 |
| ID と操作イベント | タブ、対象、子セッション、フレーム、ローダー、要求、文書、接続の ID。離脱確認と失敗通知 | 子の通信の帰属、取消・復元、古い結果の誤表示防止 | 実行時 ID は観測中。初期フレーム保留は件数制限と 30 秒の期限あり。タブ・文書 ID はセッションに残る場合あり | なし | `FrameTracker`、`onEvent`、`Sessions.committed` | User activity |
| 設定 | 初回画面とポップアップ | 同意した版と範囲、監視の状態、手動モード | `storage.local` に取り消し・削除まで保存。サイト許可は Chrome が別に管理。同期なし | なし | `preferences`、`changeSettings`、`Sessions.set` | 端末内処理 |
| セッションと再試行 | 現在の検査、切断、履歴移動、回数制限 | 判定、接続の所有や失敗、再試行の回数と予定時刻を復元 | `storage.session` と単発アラーム。履歴はタブごと最大 3 件で、必要に応じて現在の要約も保持。タブ終了・停止・モード変更で関連記録を消去。Chrome 再起動でセッション消去 | なし | `summarize`、`DocumentHistory`、`saveRetry`、`clearProblem`、`Sessions.remove` | Web history、User activity |
| 手動検査 | 再読み込みボタン | キャッシュを迂回。HTTPS 権限がある場合は Service Worker の一時迂回と該当アイコンの GET の保留を試行。保留開始から最大 200 ms | 別途の要求ログなし。サイトの保存領域は Chrome が管理 | Chrome がページや関連リソースを再取得。Cookie やフォームを再送する場合あり。HTTP は平文の場合あり | `onMessage`、`tabs.reload`、`bypassWorker`、`FaviconHold` | User activity、送信範囲を確認 |
| 任意のファイル | 対象 MTC 接続で利用者が選んだ NetLog | 32 MiB 以下の JSON 全体を解析。オリジン、時刻、関連 ID、証明書、検証判断を照合 | メモリ上のレポート。タブを閉じ、Chrome の元ファイルは別途削除 | なし | `logPage`、`mtcTarget`、`readMtcLog` | Web history、User activity、ファイル内容を確認 |
| ライブラリと報告 | 同梱 ASN.1 解析ライブラリ、ソース、既存 JS | 端末内解析。拡張機能の利用解析、クラッシュ報告、リモートコードは見当たらない | 解析ログ・同期記録は見当たらない | Google のストア統計は別。GitHub への投稿は本人の任意操作 | [依存定義](../../package-lock.json)、[ビルド](../../build.mjs)、[ポリシー](../../PRIVACY.ja.md) | リモートコード、共有 |

## 掲載素材

| 素材 | ストア仕様 | 現状と次の作業 |
| --- | --- | --- |
| ストアアイコン | ZIP 内の 128 × 128 PNG | [ストア用画像](../../public/icons/store-128.png)の図柄は 96 × 96、透明余白は各辺 16 px です。ツールバーの判定アイコンは変更していません。 |
| スクリーンショット | 1 組 1〜5 枚。1280 × 800 推奨または 640 × 400。JPEG かアルファなしの 24 ビット PNG。角丸なし | 各言語 4 枚、1280 × 800 の RGB PNG。 |
| 小型・マーキー販促画像 | 任意で各 1 枚。440 × 280 と 1400 × 560。PNG または JPEG。各言語で共用します。 | [小型タイル](../promo/small-tile.png)：440 × 280 の RGB PNG です。文字を入れず、ツールバーと同じ 4 マスを緑・黄・赤で示します。[SVG の原稿](../promo/small-tile.svg)から `@resvg/resvg-js` で書き出しました。マーキー画像はまだありません。言語別の YouTube 動画も任意です。 |

最初の 3 枚はローカル TLS 試験サイトで Chrome 159 の実画面に説明を添えました。試験環境では証明書照会用に試験ホストへのアクセスを許可しています。4 枚目は初回画面です。実際の閲覧履歴、秘密鍵、NetLog は含みません。画像は拡張機能の ZIP に入れません。

| # | English | 日本語 |
| --- | --- | --- |
| 1 | [Four checks](../en/screenshots/01-overview.png) | [4 項目の判定](../ja/screenshots/01-overview.png) |
| 2 | [Certificate estimate](../en/screenshots/02-chain.png) | [証明書の推定](../ja/screenshots/02-chain.png) |
| 3 | [One-time check](../en/screenshots/03-manual.png) | [単発検査](../ja/screenshots/03-manual.png) |
| 4 | [First choice](../en/screenshots/04-consent.png) | [初回の選択](../ja/screenshots/04-consent.png) |

## 公開前確認表

更新時にもこの表を使ってください。状態は 0.1.0 の公開前に記録したもので、その後に担当者が確認した結果は反映していません。**確認済み**は 2026年12月17日にソースまたは公開先で確認した内容です。**要確認**は担当者または提出物での確認が必要です。**該当なし**は無料配布案が前提です。条番号は[開発者契約](https://developer.chrome.com/docs/webstore/program-policies/terms)を参照してください。

| 状態 | 作業 |
| --- | --- |
| 確認済み | 通常版のマニフェストと言語ファイルは一致しました。[ホーム](https://github.com/shiromatz/pqc-monitor)、[Issues](https://github.com/shiromatz/pqc-monitor/issues)、[セキュリティポリシー](https://github.com/shiromatz/pqc-monitor/security/policy)は未ログインで HTTP 200 でした。GitHub で非公開報告は有効で、[フォーム](https://github.com/shiromatz/pqc-monitor/security/advisories/new)はログイン画面に転送されました。報告は送信していません。利用できないときは [SECURITY.md](../../SECURITY.md) に沿って非公開の連絡先だけを尋ねます。 |
| 要確認 | 登録済みの提供者 shiromatz、必須の 2 段階認証、アカウント通知、確認済み公開連絡先を点検します。運用方針としてメールでの個別対応は行わず、ストア共通のサポート機能はオフを維持し、通常の質問は Issues に集約します。契約・法務上のメールは確認します。§3.4 は正しい連絡先と適切なサポートを求めています。 |
| 要確認 | 非事業者の申告と実際の事業・職業活動が一致するか確認します。購入機能がなければ、アカウント設定ガイドの購入機能による住所要件には該当しません。事業化、サブスクリプション、販売開始前に住所空欄の扱いを見直します。事業者確認では別途、連絡先の公開が必要になることがあります。 |
| 該当なし | 無料・取引なしの案では有料向けの期限を約束しません。有料製品やアプリ内取引では、§3.4 で問い合わせに 3 営業日以内、Google が緊急とした案件には 24 時間以内の応答が必要です。 |
| 要確認 | §4.3、§4.8 に沿い、アクセス、同意、安全な取り扱い、保存期間、権限を、画面・提出物・掲載文・ポリシーと照合します。機密情報は保存時と送信時の保護を確認します。端末内保存だけで暗号化済みとは判断できません。HTTP 再読み込みと利用者のログは別に確認します。 |
| 要確認 | ソフトウェア、アイコン、画像、ロゴについて、§5〜6 の配布・宣伝を含む権利を確認します。ビルドには [LICENSE](../../LICENSE) と、`@peculiar` 4 件の MIT および `asn1js` の BSD-3-Clause を収めた `THIRD_PARTY_NOTICES.txt` が含まれます。最終 ZIP で両方を確認してください。 |
| 要確認 | 掲載停止、拒否、配布済み製品への義務の継続（§7）、Google による利用統計（§9）、開発者からの終了時の 30 日前の通知と認証情報の使用停止を含む契約終了（§10）、違反、権利侵害、第三者請求に対する防御・補償義務の可能性（§13.1）を確認します。規約への同意は担当者本人が判断します。ポリシーの公開前に Limited Use の表明内容も確認してください。 |
| 要確認 | 最終 ZIP の直下にある `manifest.json`、新しい版番号、両言語、通常版の権限、スクリプト、アイコン、権利表示を確認します。テスト、ビルド用ツール、認証情報、署名鍵、プロファイル、ログ、不要ファイルを除外します。[過去の試験](measurements.md)と提出候補の新規プロファイルでの動作を照合し、版、環境、結果を記録します。 |
| 要確認 | ログアウト時のリンク、英日プレビュー、画像、カテゴリ、価格、地域、公開範囲と時期を確認します。審査後の手動公開は承認後 30 日以内に行い、期限を過ぎると下書きに戻ります。審査指摘、対象版、修正、再申請状況は非公開で記録します。更新時は権限、データの流れ、申告・ポリシー、英日原稿を比較し、新 ZIP では版番号を上げ、変更した取り扱いを開示します。 |

## 参照資料

2026年12月17日に確認しました。契約・ポリシーは義務の根拠、ダッシュボードのガイドと画像は操作や表示の参考です。画面例の文字数制限は現行画面で再確認してください。公開範囲、連絡窓口、素材の案はプロジェクトの判断です。

| 公式資料 | 確認箇所 |
| --- | --- |
| [Developer Agreement](https://developer.chrome.com/docs/webstore/program-policies/terms) | §3.4、4.3、4.8、5〜7、9、10、13.1。担当者の義務は確認表を参照。 |
| [Program Policies](https://developer.chrome.com/docs/webstore/program-policies) · [Privacy](https://developer.chrome.com/docs/webstore/program-policies/privacy) · [Limited Use](https://developer.chrome.com/docs/webstore/program-policies/limited-use) | 正確な表示、目的、提供先、用途と人による閲覧の制限、明示的な表明。 |
| [Disclosure](https://developer.chrome.com/docs/webstore/program-policies/disclosure-requirements) · [Handling](https://developer.chrome.com/docs/webstore/program-policies/data-handling) · [Permissions](https://developer.chrome.com/docs/webstore/program-policies/permissions) · [User Data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq) | 開示・同意、安全管理、最小権限。FAQ 問 2〜4、7〜10、12〜14 の端末内処理、閲覧、ポリシーの公開。 |
| [Google Privacy Policy](https://policies.google.com/privacy?hl=ja) · [Storage API](https://developer.chrome.com/docs/extensions/reference/api/storage) | Google の収集、用途、共有、保持、利用者の管理方法。Chrome の local と session の保存期間。 |
| [Registration](https://developer.chrome.com/docs/webstore/register/) · [Account setup](https://developer.chrome.com/docs/webstore/set-up-account) · [2-Step Verification](https://developer.chrome.com/docs/webstore/program-policies/two-step-verification) · [Trader FAQ](https://developer.chrome.com/docs/webstore/program-policies/trader-verification-faq) | 登録、連絡先確認、購入機能、住所、事業者区分。 |
| [Name](https://developer.chrome.com/docs/extensions/reference/manifest/name) · [Description](https://developer.chrome.com/docs/extensions/reference/manifest/description) · [Listing](https://developer.chrome.com/docs/webstore/cws-dashboard-listing) · [Categories](https://developer.chrome.com/docs/webstore/best-practices) · [Images](https://developer.chrome.com/docs/webstore/images) | メタデータ、言語、リンク、掲載画像。[詳細説明の文字数](https://developer.chrome.com/static/docs/webstore/cws-dashboard-listing/image/detailed-description-the-f8b5c9fda04b9.png)と[言語別画像の形式](https://developer.chrome.com/static/docs/webstore/cws-dashboard-listing/image/localize-screenshots-vid-9838a953fc5b7.png)も参照。 |
| [Privacy practices](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy) · [Test instructions](https://developer.chrome.com/docs/webstore/cws-dashboard-test-instructions) | 公式画面例の[目的](https://developer.chrome.com/static/docs/webstore/cws-dashboard-privacy/image/screenshot-the-single-p-9f95a66fd43d9.png)、[権限](https://developer.chrome.com/static/docs/webstore/cws-dashboard-privacy/image/screenshot-the-permissio-09572eee8a7c6.png)、[リモートコード](https://developer.chrome.com/static/docs/webstore/cws-dashboard-privacy/image/screenshot-the-remote-co-1992d371e11a8.png)、[データと宣誓](https://developer.chrome.com/static/docs/webstore/cws-dashboard-privacy/image/screenshot-data-certifi-1955439870c37.png)、[審査手順](https://developer.chrome.com/static/docs/webstore/cws-dashboard-test-instructions/image/test-instructions.png)。 |
| [Publish](https://developer.chrome.com/docs/webstore/publish/) · [Distribution](https://developer.chrome.com/docs/webstore/cws-dashboard-distribution) · [Review](https://developer.chrome.com/docs/webstore/review-process/) · [Update](https://developer.chrome.com/docs/webstore/update) | ZIP、公開範囲、地域、審査、手動公開。審査には数日から数週間かかることがあり、承認や公開日は保証できません。 |
