// Minimal "PicoRuby on Even G2" example.
//
// This file is the thin JS/TS shell. It:
//   1. sets up the Even Hub page (a text area + an image area),
//   2. exposes a small bridge `window.G2` that Ruby calls,
//   3. loads PicoRuby.wasm and runs `app.rb`.
//
// Two non-obvious things are required to make PicoRuby cooperate with the
// Even SDK inside the phone WebView (see README "How it works"):
//   - Load picoruby.js "out of graph" (Vite forbids importing /public from src).
//   - Drive the Ruby VM with a gentle requestAnimationFrame pump (the official
//     loader's busy loop starves the SDK's tap/swipe events).

import {
  waitForEvenAppBridge,
  TextContainerProperty,
  ImageContainerProperty,
  CreateStartUpPageContainer,
  TextContainerUpgrade,
  ImageRawDataUpdate,
  OsEventTypeList,
} from '@evenrealities/even_hub_sdk'
// The Ruby program, imported as a string at build time (Vite ?raw).
import RUBY from './app.rb?raw'

const bridge = await waitForEvenAppBridge()

// Page layout: image on top (id 2), text on the bottom (id 1) — no overlap.
const text = new TextContainerProperty({
  xPosition: 0, yPosition: 156, width: 576, height: 132,
  borderWidth: 0, borderColor: 5, paddingLength: 6,
  containerID: 1, containerName: 'text',
  content: 'PicoRuby loading…', isEventCapture: 1,
})
const image = new ImageContainerProperty({
  xPosition: 144, yPosition: 12, width: 288, height: 132,
  containerID: 2, containerName: 'img',
})
const created = await bridge.createStartUpPageContainer(
  new CreateStartUpPageContainer({ containerTotalNum: 2, textObject: [text], imageObject: [image] }),
)
if (created !== 0) console.error('createStartUpPageContainer failed:', created)

// ── Bridge that Ruby calls as JS.global[:G2] ────────────────────────────────
// Method names must NOT collide with Ruby/JS built-ins (e.g. `load`, `exit`,
// `fetch`) or they bypass method_missing. Async ones return Promises — Ruby
// must `.await` them inside a Task (the synchronous onEvent callback can't).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyFn = (...a: any[]) => any
let tapCb: AnyFn | null = null

const G2 = {
  // draw text into the bottom text container
  setText: (s: unknown) =>
    bridge
      .textContainerUpgrade(new TextContainerUpgrade({ containerID: 1, containerName: 'text', content: String(s) }))
      .catch(e => console.error(e)),
  // register the tap/swipe handler. Ruby: g2.onEvent { |type| ... }  (type: "tap"/"up"/"down")
  onEvent: (cb: AnyFn) => {
    tapCb = cb
  },
  // localStorage persistence (survives restarts). Promise<boolean> / Promise<string>.
  store: (k: unknown, v: unknown) => bridge.setLocalStorage(String(k), String(v)),
  read: (k: unknown) => bridge.getLocalStorage(String(k)),
  // make an offscreen canvas; Ruby draws on it with the real Canvas 2D API
  canvas: (w: unknown, h: unknown) => {
    const c = document.createElement('canvas')
    c.width = Number(w)
    c.height = Number(h)
    return c
  },
  // encode a canvas to PNG and show it in the image container
  show: async (canvas: unknown) => {
    const c = canvas as HTMLCanvasElement
    const blob = await new Promise<Blob | null>(res => c.toBlob(res, 'image/png'))
    if (!blob) return undefined
    const bytes = Array.from(new Uint8Array(await blob.arrayBuffer()))
    return bridge.updateImageRawData(
      new ImageRawDataUpdate({ containerID: 2, containerName: 'img', imageData: bytes }),
    )
  },
}
;(window as unknown as { G2: typeof G2 }).G2 = G2

// Input routing. tap/swipe → Ruby; double-tap → exit (kept local so the user can
// always quit even if the Ruby side hangs). CLICK_EVENT === 0 and protobuf drops
// zero-value fields, so coalesce with ?? 0 only when sysEvent exists.
bridge.onEvenHubEvent((event: { sysEvent?: { eventType?: number }; textEvent?: { eventType?: number } }) => {
  const sys = event.sysEvent
  const sysType = sys != null ? (sys.eventType ?? 0) : null
  const textType = event.textEvent?.eventType ?? null
  if (sysType === OsEventTypeList.DOUBLE_CLICK_EVENT || textType === OsEventTypeList.DOUBLE_CLICK_EVENT) {
    bridge.shutDownPageContainer(1)
    return
  }
  if (sysType === OsEventTypeList.CLICK_EVENT) {
    tapCb?.('tap')
    return
  }
  if (textType === OsEventTypeList.SCROLL_TOP_EVENT) {
    tapCb?.('up')
    return
  }
  if (textType === OsEventTypeList.SCROLL_BOTTOM_EVENT) {
    tapCb?.('down')
  }
})

// ── Load PicoRuby.wasm and run app.rb ───────────────────────────────────────
async function startPicoRuby(code: string) {
  // (1) Load picoruby.js "out of Vite's module graph". Vite dev refuses to let
  //     src/ import a /public file ("can only be referenced via HTML tags"), so
  //     inject a module <script> that dynamically imports it and hands it back.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const createModule: any = await new Promise((resolve, reject) => {
    ;(window as unknown as { __pr?: (m: unknown) => void }).__pr = resolve
    const s = document.createElement('script')
    s.type = 'module'
    s.textContent = "const m = await import('/picoruby/picoruby.js'); window.__pr(m.default || m);"
    s.onerror = () => reject(new Error('failed to load /picoruby/picoruby.js'))
    document.head.appendChild(s)
  })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mod: any = await createModule()
  mod.ccall('picorb_init', 'number', [], [])
  mod.ccall('picorb_create_task', 'number', ['string'], [code])

  // (2) Adaptive requestAnimationFrame pump.
  //   - The official init.iife.js drives the VM with a setTimeout(0) busy loop
  //     that hogs the main thread, so the Even SDK's tap/swipe events never run.
  //   - Here we run a little each animation frame, then yield. We also break out
  //     early when the VM is idle so we don't burn CPU/battery while waiting.
  const TICK = 4 // MRB_TICK_UNIT
  const BUSY_CAP_MS = 12 // max ms/frame when busy (keep < ~16ms so the SDK breathes)
  const BATCH = 32
  const IDLE_BATCH_MS = 0.3
  let last = performance.now()
  const frame = () => {
    const now = performance.now()
    let c = 0
    while (now - last >= TICK && c < 10) {
      mod._mrb_tick_wasm()
      last += TICK
      c++
    }
    if (now - last >= TICK) last = now
    const start = performance.now()
    while (performance.now() - start < BUSY_CAP_MS) {
      const t = performance.now()
      let err = false
      for (let i = 0; i < BATCH; i++) {
        if (mod._mrb_run_step() < 0) {
          err = true
          break
        }
      }
      if (err) break
      if (performance.now() - t < IDLE_BATCH_MS) break // idle → yield
    }
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
}

startPicoRuby(RUBY).catch(e => {
  const msg = (e as Error)?.message ?? String(e)
  G2.setText('PicoRuby failed:\n' + msg.slice(0, 120))
})

// Companion (phone) preview — the real UI is on the glasses.
const appEl = document.querySelector<HTMLDivElement>('#app')
if (appEl) {
  appEl.innerHTML =
    '<main style="margin:auto;padding:24px;color:#E5E5E5;font:14px system-ui;">PicoRuby on Even G2 — output shows on the glasses</main>'
}
