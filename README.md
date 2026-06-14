# PicoRuby on Even G2

[日本語版 README →](README.ja.md)

A runnable example of writing an [Even Realities **G2**](https://www.evenrealities.com/)
smart‑glasses app in **Ruby**, using [PicoRuby](https://github.com/picoruby/picoruby)
compiled to WebAssembly ([`@picoruby/wasm-wasi`](https://www.npmjs.com/package/@picoruby/wasm-wasi))
running inside an [Even Hub](https://hub.evenrealities.com/) app.

You edit **one Ruby file** ([`app/src/app.rb`](app/src/app.rb)) and it runs on the glasses.

> Unofficial / experimental. Not affiliated with Even Realities or PicoRuby.
> For trivial tools, plain TypeScript is lighter — PicoRuby adds ~1.3 MB of wasm
> and a per‑frame VM pump. Use Ruby where Ruby earns its keep.

## What the demo does — an 11‑page API tour

The sample is a paged tour that exercises **every feature the bridge exposes**,
all driven from Ruby. Swipe **up/down** to change page, **tap** for the page's
action, **double‑tap** to exit.

![The Storage page — the on-glasses display is 576×288, green on black](docs/storage-page.png)

<sub>The Storage page (tap to +1, persisted) rendered at the glasses' native 576×288.</sub>

| # | Page | Shows |
|---|------|-------|
| 1 | Welcome | launch source; the controls |
| 2 | Time | `JS.global[:Date]`; a 1‑per‑second tick (proof the async pump runs) |
| 3 | Device / User | `getDeviceInfo` / `getUserInfo` |
| 4 | Ruby / Math | pure Ruby: `reduce`, `Math.sqrt`, `map` |
| 5 | Storage | `localStorage` counter — **tap to +1, persists across restarts** |
| 6 | Network | `fetch` an external API (tap to load) |
| 7 | Motion (IMU) | live accelerometer x/y/z |
| 8 | Battery | battery % (the only reliable status field on this build) |
| 9 | Microphone | toggle mic; live audio‑frame counter |
| 10 | Image | **drawn from Ruby with the Canvas 2D API** (rect / line / text), tap to redraw |
| 11 | GPS | current location (installed builds only) |

It demonstrates the two execution modes side by side: the **synchronous**
callback (`onEvent` — tap/swipe handled in place) and an **async** `Task`
(per‑second loop doing `sleep`, `fetch`, persistence — driven by the pump).

## Requirements

- An Even Realities **G2** + the **Even Realities** phone app (v2.1.1+), with a
  **developer name** set at <https://hub.evenrealities.com/> (Settings → Edit profile).
- Either **Docker** (recommended — no Node needed on the host) **or** Node.js 18+.
- Your phone and your computer on the **same Wi‑Fi** (for QR sideloading).

## Quick start (Docker)

```bash
docker compose up           # builds the image, installs deps, runs the dev server
# dev server: http://localhost:5173  (and http://<your-LAN-ip>:5173 for the phone)
```

Edit `app/src/app.rb` — Vite hot‑reloads onto the glasses.

## Quick start (without Docker)

```bash
cd app
npm install
npm run dev                 # http://localhost:5173
```

## Run it on the glasses (sideload)

Sideloading shows your local dev build on the real glasses — no upload needed.

1. Make sure the dev server is running and reachable from your phone
   (same Wi‑Fi; the server binds to `0.0.0.0:5173`).
2. Generate a QR pointing at your machine's LAN IP:
   ```bash
   # Docker:
   docker compose run --rm dev npx evenhub qr --url http://<your-LAN-ip>:5173
   # or without Docker:
   cd app && npx evenhub qr --url http://<your-LAN-ip>:5173
   ```
3. In the **Even Realities** app: **Hub** tab → **top‑right account icon** →
   developer / **prototype mode** → scan the QR.

The app starts on your glasses. Note: **GPS, network and microphone permissions
are only granted to *installed* builds** — over QR sideload those pages show
"no fix / failed", which is expected. Everything else works sideloaded.

## Package & install (.ehpk)

To run it untethered (no dev server), build a package and upload it.

```bash
# Docker:
docker compose run --rm dev sh -c "npm run build && npm run pack"
# without Docker:
cd app && npm run build && npm run pack
# -> app/picoruby-g2.ehpk
```

Then at <https://hub.evenrealities.com/> → **My projects** → upload the `.ehpk`.
Set the status to **Private** (just you, no review) or **Beta** (invite testers),
and install from the phone app. Edit [`app/app.json`](app/app.json) first — change
`package_id` / `name`, and trim the `permissions` you don't use.

## The Ruby API (`JS.global[:G2]`)

Every method the sample uses:

```ruby
g2 = JS.global[:G2]

# display + input
g2.setText("hello")               # draw text
g2.onEvent { |type| ... }         # "tap" / "up" / "down"  (double-tap exits, in JS)

# persistence (localStorage; survives restart). `read`, not `load` (Kernel#load!)
g2.store("key", "value")          # Promise<bool>
g2.read("key").await              # Promise<string>   (.await only inside a Task)

# info
g2.device.await                   # { model:, status: { batteryLevel:, ... }, ... }
g2.user.await                     # { name:, country:, ... }
g2.launchSource                   # how the app was opened
g2.location                       # { lat:, lon: } or nil   (installed builds)

# motion / audio
g2.imu(true);   g2.onImu { |x, y, z| ... }     # accelerometer
g2.mic(true);   g2.onAudio { |bytes| ... }     # PCM frames (needs g2-microphone)

# device status changes
g2.onStatus { |s| ... }           # battery/charging changes

# images (drawn from Ruby with the real Canvas 2D API)
g2.imageMode(true).await          # add the image region (rebuilds the page)
cv  = g2.canvas(288, 120)
ctx = cv.getContext("2d")
ctx[:fillStyle] = "#555"; ctx.fillRect(0, 0, 288, 120)
ctx.beginPath; ctx.moveTo(0,0); ctx.lineTo(288,120); ctx.stroke
ctx[:fillStyle] = "#fff"; ctx[:font] = "bold 34px sans-serif"; ctx.fillText("hi", 144, 60)
g2.show(cv)                       # encode to PNG, show it
g2.imageMode(false).await         # remove the image region

# misc
g2.quit                           # close the app
```

`JS.global` / `JS.document` also give Ruby the raw browser API (`fetch`,
`setTimeout`, `JS.global[:Date]`, …) — see the example's network page.

## How it works (the two non‑obvious bits)

The glasses display is driven by the Even SDK running as JavaScript in the
phone's WebView. Making the PicoRuby VM coexist with it needs two tricks
(both in [`app/src/main.ts`](app/src/main.ts)):

1. **Drive the VM with `requestAnimationFrame`, not the official busy loop.**
   PicoRuby's `init.iife.js` pumps the VM with a `setTimeout(0)` loop that hogs
   the single main thread — so the SDK's tap/swipe delivery (and rendering)
   never gets a turn and the glasses stop responding. Instead we load
   `picoruby.js` ourselves and run the VM a little each animation frame, then
   yield. We also break out early when the VM is idle, so it costs ~0 while
   waiting (good for battery).

2. **Load `picoruby.js` out of Vite's module graph.** Vite dev refuses to let
   `src/` import a file from `/public` ("can only be referenced via HTML tags").
   So we inject a `<script type="module">` at runtime that dynamically imports
   `/picoruby/picoruby.js` and hands the module back.

Other gotchas worth knowing:

- **Bridge method names must avoid Ruby/JS built‑ins** (`load`, `exit`, `fetch`,
  `call`, `send`, `p`…). `g2.load(...)` would call Ruby's `Kernel#load` instead
  of your bridge method. (That's why this demo uses `read`, not `load`.)
- **Synchronous vs async.** Event callbacks (`onEvent`/`onImu`/`onAudio`) run
  synchronously and **cannot** `sleep` / `.await`. Anything that waits (`read`,
  `store`, `device`, `fetch`, `sleep`, `imageMode`) must run inside a `Task`.
- **`imageData` is encoded PNG/JPEG bytes** — the SDK decodes and converts to the
  glasses' 4‑bit greyscale. `g2.show` does the canvas→PNG step for you.
- **Only `batteryLevel` is reliable** in DeviceStatus on this build;
  wearing/charging/connect were not populated.
- Black is invisible on the glasses (black background); use light fills/strokes.

## Project layout

```
Dockerfile, docker-compose.yml   # dev/build env (Node not required on host)
app/
  app.json                       # Even Hub manifest (package_id, name, permissions)
  src/main.ts                    # JS shell: full window.G2 bridge + loader + pump
  src/app.rb                     # ← your Ruby program (the API tour — edit this)
  copy-picoruby.mjs              # copies the wasm runtime into public/picoruby/
```

The PicoRuby wasm runtime is pulled from npm (`@picoruby/wasm-wasi`, pinned) at
`npm install` and copied into `public/` at build time — it is not committed.

## Credits

- [PicoRuby](https://github.com/picoruby/picoruby) — mruby‑based Ruby + the
  `@picoruby/wasm-wasi` browser runtime (HASUMI Hitoshi).
- [Even Hub SDK](https://hub.evenrealities.com/docs) — Even Realities.

## License

MIT — see [LICENSE](LICENSE).
