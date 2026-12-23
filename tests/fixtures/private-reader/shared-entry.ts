// Test-only routing of two genuine application entries to one disposable D1.
// No production route or transport changes.
import publicApp from '../../../src/index'
import {createPrivateReader} from '../../../src/private-reader'
import type {Bindings} from '../../../src/lib/types'
const privateApp=createPrivateReader(url=>url.protocol==='https:'&&url.hostname==='127.0.0.1')
export default {fetch(request:Request,env:Bindings,ctx:ExecutionContext){
  return (new URL(request.url).origin==='https://fixture-public.example.com'?publicApp:privateApp).fetch(request,env,ctx)
}}
