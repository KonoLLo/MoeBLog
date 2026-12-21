<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { Loader2, X } from 'lucide-vue-next'
import { post, put } from '@/lib/api'
import { toast } from '@/lib/toast'

interface ConfigFlags {
  headers_configured: number | boolean
  cookie_configured: number | boolean
  token_configured: number | boolean
  account_configured: number | boolean
  password_configured: number | boolean
  refresh_token_configured?: number | boolean
  token_expires_at?: number | null
  relogin_required?: number | boolean
}

interface LoginOutcome {
  savedToken: boolean
  savedCookie: boolean
}

type Field = 'headers' | 'cookie' | 'token' | 'account' | 'password'

interface FieldDef {
  key: Field
  label: string
  placeholder: string
  multiline?: boolean
  secret?: boolean
  hint?: string
}

const FIELDS: FieldDef[] = [
  {
    key: 'headers',
    label: '请求头（JSON）',
    placeholder: '{"User-Agent":"...","X-Custom":"..."}',
    multiline: true,
    hint: 'JSON 对象，会随该源的代理请求注入；同名的书源动态请求头会被这里覆盖',
  },
  {
    key: 'cookie',
    label: 'Cookie',
    placeholder: 'name=value; other=value',
    multiline: true,
    hint: '多项用分号分隔，注入时会与书源自带的 Cookie 合并',
  },
  {
    key: 'token',
    label: 'Token',
    placeholder: '粘贴 Token 或 Authorization 值',
    hint: '未带 scheme 时按 Bearer 注入；书源脚本里的 Token 占位符会替换成它',
  },
  { key: 'account', label: '账号', placeholder: '账号 / 邮箱', secret: true },
  { key: 'password', label: '密码', placeholder: '密码', secret: true },
]

const props = defineProps<{
  apiBase: string
  sourceId: number
  sourceName: string
  definition?:string
  initial: ConfigFlags
  supportsLogin?: boolean
  hasAccountLogin?: boolean
  login?: (account: string, password: string) => Promise<LoginOutcome>
  captchaLogin?: boolean
}>()

const emit = defineEmits<{ close: []; saved: [] }>()

const flags = reactive<Record<Field, boolean>>({
  headers: !!props.initial.headers_configured,
  cookie: !!props.initial.cookie_configured,
  token: !!props.initial.token_configured,
  account: !!props.initial.account_configured,
  password: !!props.initial.password_configured,
})

const form = reactive<Record<Field, string>>({
  headers: '',
  cookie: '',
  token: '',
  account: '',
  password: '',
})

const visibilityFields = computed(() =>
  props.captchaLogin ? FIELDS.filter((f) => f.key !== 'account' && f.key !== 'password') : FIELDS,
)

const saving = ref(false)
const clearing = ref<Field | null>(null)
const loggingIn = ref(false)
const fetchingCaptcha = ref(false)
const busy = computed(() => saving.value || loggingIn.value || clearing.value !== null || fetchingCaptcha.value)
const errMsg = ref('')
// Links are read from source metadata; no source JavaScript runs in the admin page.
const loginPage=computed(()=>{
  const raw=props.definition||''
  try{
    const config=raw.trim().startsWith('{')?JSON.parse(raw):null
    const link=config?.loginUrl||raw.match(/loginWithWebview\s*[:=]\s*\{[^}]*?\burl\s*:\s*["'](https:\/\/[^"']+)["']/i)?.[1]
    if(!link||/^(?:@js:|<js>)/i.test(link))return ''
    const url=new URL(link,config?.bookSourceUrl)
    return url.protocol==='https:'&&!url.username&&!url.password?url.href:''
  }catch{return ''}
})
const canLogin = computed(() => !!(props.supportsLogin && props.hasAccountLogin && props.login))
const canCaptchaLogin = computed(() => !!props.captchaLogin)

const refreshConfigured = ref(!!props.initial.refresh_token_configured)
const reloginRequired = ref(!!props.initial.relogin_required)
const tokenExpiresAt = ref<number | null>(
  typeof props.initial.token_expires_at === 'number' ? props.initial.token_expires_at : null,
)
const captcha = ref<{ id: string; image: string } | null>(null)
const captchaAnswer = ref('')
const loginAccount = ref('')
const loginPassword = ref('')

const tokenExpiresLabel = computed(() => {
  const ts = tokenExpiresAt.value
  if (!ts) return ''
  const d = new Date(ts * 1000)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
})

