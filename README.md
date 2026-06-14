# PicoRuby on Even G2

A minimal, runnable example of writing an [Even Realities **G2**](https://www.evenrealities.com/)
smart‑glasses app in **Ruby**, using [PicoRuby](https://github.com/picoruby/picoruby)
compiled to WebAssembly ([`@picoruby/wasm-wasi`](https://www.npmjs.com/package/@picoruby/wasm-wasi))
running inside an [Even Hub](https://hub.evenrealities.com/) app.

You edit **one Ruby file** ([`app/src/app.rb`](app/src/app.rb)) and it runs on the glasses.

> Unofficial / experimental. Not affiliated with Even Realities or PicoRuby.
> For simple tools, plain TypeScript is lighter — PicoRuby adds ~1.3 MB of wasm and
> a per‑frame VM pump. Use Ruby where Ruby earns its keep.

## What the demo does

- Draws a counter into an image area (top) using the **Canvas 2D API from Ruby**.
- Shows text + an uptime clock (bottom).
- **Tap** the temple/ring to increment the counter; the value is **persisted**
  (survives an app restart). **Double‑tap** exits.

```
        ┌───────────────────┐
        │       ┌─────┐      │   image area (drawn in Ruby)
        │       │  7  │      │
        │       └─────┘      │
        │ PicoRuby on Even G2│   text area
        │ taps 7  (tap=+1)   │
        │ uptime 12s         │
        └───────────────────┘
```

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

The app starts on your glasses. (Network/GPS permissions only matter for
*installed* builds; this demo needs neither.)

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
and install from the phone app. Change `package_id` / `name` in
[`app/app.json`](app/app.json) to your own first.

## The Ruby API (`JS.global[:G2]`)

```ruby
g2 = JS.global[:G2]

g2.setText("hello")               # draw text (bottom area)
g2.onEvent { |type| ... }         # "tap" / "up" / "down"  (double-tap exits, in JS)

g2.store("key", "value")          # persist a string (survives restart)
g2.read("key").await              # read it back  (.await only inside a Task)

cv = g2.canvas(288, 132)          # offscreen canvas
ctx = cv.getContext("2d")         # the real Canvas 2D API, from Ruby:
ctx[:fillStyle] = "#555"; ctx.fillRect(0, 0, 288, 132)
ctx[:strokeStyle] = "#fff"; ctx.strokeRect(5, 5, 278, 122)
ctx.beginPath; ctx.moveTo(0, 0); ctx.lineTo(288, 132); ctx.stroke
ctx[:fillStyle] = "#fff"; ctx[:font] = "bold 40px sans-serif"; ctx.fillText("hi", 144, 66)
g2.show(cv)                       # encode to PNG, show in the image area (top)
```

`JS.global` / `JS.document` give Ruby the whole browser API too (`fetch`,
`setTimeout`, `JS.global[:Date]`, …). See the PicoRuby.wasm docs for details.

## How it works (the two non‑obvious bits)

The glasses display is driven by the Even SDK running as JavaScript on the
phone's WebView. Making the PicoRuby VM coexist with it needs two tricks
(both in [`app/src/main.ts`](app/src/main.ts)):

1. **Drive the VM with `requestAnimationFrame`, not the official busy loop.**
   PicoRuby's `init.iife.js` pumps the VM with a `setTimeout(0)` loop that hogs
   the single main thread — so the SDK's tap/swipe delivery (and rendering)
   never gets a turn, and the glasses stop responding. Instead we load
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
- **Synchronous vs async.** Event callbacks (`onEvent`) run synchronously and
  **cannot** use `sleep` / `.await`. Anything that waits (`read`, `store`,
  `fetch`, `sleep`) must run inside a `Task`.
- **`imageData` is encoded PNG/JPEG bytes** — the SDK decodes and converts to
  the glasses' 4‑bit greyscale. `g2.show` does the canvas→PNG step for you.
- Black is invisible on the glasses (black background); use light fills/strokes.

## Project layout

```
Dockerfile, docker-compose.yml   # dev/build env (Node not required on host)
app/
  app.json                       # Even Hub manifest (package_id, name, permissions)
  src/main.ts                    # JS shell: bridge + PicoRuby loader + rAF pump
  src/app.rb                     # ← your Ruby program (edit this)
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
