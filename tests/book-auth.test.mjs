import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  aliceLogin,
  aliceRefresh,
  bookAuthBase,
  bookCredentialAuthBase,
  inspectBookLogin,
  fetchAliceCaptcha,
  hasBookAccountLogin,
  isBookAuthFailure,
} from '../src/lib/bookAuth.ts'

function withFetch(handler, run) {
  const original = globalThis.fetch
  globalThis.fetch = handler
  return (async () => {
    try {
      return await run()
    } finally {
      globalThis.fetch = original
    }
  })()
}

test('识别爱丽丝协议与校验登录基础地址', () => {
  assert.equal(
    hasBookAccountLogin(
      JSON.stringify({
        loginUrl:
          'var base="https://www.alicesw6.homes"; post(base+"/api/v1/auth/captcha"); post(base+"/api/v1/auth/login", JSON.stringify({captcha_id: cid, captcha_answer: code}))',
      }),
    ),
    true,
  )
  assert.equal(hasBookAccountLogin(JSON.stringify({ loginUrl: 'https://example.com/login' })), false)
  assert.equal(hasBookAccountLogin('not json'), false)

  assert.equal(bookAuthBase('https://www.alicesw6.homes/some/path?x=1'), 'https://www.alicesw6.homes')
  assert.equal(bookAuthBase('http://alice-mock.example.com:8788/api/v1'), 'http://alice-mock.example.com:8788')
  for (const bad of [
    'http://localhost:8787',
    'http://127.0.0.1:8787',
    'http://[::1]:8787',
    'http://192.168.1.2',
    'http://10.0.0.1',
    'file:///etc/passwd',
    'https://user:pass@www.alicesw6.homes',
    'ftp://www.alicesw6.homes',
    '',
  ]) {
    assert.equal(bookAuthBase(bad), null, bad)
  }
})