function placeholderOf(f: FieldDef) {
  return flags[f.key] ? '已配置，留空不修改；填写则覆盖' : f.placeholder
}

function applyConfig(cfg: ConfigFlags) {
  flags.headers = !!cfg.headers_configured
  flags.cookie = !!cfg.cookie_configured
  flags.token = !!cfg.token_configured
  flags.account = !!cfg.account_configured
  flags.password = !!cfg.password_configured
  refreshConfigured.value = !!cfg.refresh_token_configured
  reloginRequired.value = !!cfg.relogin_required
  tokenExpiresAt.value = typeof cfg.token_expires_at === 'number' ? cfg.token_expires_at : null
}

function buildPayload(): Record<string, string> | null {
  const payload: Record<string, string> = {}
  for (const f of FIELDS) {
    const raw = form[f.key]
    const val = f.key === 'password' ? raw : raw.trim()
    if (!val) continue
    if (f.key === 'headers') {
      try {
        const parsed = JSON.parse(val)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          errMsg.value = '请求头必须是 JSON 对象，例如 {"User-Agent":"..."}'
          return null
        }
      } catch {
        errMsg.value = '请求头必须是合法的 JSON 对象，例如 {"User-Agent":"..."}'
        return null
      }
    }
    payload[f.key] = val
  }
  return payload
}

async function saveConfig(payload: Record<string, string>) {
  const r = await put<{ ok: true; config: ConfigFlags }>(`${props.apiBase}/sources/${props.sourceId}/config`, payload)
  applyConfig(r.config)
  for (const k of Object.keys(payload) as Field[]) form[k] = ''
  emit('saved')
}

async function save() {
  if (busy.value) return
  errMsg.value = ''
  const payload = buildPayload()
  if (!payload) return
  if (!Object.keys(payload).length) {
    toast('没有需要保存的修改', 'info')
    return
  }
  saving.value = true
  try {
    await saveConfig(payload)
    toast('配置已保存', 'ok')
  } catch (e) {
    errMsg.value = e instanceof Error ? e.message : '保存失败'
    toast(errMsg.value, 'err')
  } finally {
    saving.value = false
  }
}

async function clearField(field: Field) {
  if (busy.value) return
  errMsg.value = ''
  clearing.value = field
  try {
    const r = await put<{ ok: true; config: ConfigFlags }>(`${props.apiBase}/sources/${props.sourceId}/config`, {
      [field]: null,
    })
    applyConfig(r.config)
    form[field] = ''
    emit('saved')
    toast('已清除', 'ok')
  } catch (e) {
    errMsg.value = e instanceof Error ? e.message : '清除失败'
    toast(errMsg.value, 'err')
  } finally {
    clearing.value = null
  }
}

async function saveAndLogin() {
  if (busy.value || !props.login) return
  errMsg.value = ''
  const account = form.account.trim()
  const password = form.password
  if (!account || !password) {
    errMsg.value = '请先填写账号和密码；已保存的凭据不会回显，登录时需要重新输入'
    return
  }
  const payload = buildPayload()
  if (!payload) return
  loggingIn.value = true
  try {
    await saveConfig(payload)
    try {
      const out = await props.login(account, password)
      form.password = ''
      if (out.savedToken) flags.token = true
      if (out.savedCookie) flags.cookie = true
      if (out.savedToken || out.savedCookie) {
        const what = [out.savedToken ? 'Token' : '', out.savedCookie ? 'Cookie' : ''].filter(Boolean).join(' 和 ')
        toast(`登录成功，已保存 ${what}`, 'ok')
        emit('saved')
      } else {
        errMsg.value = '登录已执行，但书源没有返回 Token 或 Cookie，请手动填写 Token / Cookie'
        toast(errMsg.value, 'info')
      }
    } catch (e) {
      form.password = ''
      errMsg.value = e instanceof Error ? e.message : '登录失败'
      toast(errMsg.value, 'err')
    }
  } catch (e) {
    errMsg.value = e instanceof Error ? e.message : '保存配置失败'
    toast(errMsg.value, 'err')
  } finally {
    loggingIn.value = false
  }
}

