/// <reference types="vite/client" />

// Import a .rb file as a string at build time (Vite ?raw)
declare module '*.rb?raw' {
  const content: string
  export default content
}
