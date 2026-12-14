/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_TAVERN_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