test('获取图片验证码：返回 captcha_id 和补全的 data URL', async () => {
  let seen
  await withFetch(
    async (url, init) => {
      seen = { url: String(url), init }
      return new Response(
        JSON.stringify({ code: 200, message: 'success', data: { captcha_id: 'cap-1', image: 'iVBORw0KGgo=' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    },
    async () => {
      const res = await fetchAliceCaptcha('https://www.alicesw6.homes')
      assert.equal(res.ok, true)
      assert.equal(res.captchaId, 'cap-1')
      assert.equal(res.image, 'data:image/png;base64,iVBORw0KGgo=')
    },
  )
  assert.equal(seen.url, 'https://www.alicesw6.homes/api/v1/auth/captcha')
  assert.equal(seen.init.method, 'POST')
  assert.equal(seen.init.redirect, 'manual')
  assert.equal(seen.init.body, '{}')
  assert.equal(seen.init.headers.Origin, 'https://www.alicesw6.homes')
  assert.equal(seen.init.headers.Referer, 'https://www.alicesw6.homes/')
})

test('获取验证码异常分类：缺字段无效、盾页或 5xx 为临时失败', async () => {
  await withFetch(
    async () => new Response(JSON.stringify({ code: 200, data: { captcha_id: 'cap-1' } }), { status: 200 }),
    async () => {
      const res = await fetchAliceCaptcha('https://www.alicesw6.homes')
      assert.equal(res.ok, false)
      assert.equal(res.kind, 'invalid')
    },
  )
  await withFetch(
    async () => new Response('<html><div class="ui-uam-box">Checking your browser</div></html>', { status: 403 }),
    async () => {
      const res = await fetchAliceCaptcha('https://www.alicesw6.homes')
      assert.equal(res.ok, false)
      assert.equal(res.kind, 'transient')
    },
  )
  await withFetch(
    async () => new Response('upstream error', { status: 503 }),
    async () => {
      const res = await fetchAliceCaptcha('https://www.alicesw6.homes')
      assert.equal(res.ok, false)
      assert.equal(res.kind, 'transient')
    },
  )
})

test('账号登录：提交协议字段并解析嵌套 tokens', async () => {
  let body
  await withFetch(
    async (_url, init) => {
      body = JSON.parse(init.body)
      return new Response(
        JSON.stringify({
          code: 200,
          data: {
            tokens: {
              access_token: 'access-token-1234567890abcdef',
              refresh_token: 'refresh-token-1234567890abcdef',
              expires_in: 3600,
            },
            user: { nickname: '测试用户' },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    },
    async () => {
      const res = await aliceLogin('https://www.alicesw6.homes', {
        account: 'user@example.com',
        password: 'secret-pass',
        captchaId: 'cap-1',
        captchaAnswer: 'ABCD',
      })
      assert.equal(res.ok, true)
      assert.equal(res.token, 'access-token-1234567890abcdef')
      assert.equal(res.refreshToken, 'refresh-token-1234567890abcdef')
      assert.equal(res.expiresIn, 3600)
      assert.equal(res.user, '测试用户')
    },
  )
  assert.deepEqual(body, {
    email: 'user@example.com',
    password: 'secret-pass',
    captcha_id: 'cap-1',
    captcha_answer: 'ABCD',
  })
})

test('账号登录失败：业务 JSON 错误为无效，5xx/盾页/断网为临时失败', async () => {
  await withFetch(
    async () =>
      new Response(JSON.stringify({ code: 400, message: '验证码错误' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    async () => {
      const res = await aliceLogin('https://www.alicesw6.homes', {
        account: 'a@b.com',
        password: 'p',
        captchaId: 'c',
        captchaAnswer: 'x',
      })
      assert.equal(res.ok, false)
      assert.equal(res.kind, 'invalid')
      assert.match(res.error, /验证码错误/)
    },
  )
  await withFetch(
    async () => new Response('<html>Checking your browser</html>', { status: 403 }),
    async () => {
      const res = await aliceLogin('https://www.alicesw6.homes', {
        account: 'a@b.com',
        password: 'p',
        captchaId: 'c',
        captchaAnswer: 'x',
      })
      assert.equal(res.ok, false)
      assert.equal(res.kind, 'transient')
    },
  )
  await withFetch(
    async () => new Response('bad gateway', { status: 502 }),
    async () => {
      const res = await aliceLogin('https://www.alicesw6.homes', {
        account: 'a@b.com',
        password: 'p',
        captchaId: 'c',
        captchaAnswer: 'x',
      })
      assert.equal(res.ok, false)
      assert.equal(res.kind, 'transient')
    },
  )
  await withFetch(
    async () => {
      throw new Error('network down')
    },
    async () => {
      const res = await aliceLogin('https://www.alicesw6.homes', {
        account: 'a@b.com',
        password: 'p',
        captchaId: 'c',
        captchaAnswer: 'x',
      })
      assert.equal(res.ok, false)
      assert.equal(res.kind, 'transient')
    },
  )
})

test('续期：解析轮换后的 refresh_token，缺失时沿用旧值', async () => {
  let body
  await withFetch(
    async (url, init) => {
      assert.equal(String(url), 'https://www.alicesw6.homes/api/v1/auth/refresh')
      body = JSON.parse(init.body)
      return new Response(
        JSON.stringify({
          data: {
            tokens: {
              access_token: 'new-access-token-1234567890abcdef',
              refresh_token: 'new-refresh-token-1234567890abcdef',
              expires_in: 7200,
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    },
    async () => {
      const res = await aliceRefresh('https://www.alicesw6.homes', 'old-refresh-token')
      assert.equal(res.ok, true)
      assert.equal(res.token, 'new-access-token-1234567890abcdef')
      assert.equal(res.refreshToken, 'new-refresh-token-1234567890abcdef')
      assert.equal(res.expiresIn, 7200)
    },
  )
  assert.deepEqual(body, { refresh_token: 'old-refresh-token' })

  await withFetch(
    async () =>
      new Response(
        JSON.stringify({
          data: { access_token: 'only-access-token-1234567890abcdef', expires_in: 1800 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    async () => {
      const res = await aliceRefresh('https://www.alicesw6.homes', 'keep-me')
      assert.equal(res.ok, true)
      assert.equal(res.refreshToken, 'keep-me')
      assert.equal(res.expiresIn, 1800)
    },
  )
})

test('续期失败分类：401/400 为 auth，5xx/429/盾页/断网为 transient', async () => {
  const samples = [
    [401, JSON.stringify({ code: 401, error: 'invalid refresh token' }), 'auth'],
    [400, JSON.stringify({ code: 400, message: 'refresh token expired' }), 'auth'],
    [200, JSON.stringify({ code: 401, message: 'token expired' }), 'auth'],
    [500, JSON.stringify({ code: 500, message: 'server error' }), 'transient'],
    [429, JSON.stringify({ message: 'too many requests' }), 'transient'],
    [403, '<html><div class="ui-uam-box">Checking your browser</div></html>', 'transient'],
  ]
  for (const [status, text, kind] of samples) {
    await withFetch(
      async () => new Response(text, { status, headers: { 'Content-Type': 'application/json' } }),
      async () => {
        const res = await aliceRefresh('https://www.alicesw6.homes', 'rt')
        assert.equal(res.ok, false, `${status} ${text}`)
        assert.equal(res.kind, kind, `${status} ${text}`)
      },
    )
  }
  await withFetch(
    async () => {
      throw new Error('timeout')
    },
    async () => {
      const res = await aliceRefresh('https://www.alicesw6.homes', 'rt')
      assert.equal(res.ok, false)
      assert.equal(res.kind, 'transient')
    },
  )
  assert.deepEqual(await aliceRefresh('https://www.alicesw6.homes', ''), {
    ok: false,
    kind: 'auth',
    error: '没有可用的 refresh_token',
  })
})

test('鉴权失败判定：排除阅读票据和盾页，只对明确的登录/Token 失败生效', () => {
  assert.equal(isBookAuthFailure(401, JSON.stringify({ error: 'unauthorized' })), true)
  assert.equal(isBookAuthFailure(401, ''), true)
  assert.equal(isBookAuthFailure(403, JSON.stringify({ code: 'READER_TICKET_REQUIRED', error: '请通过浏览器正常访问阅读页面' })), false)
  assert.equal(isBookAuthFailure(403, '<!doctype html><html><div class="ui-uam-box"></div></html>'), false)
  assert.equal(isBookAuthFailure(403, '<div class="fl_ua_p">Checking your browser</div>'), false)
  assert.equal(isBookAuthFailure(403, JSON.stringify({ code: 'LOGIN_REQUIRED' })), true)
  assert.equal(isBookAuthFailure(403, JSON.stringify({ code: 'GUEST_LOGIN_REQUIRED' })), true)
  assert.equal(isBookAuthFailure(403, JSON.stringify({ error: '请先登录' })), true)
  assert.equal(isBookAuthFailure(403, JSON.stringify({ code: 401 })), true)
  assert.equal(isBookAuthFailure(403, JSON.stringify({ code: 'FORBIDDEN' })), false)
  assert.equal(isBookAuthFailure(200, JSON.stringify({ data: { can_read: false } })), false)
  assert.equal(isBookAuthFailure(404, JSON.stringify({ error: 'not found' })), false)
})

test('管理员能区分已支持验证码、官方网页链接、未适配原生脚本和无登录',()=>{
  const script='captcha_id captcha_answer /api/v1/auth/captcha /api/v1/auth/login'
  assert.deepEqual(inspectBookLogin(script,false,'https://catalog.example.org'),{mode:'captcha'})
  assert.deepEqual(inspectBookLogin(script,false,'http://catalog.example.org'),{mode:'https-required'})
  assert.deepEqual(inspectBookLogin('https://catalog.example.org/login',false,'fixture-key'),{mode:'website',page:'https://catalog.example.org/login'})
  for(const code of ['@js:java.startBrowser("https://catalog.example.org")','//native login\nfunction login() {}','https://user:pass@catalog.example.org/','https://localhost/login','https://catalog.example.org/ login','//catalog.example.org/login','javascript:alert(1)']){
    assert.deepEqual(inspectBookLogin(code,true,'https://catalog.example.org'),{mode:'native'},code)
  }
  assert.deepEqual(inspectBookLogin('',true,'fixture-key'),{mode:'native'})
  assert.deepEqual(inspectBookLogin('',false,'fixture-key'),{mode:'none'})
  assert.equal(bookCredentialAuthBase('http://catalog.example.org'),null)
  assert.equal(bookCredentialAuthBase('https://catalog.example.org/path'),'https://catalog.example.org')
})

test('明文 HTTP 账号登录和续期不产生请求',async()=>{
  await withFetch(()=>{assert.fail('cannot transmit credentials over HTTP')},async()=>{
    const base='http://catalog.example.org'
    assert.equal((await fetchAliceCaptcha(base)).ok,false)
    const login=await aliceLogin(base,{account:'fixture@example.org',password:'fixture',captchaId:'a',captchaAnswer:'b'})
    assert.equal(login.ok,false)
    assert.equal((await aliceRefresh(base,'fixture-refresh')).ok,false)
  })
})
