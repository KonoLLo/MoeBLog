import assert from 'node:assert/strict'
import test from 'node:test'
import { registerHooks } from 'node:module'
const hook = registerHooks({
  resolve(specifier, context, next) {
    return context.parentURL?.endsWith('.ts') && specifier.startsWith('.') && !specifier.endsWith('.ts')
      ? next(specifier + '.ts', context) : next(specifier, context)
  },
})
const { verifyPassword, setPassword, validSession } = await import('../src/lib/auth.ts')
const { getSecret } = await import('../src/lib/secret.ts')
hook.deregister()

function passwordDB(initial) {
  let stored = initial
  return { prepare(sql) {
    let args
    return {
      bind(...values) { args = values; return this },
      async first() { assert.match(sql,/admin_password_hash/); return stored ? {value:stored} : null },
      async run() { assert.match(sql,/INSERT INTO site_config/); assert.equal(args[0],'admin_password_hash'); stored=args[1] },
    }
  }}
}

test('空库未配置密码时 fail closed，保留明确的环境变量配置', async () => {
  const db = passwordDB(null)
  assert.equal(await verifyPassword({},db,'admin'),false)
  assert.equal(await verifyPassword({ADMIN_PASSWORD:''},db,''),false)
  assert.equal(await verifyPassword({ADMIN_PASSWORD:'fixture-explicit'},db,'fixture-explicit'),true)
  assert.equal(await verifyPassword({ADMIN_PASSWORD:'fixture-explicit'},db,'admin'),false)
  // 明确配置过的旧站不强制锁死；无配置才不得使用固定默认值。
  assert.equal(await verifyPassword({ADMIN_PASSWORD:'admin'},db,'admin'),true)
})

test('已有 salt:SHA256 哈希优先级不变，支持升级为 PBKDF2；不回退 env', async () => {
  const salt='fixture-legacy-salt', password='fixture-old-password'
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(salt+password))),v=>v.toString(16).padStart(2,'0')).join('')
  const db=passwordDB(salt+':'+hash), env={ADMIN_PASSWORD:'fixture-env-password'}
  assert.equal(await verifyPassword(env,db,password),true)
  assert.equal(await verifyPassword(env,db,'fixture-env-password'),false)
  await setPassword(db,'fixture-new-password')
  assert.equal(await verifyPassword(env,db,'fixture-new-password'),true)
  assert.equal(await verifyPassword(env,db,password),false)
  assert.equal(await verifyPassword(env,db,'fixture-env-password'),false)
  assert.equal(await verifyPassword(env,passwordDB('invalid-stored-hash'),'fixture-env-password'),false)
})

test('两个独立绑定模拟冷启动争用：都使用 D1 获胜值，不缓存败方随机密钥',async()=>{
  let persisted=null, firstReads=0, attempts=0, release
  const gate=new Promise(r=>{release=r})
  function binding() { return { prepare(sql) { let args; return {
    bind(...values){args=values;return this},
    async first(){
      if(++firstReads<=2){if(firstReads===2)release();await gate;return null}
      assert.match(sql,/SELECT value FROM site_config/)
      return persisted?{value:persisted}:null
    },
    async run(){assert.match(sql,/INSERT OR IGNORE/);attempts++;persisted??=args[1]},
  }}} }
  const a=binding(),b=binding()
  const result=await Promise.all([getSecret({},a,'session'),getSecret({},b,'session')])
  assert.equal(attempts,2)
  assert.equal(result[0],persisted);assert.equal(result[1],persisted)
  assert.equal(await getSecret({},a,'session'),persisted)
  assert.equal(await getSecret({},b,'session'),persisted)
  assert.equal(await getSecret({SESSION_SECRET:'fixture-explicit-override'},a,'session'),'fixture-explicit-override')
})

test('已有持久化密钥不会重写，stream/session 环境变量优先且不会访问 D1',async()=>{
  let reads=0
  const db={prepare(){return {bind(){return this},async first(){reads++;return{value:'fixture-existing-db-key'}},run(){assert.fail('不得替换已有签名密钥')}}}}
  assert.equal(await getSecret({},db,'session'),'fixture-existing-db-key')
  assert.equal(await getSecret({},db,'session'),'fixture-existing-db-key')
  assert.equal(reads,1)
  const unavailable={prepare(){assert.fail('明确配置 secret 不读取 D1')}}
  assert.equal(await getSecret({STREAM_SECRET:'fixture-explicit-stream'},unavailable,'stream'),'fixture-explicit-stream')
  assert.equal(await getSecret({SESSION_SECRET:'fixture-explicit-session'},unavailable,'session'),'fixture-explicit-session')
})


test('已有 D1 session_secret 和 epoch 时，原格式 v1/v2 会话继续有效',async()=>{
  const secret='fixture-existing-session-key'
  const exp=Math.floor(Date.now()/1000)+3600
  const db={prepare(sql){return {bind(){return this},async first(){
    if(sql.includes('session_epoch'))return {value:'0'}
    return {value:secret}
  },run(){assert.fail('已有会话秘钥不应写入')}}}}
  const signingKey=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign'])
  const sign=async value=>Buffer.from(await crypto.subtle.sign('HMAC',signingKey,new TextEncoder().encode(value))).toString('base64url')
  const v1=String(exp)+'.'+await sign(String(exp))
  const v2='v2.'+exp+'.0.'+await sign('v2.'+exp+'.0')
  assert.equal(await validSession({},db,v1),true)
  assert.equal(await validSession({},db,v2),true)
})
