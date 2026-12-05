<p align="center"><a href="../../README.md">English</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.de.md">Deutsch</a> · <a href="README.it.md">Italiano</a> · <a href="README.pt.md">Português</a> · <a href="README.nl.md">Nederlands</a> · <a href="README.pl.md">Polski</a> · <a href="README.ja.md">日本語</a> · <a href="README.zh.md">简体中文</a> · <a href="README.ko.md">한국어</a></p>

<div align="center">

<img src="../logo/png/icone-256.png" alt="BaseCraft" width="128" height="128">

<h1>BaseCraft</h1>

<p><strong>デスクトップ向けデータベースワークベンチ。Microsoft Access の発想を受け継ぐオープンソースアプリケーションです。</strong><br>
テーブル、クエリ、フォーム、レポートを、通常の SQLite データベースのままの単一ファイルで作成できます。<br>
Windows · macOS · Linux</p>

<p>
<a href="../../LICENSE"><img alt="ライセンス: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-EF572C"></a>
<img alt="TypeScript で記述" src="https://img.shields.io/badge/written%20in-TypeScript-364554">
<img alt="Windows · macOS · Linux で動作" src="https://img.shields.io/badge/runs%20on-Windows%20·%20macOS%20·%20Linux-EF572C">
<img alt="アカウント不要、テレメトリなし" src="https://img.shields.io/badge/no%20account-no%20telemetry-364554">
<br>
<a href="https://github.com/gdsolutions-dev/BaseCraft/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/gdsolutions-dev/BaseCraft/actions/workflows/ci.yml/badge.svg"></a>
<a href="https://github.com/gdsolutions-dev/BaseCraft/releases"><img alt="最新リリース" src="https://img.shields.io/github/v/release/gdsolutions-dev/BaseCraft?include_prereleases&label=release"></a>
</p>

<p><a href="https://gdsolutions-dev.github.io/BaseCraft/"><strong>Web サイト</strong></a> · <a href="https://github.com/gdsolutions-dev/BaseCraft/releases">ダウンロード</a> · <a href="https://gdsolutions-dev.github.io/BaseCraft/maquettes/">UI モックアップ</a></p>

<img src="../images/screenshot.png" alt="ボタンと売上グラフを備えた BaseCraft サンプルデータベースのスタートアップメニューフォーム" width="900">

</div>

BaseCraft は、テーブル、クエリ、フォーム、レポート、マクロ、コードといった、小規模なデータアプリケーションを作る Access 流のやり方を、モダンなインターフェイスで、Windows に縛られることなく復活させます。データベースの内容はすべて**単一のファイル**に収まり、そのファイルは通常の SQLite データベースなので、どの SQLite ツールでも開けます。

> **ステータス: 開発初期段階。** ステージ A から F はプレビュー版 0.8.1 で完了しており、Access のインポートも含まれます。1.0 より前に互換性のない変更が入る可能性があります。

## スクリーンショット

<table>
<tr><td align="center"><img src="../images/orders-form.png" alt="サブフォーム付きのフォーム" width="440"><br><sub>サブフォーム付きのフォーム</sub></td><td align="center"><img src="../images/report-preview.png" alt="グループ化と小計を含むレポートのプレビュー" width="440"><br><sub>グループ化と小計を含むレポートのプレビュー</sub></td></tr>
<tr><td align="center"><img src="../images/report-design.png" alt="レポートのデザインビューとプロパティシート" width="440"><br><sub>レポートのデザインビューとプロパティシート</sub></td><td align="center"><img src="../images/query-design.png" alt="クエリのデザイン" width="440"><br><sub>クエリのデザイン</sub></td></tr>
<tr><td align="center"><img src="../images/relationships.png" alt="リレーションシップ" width="440"><br><sub>リレーションシップ</sub></td><td align="center"><img src="../images/datasheet.png" alt="並べ替えとフィルターを適用したデータシート" width="440"><br><sub>並べ替えとフィルターを適用したデータシート</sub></td></tr>
<tr><td align="center"><img src="../images/macro-designer.png" alt="マクロデザイナーとアクションカタログ" width="440"><br><sub>マクロデザイナーとアクションカタログ</sub></td></tr>
</table>

## 背景

デスクトップで構造化データを管理する人は、たいてい次のどちらかに行き着きます。

- **Excel**。フォームによるデータ入力や、関連するデータの扱いには向いていません。
- **Access**。目的は果たせますが、Windows でしか動かず、ネットワーク経由で共有するとファイルが破損しやすい問題があります。

