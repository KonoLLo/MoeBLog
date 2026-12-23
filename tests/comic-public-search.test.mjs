import test from 'node:test'
import assert from 'node:assert/strict'
import {validatePublicSearch,selectedPublicSearchValues} from '../web/src/lib/comicPublicSearch.ts'

test('neutral search vector exact validation; no silent substitution or unknown admin options',()=>{
  const groups=[
    {type:'select',choices:[{value:'old'},{value:'new'}]},
    {type:'multi-select',choices:[{value:'en'},{value:'zh'}]},
    {type:'dropdown',choices:[{value:'ja'},{value:'ko'}]},
  ]
  const admin=['old','["en"]',null], applied=['new','["en","zh"]','ja']
  assert.deepEqual(validatePublicSearch(groups,admin),admin)
  assert.deepEqual(validatePublicSearch(groups,applied),applied)
  assert.notEqual(validatePublicSearch(groups,admin),admin,'copy per-query vector')
  assert.deepEqual(validatePublicSearch(groups,['old','[]',null]),['old','[]',null])
  for(const bad of [undefined,null,{},[],['old'],['foo','[]',null],['new','["en","en"]',null],['new','[1]',null],
    ['old','["unknown"]',null],['old','{}',null],['old','bad',null],['old','[]','unknown'],['old','[]',undefined],
    [null,'[]',null],['old','[]',null,'extra']]) {
    assert.equal(validatePublicSearch(groups,bad),null)
  }
  assert.deepEqual(selectedPublicSearchValues(groups[1],applied[1]),['en','zh'])
  assert.deepEqual(selectedPublicSearchValues(groups[2],null),[null])
})
