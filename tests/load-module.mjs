import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

// 直接打包真实 TS 入口和依赖，保留项目别名，不在工作区生成构建产物。
export async function loadModule(entry) {
  const { outputFiles } = await build({
    absWorkingDir: fileURLToPath(new URL('../', import.meta.url)),
    entryPoints: [entry],
    alias: { '@': './web/src', '@shared': './shared' },
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
  })
  return import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))
}