async function requestCaptcha() {
  if (busy.value || !props.captchaLogin) return
  errMsg.value = ''
  const account = loginAccount.value.trim()
  const password = loginPassword.value
  if (!account || !password) {
    errMsg.value = '请先填写邮箱和密码'
    return
  }
  fetchingCaptcha.value = true
  try {
    const r = await post<{ captcha_id: string; image: string }>(
      `${props.apiBase}/sources/${props.sourceId}/login/captcha`,
      {},
    )
    captcha.value = { id: r.captcha_id, image: r.image }
    captchaAnswer.value = ''
  } catch (e) {
    captcha.value = null
    captchaAnswer.value = ''
    errMsg.value = e instanceof Error ? e.message : '获取验证码失败'
    toast(errMsg.value, 'err')
  } finally {
    fetchingCaptcha.value = false
  }
}

async function submitCaptchaLogin() {
  if (busy.value || !captcha.value || !props.captchaLogin) return
  errMsg.value = ''
  const account = loginAccount.value.trim()
  const password = loginPassword.value
  const answer = captchaAnswer.value.trim()
  if (!account || !password) {
    errMsg.value = '请先填写邮箱和密码'
    return
  }
  if (!answer) {
    errMsg.value = '请输入图片验证码'
    return
  }
  loggingIn.value = true
  try {
    const r = await post<{ ok: true; config: ConfigFlags }>(
      `${props.apiBase}/sources/${props.sourceId}/login`,
      {
        account,
        password,
        captcha_id: captcha.value.id,
        captcha_answer: answer,
      },
    )
    applyConfig(r.config)
    loginPassword.value = ''
    captcha.value = null
    captchaAnswer.value = ''
    toast('登录成功，Token 已保存', 'ok')
    emit('saved')
  } catch (e) {
    errMsg.value = e instanceof Error ? e.message : '登录失败'
    toast(errMsg.value, 'err')
    captcha.value = null
    captchaAnswer.value = ''
  } finally {
    loggingIn.value = false
  }
}

function handleCaptchaLoginClick() {
  if (captcha.value) void submitCaptchaLogin()
  else void requestCaptcha()
}
</script>

