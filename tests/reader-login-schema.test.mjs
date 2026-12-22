import test from 'node:test'
import assert from 'node:assert/strict'
import { parseReaderLoginSchema,parseReaderLoginCommand } from '../src/lib/readerLoginSchema.ts'
const policy={actions:['prepare','verify'],state:{step:['setup','confirm']}}
const legacy=[{type:'text',name:'账号'},{type:'password',name:'密码',hint:'合成输入'},{type:'button',name:'确认',action:'prepare'}]
const modern={rows:[
  {type:'label',name:'合成说明'},
  {type:'text',key:'alias',name:'名称',hint:'合成文字',value:''},
  {type:'password',key:'secret',name:'占位输入',value:''},
  {type:'select',key:'line',name:'线路',options:['主线路','备用线路'],value:'备用线路'},
  {type:'toggle',key:'consent',name:'确认',value:'true',action:'prepare'},
  {type:'button',name:'下一步',action:'verify'}
]}
test('legacy declaration arrays/JSON and modern rows validate bounded controls and safe metadata',()=>{
  for(const input of [legacy,JSON.stringify(legacy)]){
    const result=parseReaderLoginSchema(input,policy)
    assert.deepEqual(result.rows.map(r=>r.key??r.action),['账号','密码','prepare'])
  }
  for(const input of [modern,JSON.stringify(modern)]){
    const result=parseReaderLoginSchema(input,policy)
    assert.equal(result.rows[3].value,'备用线路')
    assert.equal(result.rows[4].value,'true')
    assert.equal(Object.isFrozen(result.rows),true)
    assert.equal(Object.isFrozen(result.rows[3].options),true)
    assert.equal('value' in result.rows[2],false)
  }
})
test('unknown types, duplicate keys/options, malformed actions, HTML/URL/script, prefills and budgets fail closed',()=>{
  const text={type:'text',key:'x',name:'文本'}
  const row=(v)=>({rows:[v]})
  for(const bad of [
    [],'@js:return []','{bad',JSON.stringify([{type:'label',name:'a'.repeat(17000)}]),
    {rows:[text,text]},{rows:Array(25).fill({type:'label',name:'x'})},
    row({...text,type:'html'}),row({...text,name:'<img src=x>'}),row({...text,hint:'https://example.org'}),
    row({...text,key:'__proto__'}),row({...text,key:'constructor'}),row({...text,key:null}),row({...text,value:'someone-private'}),row({...text,value:null}),
    row({type:'password',key:'x',name:'密码',value:'private'}),
    row({type:'button',name:'按钮',action:'verify()'}),row({type:'button',name:'按钮',action:'unregistered'}),
    row({type:'button',name:'按钮',action:'prepare',href:'https://x.test'}),
    row({type:'label',name:'@js:evil()'}),row({type:'label',name:'{{evil()}}'}),
    row({type:'select',key:'x',name:'选择',options:['A','A']}),
    row({type:'select',key:'x',name:'选择',options:['A'],value:'B'}),
    row({type:'select',key:'x',name:'选择',options:['A'],value:null}),
    row({type:'select',key:'x',name:'选择',options:Array.from({length:21},(_,i)=>String(i))}),
    row({type:'toggle',key:'x',name:'开关',value:true}),row({type:'toggle',key:'x',name:'开关',action:'bad'}),
    {rows:[text],other:'no'}
  ])assert.equal(parseReaderLoginSchema(bad,policy),null,JSON.stringify(bad).slice(0,200))
  let evaluated=false
  const accessor={type:'label',get name(){evaluated=true;return 'x'}}
  assert.equal(parseReaderLoginSchema([accessor],policy),null)
  assert.equal(evaluated,false)
})
test('pure action command parser restricts ephemeral UI state and field errors, never persists a login',()=>{
  const schema=parseReaderLoginSchema(modern,policy)
  const command=parseReaderLoginCommand({state:{step:'confirm'},error:{alias:'请输入合成文字',form:'请检查'}},policy,schema)
  assert.equal(command.state.step,'confirm')
  assert.equal(command.error.alias,'请输入合成文字')
  assert.deepEqual(parseReaderLoginCommand('{"close":true}',policy,schema),{close:true})
  for(const bad of [null,[],{},'@js:run()', {login:{token:'secret'}},{state:{phone:'private'}},{state:{step:'arbitrary'}},{state:{step:'https://x.test'}},{error:{unknown:'bad'}},{error:{alias:'<b>oops</b>'}},{close:false},{close:true,error:{form:'failed'}},{request:'https://x.test'},JSON.parse('{"state":{"__proto__":"x"}}')]){
    assert.equal(parseReaderLoginCommand(bad,policy,schema),null,JSON.stringify(bad))
  }
})
