// Generate a one-file Dashboard upload candidate. No deployment or secrets.
import { build } from 'esbuild'
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'

export async function buildDashboardWorker(){
 const bundle=await build({entryPoints:[fileURLToPath(new URL('../../src/experiments/browser-login-lab/index.ts',import.meta.url))],bundle:true,write:false,metafile:true,format:'esm',platform:'browser',conditions:['workerd','worker','browser'],target:'es2022',minifyWhitespace:true,minifySyntax:true,legalComments:'inline',sourcemap:false})
 const output=Object.values(bundle.metafile.outputs)[0]
 if(bundle.outputFiles.length!==1||output.imports.length||output.exports.length!==1||output.exports[0]!=='default')throw Error('expected standalone default module')
 const code=bundle.outputFiles[0].text
 // The Dashboard handler inspector needs a literal default export. Wrap the
 // exact compiler-produced default value, preserving request, env and ctx.
 const match=code.match(/export\{([A-Za-z_$][\w$]*) as default\};\s*$/)
 if(!match)throw Error('unexpected bundled default export')
 return code.slice(0,match.index)+'export default {async fetch(request,env,ctx){return '+match[1]+'.fetch(request,env,ctx)}};\n'
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const out=process.argv[2];if(!out)throw Error('explicit output filename required')
 const text=await buildDashboardWorker()
 await writeFile(out,text,{flag:'wx'})
 console.log('bytes='+Buffer.byteLength(text)+' sha256='+createHash('sha256').update(text).digest('hex'))
}
