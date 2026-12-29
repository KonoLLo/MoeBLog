import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { parse } from 'vue/compiler-sfc'

const root = fileURLToPath(new URL('../', import.meta.url))
const roots = ['src', 'shared', 'web/src']
const files = new Set(roots.flatMap(dir =>
  readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => relative(root, join(entry.parentPath, entry.name)).split(sep).join('/')),
))

function moduleNames(file) {
  let source = readFileSync(join(root, file), 'utf8')
  if (file.endsWith('.vue')) {
    const { descriptor, errors } = parse(source, { filename: file })
    assert.deepEqual(errors, [], file)
    source = [descriptor.script?.content, descriptor.scriptSetup?.content].join('\n')
  }
  return ts.preProcessFile(source, true, true).importedFiles.map(entry => entry.fileName)
}

test('本地模块引用大小写一致，前端和 Worker 仅通过 shared 复用源码', () => {
  const errors = []
  for (const file of files) {
    if (!/\.(?:vue|ts)$/.test(file)) continue
    const layer = roots.find(dir => file.startsWith(dir + '/'))
    for (const specifier of moduleNames(file)) {
      const name = specifier.split('?')[0]
      let base
      if (name.startsWith('@/')) base = 'web/src/' + name.slice(2)
      else if (name.startsWith('@shared/')) base = 'shared/' + name.slice(8)
      else if (name.startsWith('.')) base = join(dirname(file), name).split(sep).join('/')
      else continue

      // Windows 也用文件清单精确匹配，提前发现部署到大小写敏感环境后才会暴露的问题。
      const target = [base, base + '.ts', base + '/index.ts', base + '.js'].find(path => files.has(path))
      if (!target) errors.push(file + ' → ' + specifier + ' 找不到对应文件')
      else if (!target.startsWith(layer + '/') && !target.startsWith('shared/')) {
        errors.push(file + ' → ' + target + ' 跨目录依赖')
      }
    }
  }
  assert.deepEqual(errors, [])
})
