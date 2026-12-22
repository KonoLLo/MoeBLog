import test from 'node:test'
import assert from 'node:assert/strict'
import {summarizeReaderLoginPreview as preview,LOGIN_PREVIEW_MAX_BYTES} from '../src/lib/readerLoginPreview.ts'
const secret='sensitive-fixture-never-return'
const raw=[{type:'label',name:secret},{type:'text',name:'账号',key:secret,value:secret,hint:secret},{type:'password',name:'密码',value:secret},{type:'select',name:'线路',options:['主线路',secret],value:secret},{type:'toggle',name:'记住登录',value:'true',action:secret},{type:'button',name:'登录',action:`function(){${secret}}`}]
const expected={kind:'static',rows:[{type:'label',label:'说明 1'},{type:'text',label:'账号'},{type:'password',label:'密码'},{type:'select',label:'线路',options:['主线路','选项 2']},{type:'toggle',label:'记住登录'},{type:'button',label:'登录'}]}
test('静态登录预览仅投影固定标签及选项：忽略源 action/key/hint/value/任意文本',()=>{
  for(const value of [JSON.stringify(raw),JSON.stringify({rows:raw})]){
    const result=preview(value,true)
    assert.deepEqual(result,expected)
    assert.ok(!JSON.stringify(result).includes(secret))
    assert.ok(Object.isFrozen(result)&&Object.isFrozen(result.rows)&&Object.isFrozen(result.rows[3].options))
  }
  assert.deepEqual(preview(JSON.stringify([{type:'button',name:'https://fixture.invalid/'+secret,action:'login()'}]),true),{kind:'static',rows:[{type:'button',label:'按钮 1'}]})
})
test('动态或损坏的 JSON、未知控件、非静态选项、大小/数量超限一律不显示源文本或执行',()=>{
  for(const value of ['function loginUi(){throw Error()}',JSON.stringify({rows:raw,action:secret}),JSON.stringify([{type:'webview',name:secret}]),JSON.stringify([{type:'select',options:[{label:secret}]}]),JSON.stringify([{type:'select',options:Array.from({length:21},(_,i)=>String(i))}]),JSON.stringify(Array.from({length:25},()=>({type:'text'}))),JSON.stringify([{type:'text',value:'界'.repeat(LOGIN_PREVIEW_MAX_BYTES)}]),'['+secret]){
    assert.deepEqual(preview(value,true),{kind:'unavailable'})
  }
  let accessed=false
  const object={get rows(){accessed=true;throw Error('no access')}}
  assert.deepEqual(preview(object,true),{kind:'unavailable'});assert.equal(accessed,false)
  assert.deepEqual(preview(undefined,false),{kind:'none'})
})
