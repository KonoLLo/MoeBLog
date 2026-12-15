/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_ASSET_CDN_BASE?: string
  readonly VITE_ASSET_CDN_REF?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
