/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_LIVE2D_BASE?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
