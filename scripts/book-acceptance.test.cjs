const assert=require('node:assert/strict')
const {test}=require('node:test')
const {joinBookAcceptance}=require('./book-acceptance.cjs')
const p='row,import_structure,discovery_definition,search_definition,detail_definition,directory_definition,body_definition,script_marker,end_to_end\n'
const m='row,source_id,import_status,imported_at_ms\n'
const d='source_id,stage,state,checked_at_ms,duration_ms\n'
const config='valid,configured,configured,configured,configured,configured,not_detected,not_verified'
const normal=(id,step,time=300)=>[id,step,'正常',time,12].join(',')
const all=id=>['分类定义','分类书目','搜索','详情','目录','正文'].map(step=>normal(id,step)).join('\n')
test('all observed normal stages are not mistaken for an end-to-end correctness pass',()=>{
  const out=joinBookAcceptance(p+'1,'+config,m+'1,50,added,200',d+all(50))
  assert.match(out,/1,added,observed_ok,observed_ok,observed_ok,observed_ok,observed_ok,not_detected,observed_only_needs_correctness_review/)
  assert.doesNotMatch(out,/passed|verified_pass/)
})
test('older records and duplicate imports cannot become current acceptance evidence',()=>{
  const out=joinBookAcceptance(p+'1,'+config+'\n2,'+config,m+'1,50,added,400\n2,51,existing,200',d+all(50)+'\n'+all(51))
  assert.match(out,/1,added,not_observed,not_observed,not_observed,not_observed,not_observed,not_detected,not_verified/)
  assert.match(out,/2,existing_not_replaced,not_imported/)
})
test('disabled discovery, missing configuration and failed body remain distinct',()=>{
  const profile=p+'1,valid,disabled,missing_or_partial,configured,configured,configured,present,not_verified'
  const out=joinBookAcceptance(profile,m+'1,50,added,200',d+normal(50,'详情')+'\n'+normal(50,'目录')+'\n50,正文,内容不完整,300,12')
  assert.match(out,/1,added,disabled,definition_missing_or_partial,observed_ok,observed_ok,observed_problem:内容不完整,present,not_verified/)
})
test('discovery needs independent classification definition and actual list evidence',()=>{
  const only=joinBookAcceptance(p+'1,'+config,m+'1,50,added,200',d+normal(50,'发现'))
  assert.match(only,/1,added,not_observed/)
  const mixed=joinBookAcceptance(p+'1,'+config,m+'1,50,added,200',d+all(50)+'\n50,发现,网络异常,300,12')
  assert.match(mixed,/1,added,mixed_observation/)
})
test('unrecognized evidence labels are rejected and never become output fields',()=>{
  assert.throws(()=>joinBookAcceptance(p+'1,'+config,m+'1,50,added,200',d+'50,任意内容,正常,300,12'),/invalid diagnostic/)
})