目標は、Excel を使いこなせる人が、コードを書かずに、午後のうちに小さなデータ入力アプリケーションを作れるようにすることです。関連付けたテーブル、入力フォーム、絞り込みクエリ、印刷用の PDF レポートを用意し、同僚に渡せます。

## 原則

- **使い慣れている。** Access と同じオブジェクトの種類と概念を備えています。すべてのオブジェクトにデザインビューと実行ビュー、QBE クエリグリッド、データシート、プロパティシートがあります。
- **データはあなたのもの。** `.basecraft` ファイルは通常の SQLite データベースです。ユーザーテーブルは、あなたが付けた名前のままの本物の SQLite テーブルで、BaseCraft がスキーマにカスタム関数や照合順序を入れることはありません。
- **標準で安全。** クラッシュしてもデータは失われません。メールで受け取ったファイルがコンピューターに害を及ぼすこともありません。
- **個人利用ならインストール不要。** サーバーも Python も追加のランタイムも要りません。
- **多言語対応。** インターフェイスは11言語（英語、フランス語、スペイン語、ドイツ語、イタリア語、ポルトガル語、オランダ語、ポーランド語、日本語、中国語、韓国語）に対応。式はフランス語または英語で表示されます。

## 現在使える機能

- `.basecraft` ファイルの作成と読み込み（バージョン管理されたフォーマットとマイグレーション）
- ハートビート付きの書き込みロック。2 台目のマシンでは読み取り専用で開きます
- ネットワーク共有と同期フォルダー（OneDrive、Dropbox など）の検出
- テーブル: デザインビュー（フィールドの型、キー、複数フィールドのインデックス、テーブルの入力規則、データを失わない変更）、データシートからのテーブルフィールドタブ
- データシート: 入力、並べ替え、フィルター、検索、削除、行単位の保存
- フィールドプロパティ: 書式、既定値、入力規則と入力規則のエラーメッセージ、定型入力、ルックアップフィールド
- 参照整合性とカスケードに対応したリレーションシップウィンドウ、式ビルダー
- Access のセマンティクスに沿った式エンジン（パーサー、評価器、SQLite ジェネレーター）
- クエリ: QBE グリッドと SQL ビュー、選択クエリ、集計クエリ、パラメータークエリ、アクションクエリ
- フォーム: デザインビュー、プロパティシート、コントロール、単票フォーム、帳票フォーム、データシート、マスター/詳細のサブフォーム、オートフォーム
- レポート: バンドデザイナー、グループ化と集計、印刷プレビュー、PDF エクスポートと印刷、オートレポート
- インポート: テキストファイル（区切り文字形式と固定長）と Excel。エクスポート: テキストファイルと Excel。オブジェクトの切り取り、コピー、貼り付け
- リンクテーブル: 別の BaseCraft ファイルや SQLite ファイルのテーブルをリンク、リンクテーブルマネージャー
- リンクされたテキストファイル（CSV、区切り形式、固定長）と Excel シート（`.xlsx`）: 読み取り専用で、ファイルが変更されると更新されます（[docs/linked-files.md](../linked-files.md) を参照）
- 名前を付けて保存、最適化/修復、`.basecraft` ファイルの関連付け
- リボン、ナビゲーションウィンドウ、タブ、ライトテーマとダークテーマ
- ファイル › オプション: ワークステーションの設定（確認、最近使ったデータベース、起動時に開く前回のデータベース、既定のフォルダー）とデータベースのオプション（メニュー、ショートカットメニュー、特殊キー、ステータスバー、タブ、閉じるときに最適化）。さらに Enter キーと方向キー、データシートの枠線・幅・フォント、4 桁の年、検索の既定値、オブジェクト デザイナーの既定値（新しいフィールドの型とサイズ、自動インデックス、自動結合、デザイナーのフォント、選択動作）、既定の印刷余白、名前の自動修正（名前変更の追跡、実行、履歴の記録）、およびプロパティ更新オプション

## ロードマップ

