import { evalBookSourceJs } from './lib/bookSourceSandbox'
const out=document.querySelector('#result')!
document.querySelector('#run')!.addEventListener('click',async()=>{
  out.textContent='运行中'
  const results:string[]=[]
  const base='https://fixture.invalid/'
  const cases=[
    {name:'字符串表达式',code:'result.trim().toUpperCase()',input:'  abc  ',expected:'ABC'},
    {name:'语句末表达式',code:'var v = result.trim(); v + "!"',input:' abc ',expected:'abc!'},
    {name:'显式返回',code:'return result + "!"',input:'abc',expected:'abc!'},
    {name:'数值零',code:'0',input:'abc',expected:'0'},
    {name:'布尔 false',code:'false',input:'abc',expected:'false'},
    {name:'空字符串',code:'""',input:'abc',expected:''},
    {name:'对象返回',code:'({value:0,ok:false})',input:'',expected:'{"value":0,"ok":false}'},
    {name:'数组返回',code:'["甲","乙"]',input:'',expected:'["甲","乙"]'},
    {name:'JSON 行上下文',code:'result.name',input:'{"name":"测试"}',expected:'测试',jsonValue:{name:'测试'}},
    {name:'公共纯函数',code:'suffix(result)',input:'abc',expected:'abc!',lib:'function suffix(v){return v+"!"}'},
  ]
  for(const c of cases){
    try {
      const got=await evalBookSourceJs(c.code,c.input,base,{
        lib:c.lib, ...(c.jsonValue?{jsonValue:c.jsonValue}:{}),
        net:async()=>{throw Error('合成测试禁用网络')}
      })
      results.push((got===c.expected?'PASS ':'FAIL ')+c.name)
    }catch{results.push('FAIL '+c.name+'（沙箱返回错误）')}
    out.textContent=results.join('\n')
  }
  out.textContent=results.join('\n')+'\n完成：'+results.filter(s=>s.startsWith('PASS')).length+'/'+cases.length
})
