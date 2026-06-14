// "PicoRuby on Even G2" — JS/TS shell.
//
// It (1) sets up the Even Hub page, (2) exposes a bridge `window.G2` that covers
// most of the SDK so Ruby can use it, and (3) loads PicoRuby.wasm and runs
// `app.rb`. Two tricks make PicoRuby coexist with the SDK in the WebView (see
// README "How it works"): load picoruby.js out of Vite's module graph, and drive
// the VM with a gentle requestAnimationFrame pump (not the official busy loop).

import {
  waitForEvenAppBridge,
  TextContainerProperty,
  ImageContainerProperty,
  CreateStartUpPageContainer,
  TextContainerUpgrade,
  ImageRawDataUpdate,
  RebuildPageContainer,
  OsEventTypeList,
  ImuReportPace,
} from '@evenrealities/even_hub_sdk'
import RUBY from './app.rb?raw'

const bridge = await waitForEvenAppBridge()

// Full-screen text container (id 1). The image container (id 2) is added on
// demand via imageMode() so it never overlaps the text pages.
const text = new TextContainerProperty({
  xPosition: 0, yPosition: 0, width: 576, height: 288,
  borderWidth: 0, borderColor: 5, paddingLength: 6,
  containerID: 1, containerName: 'text',
  content: 'PicoRuby loading…', isEventCapture: 1,
})
const imgContainer = new ImageContainerProperty({
  xPosition: 144, yPosition: 84, width: 288, height: 120,
  containerID: 2, containerName: 'img',
})
const created = await bridge.createStartUpPageContainer(
  new CreateStartUpPageContainer({ containerTotalNum: 1, textObject: [text] }),
)
if (created !== 0) console.error('createStartUpPageContainer failed:', created)

// GPS (works on installed Beta/Public builds; not over QR sideload).
let location: { lat: number; lon: number } | null = null
if ('geolocation' in navigator) {
  const opts: PositionOptions = { enableHighAccuracy: false, timeout: 20000, maximumAge: 60000 }
  const onPos = (p: GeolocationPosition) => {
    location = { lat: p.coords.latitude, lon: p.coords.longitude }
  }
  navigator.geolocation.getCurrentPosition(onPos, () => {}, opts)
  navigator.geolocation.watchPosition(onPos, () => {}, opts)
}

// launch source (fires once at startup)
let launchSrc = ''
bridge.onLaunchSource(s => {
  launchSrc = String(s)
})

// Ruby-registered callbacks (filled in by g2.onEvent / onImu / onAudio / onStatus)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyFn = (...a: any[]) => any
let tapCb: AnyFn | null = null
let imuCb: AnyFn | null = null
let audioCb: ((bytes: number) => void) | null = null
let statusCb: AnyFn | null = null

bridge.onDeviceStatusChanged(status => {
  statusCb?.(status)
})

// canvas -> PNG bytes (the SDK decodes + greyscales)
async function canvasPng(
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  w = 288,
  h = 120,
): Promise<number[]> {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')
  if (!ctx) return []
  draw(ctx, w, h)
  const blob = await new Promise<Blob | null>(res => c.toBlob(res, 'image/png'))
  if (!blob) return []
  return Array.from(new Uint8Array(await blob.arrayBuffer()))
}

