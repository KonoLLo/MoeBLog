// Deterministic source -> reviewed standalone HTML and HTTP CSP hash.
import { build } from 'esbuild'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
const root=fileURLToPath(new URL('../',import.meta.url))
const sha=s=>createHash('sha256').update(s).digest('base64')
export async function generateLocalTxt(){
  const {outputFiles}=await build({absWorkingDir:root,entryPoints:['web/src/local-txt-page.ts'],bundle:true,write:false,format:'iife',platform:'browser',target:'es2022',minify:true,legalComments:'none'})
  const script=outputFiles[0].text.trim()
  const style=(await readFile(new URL('./local-txt-page.css',import.meta.url),'utf8')).trim()
  if(/<\/script/i.test(script)||/<\/style/i.test(style))throw Error('unsafe inline terminator')
  const template=await readFile(new URL('./local-txt-page.template.html',import.meta.url),'utf8')
  const html=template.replace('__STYLE__',()=>style).replace('__SCRIPT__',()=>script)
  const policy="sandbox allow-scripts; default-src 'none'; script-src 'sha256-"+sha(script)+"'; style-src 'sha256-"+sha(style)+"'; connect-src 'none'; img-src 'none'; media-src 'none'; worker-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
  const block=['# BEGIN local TXT isolation (generated; do not edit hashes)',...['/local-txt','/local-txt.html','/local-txt/'].flatMap(path=>[path,'  Content-Security-Policy: '+policy,'  Cross-Origin-Opener-Policy: same-origin','  Referrer-Policy: no-referrer','  X-Content-Type-Options: nosniff','  Cache-Control: no-store']), '# END local TXT isolation'].join('\n')
  return {html,block,policy}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  const {html,block}=await generateLocalTxt()
  const headersPath=new URL('../public/_headers',import.meta.url)
  const headers=(await readFile(headersPath,'utf8')).replace(/\n?# BEGIN local TXT isolation[\s\S]*?# END local TXT isolation\n?/g,'').trimEnd()
  await writeFile(new URL('../public/local-txt.html',import.meta.url),html)
  await writeFile(headersPath,headers+'\n\n'+block+'\n')
}
