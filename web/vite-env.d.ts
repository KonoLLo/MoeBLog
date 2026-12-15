/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_TAVERN_URL?: string
  readonly VITE_LIVE2D_BASE?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