| ステージ | 内容 |
|---|---|
| **A — Excel の置き換え** ✅ | テーブル、リレーションと式、クエリ（QBE + SQL）、フォーム、PDF エクスポート付きレポート、CSV/Excel のインポートとエクスポート、インストーラー |
| **B — 自動化と配布** ✅ | イベント、マクロ、AutoExec、ランタイム モード（`.basecraftr`：デザイン機能なしでデータベースを実行） |
| **C — 共同作業** ✅ | PostgreSQL、SQL Server、SQLite、Access へのリンクテーブル、分割データベースと楽観的ロック付きの共有データファイル、パススルークエリ、サーバーへの移行ウィザード |
| **D — Python** ✅ | VBA の代わりに、BaseCraft のオブジェクトを扱える Python コード（Pyodide）。モジュール、イミディエイトウィンドウ、イベント、式の中の Python 関数、マクロの Python への変換 |
| **E — Access のインポート** ✅ | `.mdb` / `.accdb` のテーブル、データ、リレーションシップ、クエリ、フォーム、レポート、マクロ。リンクテーブルは再リンク、VBA は Python に変換（変換できない部分は TODO で明示）、インポートレポート付き。すべてをファイル自体から読み取ります（Windows、macOS、Linux。保護された VBA プロジェクトは読み取りません）。Microsoft Access（Windows）や、それで作成したエクスポートフォルダーも引き続き使えます |
| **F — フォームとレポートの残りの機能** ✅ | タブオーダー、テーマ、画像、グラフ（ECharts） |
| **G — ブラウザーでの実行** (0.9.0) | Web ブラウザーでフォームとレポートを使用（デザインなし）、PostgreSQL または SQL Server のバックエンド、アカウントと権限 |

予定していないもの: VBA の実行（インポート時に Python に変換）、複数人による同時デザイン、Web ブラウザーでのデザイン、モバイル版。

## ダウンロード

