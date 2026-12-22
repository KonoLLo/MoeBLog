import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const css = name => readFileSync(new URL('../web/src/styles/'+name+'.css', import.meta.url), 'utf8')
const tokens = css('tokens')
const light = tokens.match(/:root\s*\{([^}]+)}/)?.[1]
const dark = tokens.match(/html\[data-theme="dark"\]\s*\{([^}]+)}/)?.[1]
assert.ok(light && dark)
const token = (block, key) => block.match(new RegExp('--'+key+':\\s*([^;]+);'))?.[1].trim()
function rgb(value, hue=0) {
  if(/^#[0-9a-f]{6}$/i.test(value)) return [1,3,5].map(i=>{
    const c=parseInt(value.slice(i,i+2),16)/255
    return c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4
  })
  const m = value.match(/^oklch\(([\d.]+)%\s+([\d.]+)\s+(.*)\)$/)
  assert.ok(m, 'unrecognized test color '+value)
  if(m[3].includes('calc(')) hue += Number(m[3].match(/([+-])\s*(\d+)/)?.slice(1).join('')??0)
  const L=Number(m[1])/100,C=Number(m[2]), A=C*Math.cos(hue*Math.PI/180), B=C*Math.sin(hue*Math.PI/180)
  const l=(L+0.3963377774*A+0.2158037573*B)**3,m0=(L-0.1055613458*A-0.0638541728*B)**3,s=(L-0.0894841775*A-1.2914855480*B)**3
  return [4.0767416621*l-3.3077115913*m0+0.2309699292*s,-1.2684380046*l+2.6097574011*m0-0.3413193965*s,-0.0041960863*l-0.7034186147*m0+1.7076147010*s].map(x=>Math.min(1,Math.max(0,x)))
}
const luminance = rgb => rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722
function ratio(x,y){
  x=luminance(x); y=luminance(y)
  return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)
}
test('HIG palette: readable opaque semantic text and interactive accent across all hue choices', ()=>{
  for(const [name,block] of [['light',light],['dark',dark]]){
    const surfaces=['bg','surface','surface-2','surface-3']
    const text=['text','dim','faint']
    for(const h of [0,60,120,180,240,300]){
      for(const fg of text) for(const bg of surfaces)
        assert.ok(ratio(rgb(token(block,fg),h),rgb(token(block,bg),h))>=4.5,name+' '+fg+' on '+bg)
    }
    for(let h=0;h<360;h++){
      assert.ok(ratio(rgb(token(block,'on-primary'),h),rgb(token(block,'primary'),h))>=4.5,name+' primary label '+h)
      assert.ok(ratio(rgb(token(block,'on-primary'),h),rgb(token(block,'primary-deep'),h))>=4.5,name+' hovered primary label '+h)
      for(const bg of surfaces)
        assert.ok(ratio(rgb(token(block,'primary'),h),rgb(token(block,bg),h))>=4.5,name+' accent on '+bg+' '+h)
    }
    for(const fg of ['ok','warn','err'])
      assert.ok(ratio(rgb(token(block,'on-status')),rgb(token(block,fg)))>=4.5,name+' labeled status '+fg)
  }
})
test('system preference and shell styles include safe areas and touch targets', ()=>{
  const base=css('base'), components=css('components')
  assert.match(tokens,/--touch-target:\s*44px/)
  assert.match(tokens,/prefers-contrast: more/)
  assert.match(base,/prefers-reduced-motion: reduce/)
  assert.match(components,/prefers-reduced-transparency: reduce/)
  assert.match(components,/safe-area-inset-left/)
  assert.match(components,/safe-area-inset-right/)
  assert.match(tokens,/safe-area-inset-top/)
  assert.match(components,/\.site-main-padded/)
  assert.doesNotMatch(base,/background-attachment:\s*fixed/)
})

test('lazy media theme uses shared typography and semantic action colors', ()=>{
  const polish=css('polish'), edition=css('edition')
  assert.match(polish,/--link:var\(--primary\)/)
  assert.match(polish,/--action:var\(--primary\)/)
  assert.match(polish,/background:var\(--action\);border:none;color:var\(--on-primary\)/)
  assert.doesNotMatch(edition,/--font-ui:/)
  assert.doesNotMatch(edition,/--content-width:/)
})
