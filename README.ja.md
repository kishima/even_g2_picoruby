# PicoRuby on Even G2

[English README →](README.md)

[Even Realities **G2**](https://www.evenrealities.com/) スマートグラスのアプリを
**Ruby** で書く実例です。[PicoRuby](https://github.com/picoruby/picoruby) を
WebAssembly 化した [`@picoruby/wasm-wasi`](https://www.npmjs.com/package/@picoruby/wasm-wasi)
を、[Even Hub](https://hub.evenrealities.com/) アプリの中で動かしています。

**Ruby ファイル1つ**（[`app/src/app.rb`](app/src/app.rb)）を編集するだけで、
グラス上で動きます。

> 非公式・実験的なものです。Even Realities / PicoRuby とは無関係です。
> ごく単純なツールなら素の TypeScript の方が軽量です（PicoRuby は約1.3MBの
> wasm とフレームごとのVM駆動が乗ります）。Ruby が活きる用途で使ってください。

## デモ内容 — 11ページの API ツアー

サンプルは、**ブリッジが公開する全機能**を Ruby から一通り試すページ送り型の
ツアーです。**上下スワイプ**でページ移動、**タップ**でそのページの操作、
**ダブルタップ**で終了します。

![Storageページ — グラスの表示は576×288、黒地に緑](docs/storage-page.png)

<sub>Storageページ（タップで+1・永続化）。グラス実寸の576×288で表示。</sub>

| # | ページ | 試す内容 |
|---|--------|----------|
| 1 | Welcome | 起動元（launch source）／操作説明 |
| 2 | Time | `JS.global[:Date]`／毎秒カウント（非同期pumpが回っている証拠） |
| 3 | Device / User | `getDeviceInfo` / `getUserInfo` |
| 4 | Ruby / Math | 純Ruby：`reduce`・`Math.sqrt`・`map` |
| 5 | Storage | `localStorage` カウンタ — **タップで+1、再起動後も保持** |
| 6 | Network | 外部APIを `fetch`（タップで取得） |
| 7 | Motion (IMU) | 加速度センサ x/y/z のライブ表示 |
| 8 | Battery | バッテリー残量%（このビルドで唯一信頼できる状態値） |
| 9 | Microphone | マイクON/OFF・音声フレーム数のライブ表示 |
| 10 | Image | **RubyからCanvas 2D APIで描画**（矩形/線/文字）、タップで再描画 |
| 11 | GPS | 現在地（インストール版のみ） |

2つの実行モードを並べて示しています：**同期**コールバック（`onEvent` —
タップ/スワイプをその場で処理）と、**非同期**の `Task`（毎秒ループで `sleep`・
`fetch`・永続化を行う＝pumpで駆動）。

## 必要なもの

- Even Realities **G2** ＋ **Even Realities** スマホアプリ（v2.1.1以降）。
  <https://hub.evenrealities.com/> で**開発者名（developer name）**を設定済みのこと
  （Settings → Edit profile）。
- **Docker**（推奨：ホストにNode不要）または Node.js 18+。
- QRサイドロードのため、スマホとPCを**同じWi-Fi**に接続。

## クイックスタート（Docker）

```bash
docker compose up           # イメージのビルド・依存インストール・dev server起動
# dev server: http://localhost:5173  （スマホからは http://<PCのLAN IP>:5173）
```

`app/src/app.rb` を編集すると、Viteのホットリロードでグラスに反映されます。

## クイックスタート（Dockerなし）

```bash
cd app
npm install
npm run dev                 # http://localhost:5173
```

## グラスで動かす（サイドロード）

サイドロードなら、ローカルのdevビルドをアップロードせずに実機表示できます。

1. dev serverが起動していて、スマホから到達できることを確認
   （同じWi-Fi。サーバは `0.0.0.0:5173` で待ち受け）。
2. PCのLAN IPを指すQRを生成：
   ```bash
   # Docker:
   docker compose run --rm dev npx evenhub qr --url http://<PCのLAN-IP>:5173
   # Dockerなし:
   cd app && npx evenhub qr --url http://<PCのLAN-IP>:5173
   ```
3. **Even Realities** アプリで **Hub** タブ → **右上のアカウントアイコン** →
   開発者／**プロトタイプモード** → QRをスキャン。

グラスでアプリが起動します。注意：**GPS・ネットワーク・マイクの権限は
「インストール版」だけに付与されます**。QRサイドロードではこれらのページは
「no fix / failed」と表示されますが、仕様どおりです。他の機能は
サイドロードでも動きます。

## パッケージ化＆インストール（.ehpk）

dev serverなしの単独動作にはパッケージを作ってアップロードします。

```bash
# Docker:
docker compose run --rm dev sh -c "npm run build && npm run pack"
# Dockerなし:
cd app && npm run build && npm run pack
# -> app/picoruby-g2.ehpk
```

<https://hub.evenrealities.com/> の **My projects** で `.ehpk` をアップロード。
状態を **Private**（自分専用・審査なし）か **Beta**（テスター招待）にして、
スマホアプリからインストールします。先に [`app/app.json`](app/app.json) を編集して
`package_id` / `name` を自分のものに変え、使わない `permissions` は削ってください。

## Ruby API（`JS.global[:G2]`）

サンプルが使う全メソッド：

```ruby
g2 = JS.global[:G2]

# 表示・入力
g2.setText("hello")               # テキスト描画
g2.onEvent { |type| ... }         # "tap" / "up" / "down"（ダブルタップは終了＝JS側）

# 永続化（localStorage・再起動後も保持）。`load` ではなく `read`（Kernel#load 衝突回避）
g2.store("key", "value")          # Promise<bool>
g2.read("key").await              # Promise<string>   （.await は Task の中だけ）

# 情報
g2.device.await                   # { model:, status: { batteryLevel:, ... }, ... }
g2.user.await                     # { name:, country:, ... }
g2.launchSource                   # 起動元
g2.location                       # { lat:, lon: } または nil（インストール版）

# モーション・音声
g2.imu(true);   g2.onImu { |x, y, z| ... }     # 加速度
g2.mic(true);   g2.onAudio { |bytes| ... }     # PCMフレーム（g2-microphone権限が必要）

# デバイス状態の変化
g2.onStatus { |s| ... }           # バッテリー/充電の変化

# 画像（RubyからCanvas 2D APIで描画）
g2.imageMode(true).await          # 画像領域を追加（ページを再構築）
cv  = g2.canvas(288, 120)
ctx = cv.getContext("2d")
ctx[:fillStyle] = "#555"; ctx.fillRect(0, 0, 288, 120)
ctx.beginPath; ctx.moveTo(0,0); ctx.lineTo(288,120); ctx.stroke
ctx[:fillStyle] = "#fff"; ctx[:font] = "bold 34px sans-serif"; ctx.fillText("hi", 144, 60)
g2.show(cv)                       # PNGにエンコードして表示
g2.imageMode(false).await         # 画像領域を削除

# その他
g2.quit                           # アプリ終了
```

`JS.global` / `JS.document` からブラウザのAPIもそのまま使えます
（`fetch`・`setTimeout`・`JS.global[:Date]` など）。Networkページ参照。

## 仕組み（つまずきやすい2点）

グラスの表示は、スマホのWebView内でJavaScriptとして動くEven SDKが駆動して
います。PicoRubyのVMをこれと共存させるには2つの工夫が要ります
（どちらも [`app/src/main.ts`](app/src/main.ts) にあります）：

1. **VMの駆動を、公式のビジーループではなく `requestAnimationFrame` で行う。**
   PicoRubyの `init.iife.js` は `setTimeout(0)` のループでVMを回し続け、単一の
   メインスレッドを占有します。するとSDKのタップ/スワイプ配送（と描画）に順番が
   回らず、グラスが反応しなくなります。そこで `picoruby.js` を自前で読み込み、
   毎フレーム少しだけVMを進めて譲ります。アイドル時は早めに抜けるので、待機中の
   コストはほぼ0です（バッテリーに優しい）。

2. **`picoruby.js` をViteのモジュールグラフ外で読み込む。** Vite devは `src/` から
   `/public` のファイルを import するのを拒否します（"can only be referenced via
   HTML tags"）。そこで実行時に `<script type="module">` を注入し、その中で
   `/picoruby/picoruby.js` を動的importして受け取ります。

その他のハマりどころ：

- **ブリッジのメソッド名はRuby/JSの組み込みと衝突させない**（`load`・`exit`・
  `fetch`・`call`・`send`・`p` など）。`g2.load(...)` はRubyの `Kernel#load` を
  呼んでしまい、ブリッジに届きません（だからこのデモは `load` でなく `read`）。
- **同期と非同期。** イベントコールバック（`onEvent`/`onImu`/`onAudio`）は同期で
  動き、`sleep` / `.await` は**使えません**。待ちが入る処理（`read`・`store`・
  `device`・`fetch`・`sleep`・`imageMode`）は `Task` の中で行います。
- **`imageData` はエンコード済みのPNG/JPEGバイト列**です。SDKがデコードして
  グラスの4bitグレースケールに変換します。`g2.show` がcanvas→PNGまでやります。
- このビルドのDeviceStatusで**信頼できるのは `batteryLevel` だけ**でした
  （装着/充電/接続状態は値が入りません）。
- グラスは黒背景なので黒は見えません。明るい塗り/線を使ってください。

## ディレクトリ構成

```
Dockerfile, docker-compose.yml   # dev/build環境（ホストにNode不要）
app/
  app.json                       # Even Hubマニフェスト（package_id・name・権限）
  src/main.ts                    # JSシェル：window.G2 全ブリッジ＋ローダ＋pump
  src/app.rb                     # ← Ruby本体（APIツアー。これを編集）
  copy-picoruby.mjs              # wasmランタイムを public/picoruby/ へコピー
```

PicoRubyのwasmランタイムは `npm install` 時にnpm（`@picoruby/wasm-wasi`・
バージョン固定）から取得し、ビルド時に `public/` へコピーします（リポジトリには
コミットしません）。

## クレジット

- [PicoRuby](https://github.com/picoruby/picoruby) — mrubyベースのRubyと
  `@picoruby/wasm-wasi` ブラウザランタイム（HASUMI Hitoshi 氏）。
- [Even Hub SDK](https://hub.evenrealities.com/docs) — Even Realities。

## ライセンス

MIT — [LICENSE](LICENSE) を参照。
