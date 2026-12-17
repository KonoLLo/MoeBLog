import test from 'node:test'
import assert from 'node:assert/strict'
import { jsonPath,combine } from '../web/src/lib/legadoRules.ts'
test('路径支持切片、递归、过滤及通配，拒绝执行脚本',()=>{
 const root={data:[{id:0,price:2},{id:1,price:3}]}
 assert.deepEqual(jsonPath(root,'$.data[*].id'),[0,1])
 assert.deepEqual(jsonPath(root,'$..id'),[0,1])
 assert.deepEqual(jsonPath(root,'$.data[?(@.price>=3)].id'),[1])
 assert.deepEqual(jsonPath(root,'$.data[0:1].id'),[0])
 assert.equal(jsonPath(root,'$.data[-1].id'),1)
 assert.equal(jsonPath(root,'$.data[?(evil())]'),'')
 assert.equal(jsonPath(root,'$.constructor'),'')
})
test('组合符保持引号和括号中的原文',()=>{
 assert.deepEqual(combine('[class="a||b"]@text||a@title'),{left:'[class="a||b"]@text',right:'a@title',op:'||'})
})
