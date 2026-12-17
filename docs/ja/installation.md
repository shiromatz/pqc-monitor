# 導入方法

[PQC monitor](../../README.ja.md) · [English](../en/installation.md) · **日本語**

## 必要な環境

- デスクトップ版 Chrome 144 以降。[マニフェスト](../../public/manifest.json)の最低バージョンは、Chrome の [webRequest.SecurityInfo](https://developer.chrome.com/docs/extensions/reference/api/webRequest#type-SecurityInfo) の記載に基づいています。利用できる情報は Chrome のビルドや設定によって異なります。Windows 版 Chrome for Testing 144.0.7559.133 で起動と基本的な TLS 判定を、159.0.8154.107 で[ブラウザー試験の全項目](measurements.md#chrome-の結合テスト)を確認しました。
- ソースからビルドする場合は Node.js 24 以降と npm が必要です。信頼できるビルド済みの拡張があれば、Chrome への読み込みに進めます。

## ビルド

[PQC monitor](https://github.com/shiromatz/pqc-monitor) をローカルに用意し、`package.json` のあるディレクトリで次のコマンドを実行します。

```sh
npm ci
npm run build
```

ビルドのたびに `dist/` が再作成されます。拡張のファイルをコピーし、アイコンを生成して、バックグラウンドのワーカーとポップアップのコードをまとめます。`dist/manifest.json` ができたら読み込めます。利用中はこのディレクトリを移動しないでください。

## 権限の確認

通常ウィンドウでは自動で監視が始まり、接続中は Chrome のデバッグ警告バーが表示されます。`debugger` はタブへの広いアクセスを許可する権限です。入手元が不明な場合は、導入前に[監視処理](../../src/monitor.ts)を確認してください。

| 権限 | 用途 |
| --- | --- |
| `debugger` | 通信と画面遷移の観測、対応する子ターゲットへの接続、証明書情報の取得。HTTPS ページで検査ボタンを押したときは、サイトの Service Worker の一時的な迂回とサイトアイコン取得の短時間の保留にも使用 |
| `tabs` | 既存タブと新規タブの監視対象の判別、ポップアップで表示するタブの特定 |
| `webNavigation` | トップページの遷移、確定した文書 ID、読み込み失敗の検知 |
| `https://*/*` | HTTPS の証明書照会前にサイトへのアクセス権を確認。試験ビルドのみ `webRequest` を追加し、応答の指紋を照合 |
| `storage` | 監視設定をローカルに保存します。デバッガーの接続・再接続の状態と、文書 ID を含む単発検査や監視切断時の判定要約は、タブ ID ごとにセッション内に保存します。 |

解析はブラウザー内で完結します。テレメトリー、外部解析サービス、リモートコードは使用しません。保持期間は[データの取り扱い](architecture.md#データの取り扱い)を参照してください。

## Chrome への読み込み

1. `chrome://extensions/` で「デベロッパー モード」をオンにします。
2. 「パッケージ化されていない拡張機能を読み込む」を押し、ビルドしたマニフェストがある **`dist/` ディレクトリ**を選びます。
3. 初回説明を読み、Chrome の拡張機能メニューで **PQC monitor** をピン留めします。
4. 通常の HTTPS ページを開きます。監視開始前に最初の応答が届いた場合は、一度再読み込みしてください。応答を観測できると、ポップアップに接続先と観測時刻が表示されます。

通常の導入では実験用フラグの変更は不要です。試験用に環境を分ける場合は専用の Chrome プロファイルを使用します。通常ビルドは利用制限のある `securityInfo` を登録しません。`WebRequestSecurityInfo` を有効にした試験ブラウザーでのみ `npm run build -- --security-info` を使えます。通常版に戻すには `npm run build` を実行し、拡張を再読み込みします。

## 更新と削除

ソースを更新したら、もう一度ビルドのコマンドを実行します。`chrome://extensions/` で拡張の再読み込みボタンを押してから、調べたいページを再読み込みします。

全タブで一時停止するにはポップアップの「監視を停止」を押します。Chrome を再起動しても設定は残ります。削除するには `chrome://extensions/` で対象の拡張の「削除」を押します。

[使い方](usage.md) · [仕組み](architecture.md) · [実測とテスト結果](measurements.md) · [よくある質問](faq.md)