BaseCraft は無料のオープンソースソフトウェアです（[AGPL-3.0](../../LICENSE)）。Windows、macOS、Linux 向けのプレビュービルドは [Releases ページ](https://github.com/gdsolutions-dev/BaseCraft/releases)にあります。初期のプレビュー版ですので、重要なデータはバックアップを取ってください。

- **Windows:** `BaseCraft-x.y.z-win-x64.exe`（インストーラー）または `.zip`（ポータブル版）。ビルドには SARL IN SET の署名が付いています。証明書が新しいため、しばらくは Windows SmartScreen が警告を表示することがあります。その場合は「詳細情報」を選んでから「実行」を選んでください。
- **macOS（Apple シリコン）:** `BaseCraft-x.y.z-mac-arm64.dmg` または `.zip`、Apple による署名・公証済み。Mac（バージョン 0.8.0）で確認したところ、macOS は警告なしで開きます。
- **Linux:** `BaseCraft-x.y.z-linux-amd64.deb`（`sudo apt install ./BaseCraft-x.y.z-linux-amd64.deb`）、`BaseCraft-x.y.z-linux-x86_64.AppImage`（実行権限を付けてから実行）、または `.tar.gz`。ARM64 版もあります: `-linux-arm64.deb`、`-linux-arm64.AppImage`、`-linux-arm64.tar.gz`。**ARM マシンではまだテストしていません。** 問題があれば issue で報告してください。

### ランタイム モード: `.basecraftr` ファイル

Access の `.accdr` と同じく、拡張子 **`.basecraftr`** で保存したデータベースは、BaseCraft で**ランタイム モード**で開きます。デザインビューもデザインツールもなく、Access インポートもなく、実行モードが常にオンで、Shift キーによる起動オプションの回避もできません。ファイル形式は `.basecraft`（通常の SQLite データベース）と同じなので、利用者がインストールするのは BaseCraft だけです。BaseCraft は無料です。

1. **データベースを準備します。** BaseCraft の ファイル › オプション › 現在のデータベース で、**アプリケーション タイトル** を設定し、**フォームの表示** で起動時に表示するフォームを選びます。利用者をフォーム内にとどめたい場合は **ナビゲーション ウィンドウを表示する** をオフにします。`AutoExec` という名前のマクロは、開くたびに起動フォームの後で実行されます。
2. **確認します。** **実行モードで開く** をオンにし、データベースを閉じて開き直します。開くときに Shift キーを押し続けると起動オプションを回避できます。
3. **ランタイム用に保存します。** ファイル › **ランタイム用に保存 (.basecraftr)**。検証済みのコピーが書き出され、お使いのデータベースは開いたままです。デザインには `.basecraft` ファイルを残しておいてください。
4. **`.basecraftr` ファイルを利用者に渡します。** 利用者は [Releases ページ](https://github.com/gdsolutions-dev/BaseCraft/releases)から BaseCraft をインストールします。ダブルクリックするとランタイム モードで開きます（BaseCraft が `.basecraftr` を関連付けます。Linux では `application/x-basecraft-runtime` を宣言します）。
5. **マクロとアクション クエリ：** 各利用者が一度 **コンテンツの有効化** をクリックするか、管理者がフォルダーを信頼済みにします（下記参照）。
6. **複数の利用者：** **データベースの分割** でデータベースを分割し、データ ファイルとフロントエンドを共有フォルダーに置きます。フロントエンドはランタイム用に保存してください。BaseCraft は共有フォルダー上の `.basecraftr` フロントエンドをローカル コピーから開きます。共有フォルダー上のフロントエンドを置き換えると、各端末は次に開くときに新しいバージョンを取得します。
7. **BaseCraft を更新した後：** `.basecraft` を一度開いて更新し、もう一度ランタイム用に保存します。`.basecraftr` データベースは形式を更新せず、更新が必要な場合は開きません。

ランタイム モードはデザインの変更を防ぎますが、データは保護しません。`.basecraftr` ファイルは通常の SQLite データベースのままであり、データベース側で非表示にしない限り、ナビゲーション ウィンドウにはすべてのオブジェクトが表示されます。Access では `.accdb` を `.accdr` に名前変更しますが、BaseCraft では ファイル › ランタイム用に保存 を使います。検証済みのコピー（`VACUUM INTO`）が書き出され、`.basecraft` はデザイン用に開いたままになります。

#### BaseCraft Runtime（別製品）：置き換えられました

別製品の **BaseCraft Runtime**（`BaseCraft-Runtime-x.y.z-<os>-<arch>`）は、**BaseCraft と `.basecraftr` に置き換えられました**。利用者を移行できるよう、このリリースではまだ公開していますが、**次のリリース以降は公開されません**。`.basecraftr` ファイルも開けます（Windows では「プログラムから開く」の一覧に表示され、既定にはなりません。Linux と macOS では `.basecraftr` の副次的なアプリケーションです）。`.basecraftr` と BaseCraft に移行してください。

### マクロ、アクションクエリ、信頼できるフォルダー

開いたデータベース内のマクロとアクションクエリは、セキュリティバーの **コンテンツの有効化**（« Activer le contenu »）をクリックするか、管理者が信頼済みとしたフォルダーにファイルがあるまで、無効のままです。保存済みのアクションクエリを含む、0.3 より前に作成されたデータベースでは、一度だけ確認が表示されます。

管理者は、BaseCraft が読み取るだけのシステムファイルに信頼できるフォルダーを列挙します。

- Windows: `%ProgramData%\BaseCraft\trust.json`
- macOS: `/Library/Application Support/BaseCraft/trust.json`
- Linux: `/etc/basecraft/trust.json`

```json
{ "trustedFolders": [{ "path": "D:\\Bases\\Compta", "subfolders": true }] }
```

このファイルを置くフォルダーは、管理者だけに書き込み権限を付けて作成してください。そうしないと、一般ユーザーが自分のフォルダーを信頼済みにできてしまいます。

## ソースからのビルド

必要なもの: [Node.js](https://nodejs.org/) 24 以降（BaseCraft は組み込みの `node:sqlite` を使用します）。

```sh
npm install
npm run dev        # start the app in development mode
npm test           # unit tests (Vitest)
npm run typecheck  # TypeScript checks
npm run e2e        # end-to-end tests (Playwright + Electron)
npm run dist:win   # Windows installer and zip, in dist/ (run on Windows)
npm run dist:linux # Linux .deb, AppImage and tar.gz (x64 and ARM64), in dist/ (run on Linux)
npm run dist:mac   # macOS dmg and zip (arm64), in dist/ (run on macOS)
npm run dist:runtime:win   # BaseCraft Runtime installer and zip (last release that has it), in dist-runtime/ (run on Windows)
npm run dist:runtime:linux # BaseCraft Runtime .deb, AppImage and tar.gz (x64 and ARM64), in dist-runtime/ (run on Linux)
```

スタック: Electron、React、TypeScript、Vite、Glide Data Grid、SQLite。

## ドキュメント

- [UI モックアップ](https://gdsolutions-dev.github.io/BaseCraft/maquettes/)

## ライセンス

[GNU Affero General Public License v3.0](../../LICENSE)。

Microsoft Access は Microsoft Corporation の商標です。BaseCraft は独立したプロジェクトであり、Microsoft と提携しておらず、Microsoft の承認も受けていません。
