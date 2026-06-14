// Copy the @picoruby/wasm-wasi runtime (init.iife.js + picoruby.js + picoruby.wasm)
// into public/picoruby/ so main.ts can load it. Runs before dev/build.
import { mkdirSync, copyFileSync, existsSync } from 'node:fs'

const src = 'node_modules/@picoruby/wasm-wasi/dist'
const dst = 'public/picoruby'
if (!existsSync(src)) {
  console.warn(`[copy-picoruby] ${src} not found; run "npm install" first.`)
  process.exit(0)
}
mkdirSync(dst, { recursive: true })
for (const f of ['init.iife.js', 'picoruby.js', 'picoruby.wasm']) {
  copyFileSync(`${src}/${f}`, `${dst}/${f}`)
}
console.log(`copied PicoRuby wasm assets -> ${dst}`)