// ── Bridge for Ruby (JS.global[:G2]) ────────────────────────────────────────
// Names must avoid Ruby/JS::Object built-ins (load/exit/call/fetch/send) or they
// bypass method_missing. Async methods return Promises — Ruby uses `.await` in a Task.
const G2 = {
  // display + input
  setText: (s: unknown) =>
    bridge
      .textContainerUpgrade(new TextContainerUpgrade({ containerID: 1, containerName: 'text', content: String(s) }))
      .catch(e => console.error(e)),
  onEvent: (cb: AnyFn) => {
    tapCb = cb
  },
  // persistence (localStorage; survives restart). `read`, not `load` (Kernel#load).
  store: (k: unknown, v: unknown) => bridge.setLocalStorage(String(k), String(v)),
  read: (k: unknown) => bridge.getLocalStorage(String(k)),
  // info
  device: () => bridge.getDeviceInfo(),
  user: () => bridge.getUserInfo(),
  location: () => location,
  launchSource: () => launchSrc,
  // motion
  imu: (on: unknown) => bridge.imuControl(!!on, ImuReportPace.P300),
  onImu: (cb: AnyFn) => {
    imuCb = cb
  },
  // microphone (needs g2-microphone permission)
  mic: (on: unknown) => bridge.audioControl(!!on),
  onAudio: (cb: (bytes: number) => void) => {
    audioCb = cb
  },
  // device status changes (battery/wearing/charging/connect)
  onStatus: (cb: AnyFn) => {
    statusCb = cb
  },
  // exit + low-level escape hatch
  quit: () => bridge.shutDownPageContainer(1),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  native: (method: unknown, params: unknown) => (bridge as any).callEvenApp(String(method), params),
  // images: rebuild the page to add/remove the image container (so it never
  // occludes text pages), then draw into it.
  imageMode: (on: unknown) =>
    on
      ? bridge.rebuildPageContainer(
          new RebuildPageContainer({ containerTotalNum: 2, textObject: [text], imageObject: [imgContainer] }),
        )
      : bridge.rebuildPageContainer(new RebuildPageContainer({ containerTotalNum: 1, textObject: [text] })),
  image: (bytes: unknown) =>
    bridge.updateImageRawData(
      new ImageRawDataUpdate({ containerID: 2, containerName: 'img', imageData: bytes as number[] }),
    ),
  imageTest: async () => {
    const png = await canvasPng((ctx, w, h) => {
      ctx.fillStyle = '#666'
      ctx.fillRect(0, 0, w, h)
      ctx.strokeStyle = '#fff'
      ctx.lineWidth = 6
      ctx.strokeRect(3, 3, w - 6, h - 6)
      ctx.fillStyle = '#fff'
      ctx.font = 'bold 44px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('Ruby G2', w / 2, h / 2)
    })
    return bridge.updateImageRawData(
      new ImageRawDataUpdate({ containerID: 2, containerName: 'img', imageData: png }),
    )
  },
  // make an offscreen canvas; Ruby draws on it with the real Canvas 2D API
  canvas: (w: unknown, h: unknown) => {
    const c = document.createElement('canvas')
    c.width = Number(w)
    c.height = Number(h)
    return c
  },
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

// Event routing. CLICK_EVENT === 0 and protobuf drops zero-value fields, so
// coalesce eventType with ?? 0 only when sysEvent exists. Double-tap exits.
bridge.onEvenHubEvent(
  (event: {
    sysEvent?: { eventType?: number; imuData?: { x?: number; y?: number; z?: number } }
    textEvent?: { eventType?: number }
    audioEvent?: { audioPcm?: Uint8Array }
  }) => {
    const sys = event.sysEvent
    const sysType = sys != null ? (sys.eventType ?? 0) : null
    const textType = event.textEvent?.eventType ?? null

    if (sys?.imuData && sysType === OsEventTypeList.IMU_DATA_REPORT) {
      const d = sys.imuData
      imuCb?.(d.x ?? 0, d.y ?? 0, d.z ?? 0)
      return
    }
    const pcm = event.audioEvent?.audioPcm
    if (pcm) {
      audioCb?.(pcm.length)
      return
    }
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
  },
)

// ── Load PicoRuby.wasm and run app.rb ───────────────────────────────────────
async function startPicoRuby(code: string) {
  // (1) Load picoruby.js out of Vite's module graph (Vite dev forbids importing
  //     /public from src). Inject a module <script> that imports it for us.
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

  // (2) Adaptive requestAnimationFrame pump: run a little each frame then yield;
  //     break out early when idle so it costs ~0 while waiting.
  const TICK = 4
  const BUSY_CAP_MS = 12
  const BATCH = 32
  const IDLE_BATCH_MS = 0.3
  let lastTick = performance.now()
  const frame = () => {
    const now = performance.now()
    let c = 0
    while (now - lastTick >= TICK && c < 10) {
      mod._mrb_tick_wasm()
      lastTick += TICK
      c++
    }
    if (now - lastTick >= TICK) lastTick = now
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
      if (performance.now() - t < IDLE_BATCH_MS) break
    }
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
}

startPicoRuby(RUBY).catch(e => {
  const msg = (e as Error)?.message ?? String(e)
  G2.setText('PicoRuby failed:\n' + msg.slice(0, 120))
})

const appEl = document.querySelector<HTMLDivElement>('#app')
if (appEl) {
  appEl.innerHTML =
    '<main style="margin:auto;padding:24px;color:#E5E5E5;font:14px system-ui;">PicoRuby on Even G2 — output shows on the glasses</main>'
}
