import app from '../../../src/experiments/browser-login-lab/index'
import {ORIGIN,HOST} from '../../../src/experiments/browser-login-lab/lease'
let attempts=0,closes=0,created=false,target='',recording:boolean|null=null
const browser={
 async acquire(options:any){
  attempts++;recording=options.recording
  if(options.recording!==false||options.targets!==false||options.keepAlive!==60000||JSON.stringify(options.guardrails)!==JSON.stringify({allowedDomains:[HOST]}))throw Error('wrong acquire policy')
  created=true;return {sessionId:'fixture-browser-id'}
 },
 devtools:{async newTarget(id:string,url:string){if(id!=='fixture-browser-id'||!url.startsWith(ORIGIN+'/consent/'))throw Error('unexpected target');target=url;return {type:'page',url}}},
 async closeSession(){closes++;created=false;return {status:'closed'}},
 async getSession(){return created?{id:'fixture-browser-id'}:null}
}
export default {fetch(req:Request,env:any,ctx:ExecutionContext){
 // Local fixture observation only, never in deployed experiment or production.
 if(new URL(req.url).pathname==='/fixture-observation')return Response.json({attempts,closes,created,target,recording})
 return app.fetch(req,{...env,LOGIN_BROWSER:browser},ctx)
}}
