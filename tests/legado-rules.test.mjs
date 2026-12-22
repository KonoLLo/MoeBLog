import * as addresses from '../web/src/lib/legadoAddress.ts'
import { shencouCover } from '../web/src/lib/shencouCover.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { jsonPath, combine } from '../web/src/lib/legadoRules.ts'
test('路径支持切片、递归、过滤及通配，拒绝执行脚本', () => {
  const root = {
    data: [
      { id: 0, price: 2 },
      { id: 1, price: 3 },
    ],
  }
  assert.deepEqual(jsonPath(root, '$.data[*].id'), [0, 1])
  assert.deepEqual(jsonPath(root, '$..id'), [0, 1])
  assert.deepEqual(jsonPath(root, '$.data[?(@.price>=3)].id'), [1])
  assert.deepEqual(jsonPath(root, '$.data[0:1].id'), [0])
  assert.equal(jsonPath(root, '$.data[-1].id'), 1)
  assert.equal(jsonPath(root, '$.data[-3].id'), '')
  assert.equal(jsonPath(root, '$.data[?(evil())]'), '')
  assert.equal(jsonPath(root, '$.constructor'), '')
})
test('JSON 数组多下标保留指定顺序，忽略越界项并区分带逗号的字段名', () => {
  const root = { rows: [{ id: 0 }, { id: 1 }, { id: 2 }], '0,1': '字段' }
  assert.deepEqual(jsonPath(root, '$.rows[-1, 0, 8].id'), [2, 0])
  assert.equal(jsonPath(root, "$['0,1']"), '字段')
})

test('组合符保持引号和括号中的原文', () => {
  assert.deepEqual(combine('[class="a||b"]@text||a@title'), {
    left: '[class="a||b"]@text',
    right: 'a@title',
    op: '||',
  })
})

test('并行提取书目时每行的 @put 和 @get 独立', async () => {
  const { readFileSync } = await import('node:fs')
  const { runInNewContext } = await import('node:vm')
  const ts = await import('typescript')
  const text = readFileSync(new URL('../web/src/lib/bookSource.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(text + '\nexport { pickBooks }', {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const exports = {}
  runInNewContext(outputText, {
    exports, URL,
    require: (name) => (name === './shencouCover' ? { shencouCover } : name === './legadoRules' ? { jsonPath, combine } : name === './legadoAddress' ? addresses : {}),
  })
  const rows = await exports.pickBooks(
    { src: {}, rt: { state: { variable: '', loginHeader: '', loginInfo: {} }, books: new Map() }, book: { type: 8, values: {} } },
    [
      { id: 'one', name: '甲' },
      { id: 'two', name: '乙' },
    ],
    {
      name: '@put:{"key":"$.id"}$.name',
      bookUrl: '@get:{key}',
    },
    'https://example.org',
  )
  assert.deepEqual(
    Array.from(rows, (x) => x.url),
    ['https://example.org/one', 'https://example.org/two'],
  )
})
