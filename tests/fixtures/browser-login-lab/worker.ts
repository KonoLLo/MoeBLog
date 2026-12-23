import app from '../../../src/experiments/browser-login-lab/index'
import {ORIGIN,HOST} from '../../../src/experiments/browser-login-lab/lease'
let attempts=0,closes=0,checks=0,created=false,target='',recording:boolean|null=null,mode='closed'
const browser={
 async acquire(options:any){
  attempts++;recording=options.recording
  if(options.recording!==false||options.targets!==false||options.keepAlive!==60000||JSON.stringify(options.guardrails)!==JSON.stringify({allowedDomains:[HOST]}))throw Error('wrong acquire policy')
  created=true;return {sessionId:'fixture-browser-id'}
 },
 devtools:{async newTarget(id:string,url:string){if(id!=='fixture-browser-id'||!url.startsWith(ORIGIN+'/consent/'))throw Error('unexpected target');target=url;return {type:'page',url}}},
 async closeSession(){closes++;created=false;if(mode==='error')throw Error('fixture uncertainty');return {status:mode==='closed'?'closed':'closing'}},
 async getSession(id:string){
  checks++
  if(id!=='fixture-browser-id')throw Error('wrong browser')
  if(mode==='error')throw Error('fixture uncertain')
  if(mode==='null')return null
  if(mode==='history')return checks===1?{sessionId:id,endTime:0,connectionEndTime:100}:{sessionId:id,startTime:100,endTime:200}
  if(mode==='wrong-id')return {sessionId:'other',endTime:200}
  if(mode==='invalid-time')return {sessionId:id,startTime:300,endTime:200}
  return {sessionId:id,connectionEndTime:100}
 }
}
export default {fetch(req:Request,env:any,ctx:ExecutionContext){
 // Local fixture observation only, never in deployed experiment or production.
 if(new URL(req.url).pathname==='/fixture-observation')return Response.json({attempts,closes,checks,created,target,recording})
 mode=env.FIXTURE_CLOSE_MODE||'closed'
 return app.fetch(req,{...env,LOGIN_BROWSER:browser},ctx)
}}