<template>
  <div
    class="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-black/40 p-4"
    @click.self="!busy && emit('close')"
  >
    <div class="card my-auto max-h-[calc(100dvh-2rem)] w-full max-w-2xl overflow-y-auto p-5">
      <div class="mb-1 flex items-start justify-between gap-3">
        <div class="min-w-0">
          <h3 class="h-sec truncate">配置「{{ sourceName }}」</h3>
          <p class="mt-1 text-[12.5px] leading-relaxed text-faint">
            配置保存在服务端，代理请求源站时注入。敏感字段不会回显，留空表示不修改。
          </p>
        </div>
        <button class="btn btn-ghost btn-sm shrink-0" :disabled="busy" aria-label="关闭" @click="emit('close')">
          <X class="size-4" />
        </button>
      </div>

      <p v-if="loginPage" class="mt-3 text-sm">
        <a class="btn btn-soft btn-sm" :href="loginPage" target="_blank" rel="noopener noreferrer">前往源站登录</a>
        登录后可在下方保存该源的 Cookie 或令牌，本站无法自动读取其他网站的登录信息。
      </p>
      <div class="mt-4 space-y-4">
        <div v-for="f in visibilityFields" :key="f.key" class="field !mb-0">
          <div class="flex flex-wrap items-center gap-2">
            <label :for="'src-cfg-' + f.key" class="text-[12.5px] font-bold text-dim">{{ f.label }}</label>
            <span class="chip" :class="flags[f.key] ? 'text-ok' : 'text-faint'">
              {{ flags[f.key] ? '已配置' : '未配置' }}
            </span>
            <button
              v-if="flags[f.key]"
              type="button"
              class="btn btn-ghost btn-sm ml-auto text-err"
              :disabled="busy"
              @click="clearField(f.key)"
            >
              <Loader2 v-if="clearing === f.key" class="size-3.5 animate-spin" />
              清除
            </button>
          </div>
          <textarea
            v-if="f.multiline"
            :id="'src-cfg-' + f.key"
            v-model="form[f.key]"
            class="ta !min-h-[76px]"
            :placeholder="placeholderOf(f)"
            autocomplete="off"
            spellcheck="false"
          ></textarea>
          <input
            v-else
            :id="'src-cfg-' + f.key"
            v-model="form[f.key]"
            :type="f.secret ? 'password' : 'text'"
            class="inp w-full"
            :placeholder="placeholderOf(f)"
            autocomplete="new-password"
            spellcheck="false"
          />
          <p v-if="f.hint" class="text-[12px] leading-relaxed text-faint">{{ f.hint }}</p>
        </div>
      </div>

      <div v-if="canCaptchaLogin" class="mt-4 rounded-[var(--r-s)] border border-line p-3">
        <div class="flex flex-wrap items-center gap-2">
          <b class="text-[13px]">账号密码登录</b>
          <span class="chip text-faint">图片验证码</span>
          <span v-if="refreshConfigured" class="chip text-ok">自动续期已配置</span>
          <span v-if="reloginRequired" class="chip text-err">需要重新登录</span>
        </div>
        <p v-if="reloginRequired" class="mt-2 text-[12px] leading-relaxed text-err">
          书源登录已失效或 refresh_token 已被清除，请输入邮箱和密码重新登录；也可在下方手动填写 Token。
        </p>
        <p v-else class="mt-1.5 text-[12px] leading-relaxed text-faint">
          输入邮箱和密码后点击「登录」获取图片验证码，再填写验证码完成登录。登录成功后会保存
          access_token 和 refresh_token 到服务端并自动续期，浏览器和访客不会拿到 Token。
        </p>
        <p v-if="refreshConfigured && tokenExpiresLabel && !reloginRequired" class="mt-1 text-[12px] text-faint">
          当前 access_token 有效期至约 {{ tokenExpiresLabel }}，过期或遇到 401 会自动续期。
        </p>
        <div class="mt-2 grid gap-2 sm:grid-cols-2">
          <input
            v-model="loginAccount"
            type="email"
            class="inp w-full"
            placeholder="邮箱"
            autocomplete="username"
            spellcheck="false"
          />
          <input
            v-model="loginPassword"
            type="password"
            class="inp w-full"
            placeholder="密码"
            autocomplete="current-password"
          />
        </div>
        <div v-if="captcha" class="mt-2 rounded border border-line p-2">
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-[12px] text-faint">请输入图片中的验证码</span>
            <button type="button" class="btn btn-ghost btn-sm ml-auto" :disabled="busy" @click="requestCaptcha">
              <Loader2 v-if="fetchingCaptcha" class="size-3.5 animate-spin" />换一张
            </button>
          </div>
          <img :src="captcha.image" alt="图片验证码" class="mt-2 max-h-24 rounded border border-line bg-white p-1" />
          <input
            v-model="captchaAnswer"
            type="text"
            class="inp mt-2 w-full"
            placeholder="图片验证码"
            autocomplete="off"
            spellcheck="false"
            @keydown.enter="submitCaptchaLogin"
          />
        </div>
        <div class="mt-2 flex flex-wrap items-center gap-2">
          <button
            class="btn btn-sm"
            :disabled="busy || !loginAccount.trim() || !loginPassword || (!!captcha && !captchaAnswer.trim())"
            @click="handleCaptchaLoginClick"
          >
            <Loader2 v-if="fetchingCaptcha || loggingIn" class="size-3.5 animate-spin" />
            {{ fetchingCaptcha ? '获取验证码…' : loggingIn ? '登录中…' : '登录' }}
          </button>
        </div>
      </div>

      <div v-if="canLogin" class="mt-4 rounded-[var(--r-s)] border border-line p-3">
        <div class="flex flex-wrap items-center gap-2">
          <b class="text-[13px]">账号密码登录</b>
          <span class="chip text-faint">源脚本 account.login</span>
        </div>
        <p class="mt-1.5 text-[12px] leading-relaxed text-faint">
          填写上面的账号和密码后点击登录：浏览器 Worker 会用源脚本登录一次，换到的 Token/Cookie
          自动保存到服务端，之后访客通过代理使用，不会拿到凭据。
        </p>
        <button class="btn btn-sm mt-2" :disabled="busy || !form.account.trim() || !form.password" @click="saveAndLogin">
          <Loader2 v-if="loggingIn" class="size-3.5 animate-spin" />
          {{ loggingIn ? '登录中…' : '保存并登录' }}
        </button>
      </div>

      <p v-if="errMsg" class="mt-3 text-[12.5px] leading-relaxed text-err">{{ errMsg }}</p>

      <div class="mt-5 flex flex-wrap items-center justify-end gap-2">
        <button class="btn btn-ghost" :disabled="busy" @click="emit('close')">关闭</button>
        <button class="btn" :disabled="busy" @click="save">
          <Loader2 v-if="saving" class="size-4 animate-spin" />保存配置
        </button>
      </div>
    </div>
  </div>
</template>
