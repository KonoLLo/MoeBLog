// 后台一次只运行一个源的显式操作。普通阅读、诊断和初始化不弹出脚本对话框。
const sensitive = /pass(?:word)?|api[ _-]?key|cookie|secret|token|credential|authorization|bearer|session|private[ _-]?key|account|用户名|账号|口令|密码|密钥|令牌|凭据/i
const label = value => String(value ?? '').slice(0, 180)
const optionTypes = new Set(['switch', 'select', 'input', 'callback'])

export function sourceSettings(inst, saved, store) {
  const fields = []
  for (const [key, item] of Object.entries(inst.settings || {})) {
    if (!item || !optionTypes.has(item.type) || !key || key.length > 100 || fields.length >= 64) continue
    const title = label(inst.translate(item.title || key))
    const field = { key, title, type: item.type, options: [] }
    if (item.type === 'callback') {
      if (typeof item.callback === 'function') fields.push({ ...field, buttonText: label(inst.translate(item.buttonText || '执行')) })
      continue
    }
    let allowed
    if (item.type === 'input') {
      if (sensitive.test(key + ' ' + title)) continue
      allowed = v => typeof v === 'string' && v.length <= 512
    } else {
      const choices = item.type === 'switch' ? [{value:true,text:'开'}, {value:false,text:'关'}] : item.options
      if (!Array.isArray(choices)) continue
      field.options = choices.filter(o => o && ['number','string','boolean'].includes(typeof o.value))
        .map(o => ({ value:o.value, text:label(inst.translate(o.text ?? String(o.value))) }))
      if (!field.options.length) continue
      allowed = v => field.options.some(o => o.value === v)
    }
    if (saved && Object.hasOwn(saved, key) && allowed(saved[key])) store.setting.set(key, saved[key])
    const value = store.setting.get(key) ?? item.default
    field.value = allowed(value) ? value : item.type === 'input' ? '' : undefined
    fields.push(field)
  }
  return fields
}

// 正则和脚本校验都在可终止的后台专用 Worker 内执行。
export function invalidSetting(inst, fields) {
  for (const field of fields) {
    if (field.type !== 'input') continue
    const rule = inst.settings[field.key]?.validator
    if (rule == null || rule === '') continue
    try {
      if (typeof rule !== 'string' || rule.length > 1024 || !new RegExp(rule).test(field.value)) return field.key
    } catch { return field.key }
  }
  return null
}

let sequence = 0
const prompts = new Map()
export function answerPrompt(msg) {
  const prompt = prompts.get(msg.promptId)
  if (prompt && prompt.callId === msg.callId) prompt.answer(msg.value)
}

export function createSourceUI(post) {
  let session
  function ask(spec) {
    const active = session
    if (!active || active.signal.aborted || active.waiting || ++active.count > 12) return Promise.resolve(null)
    active.waiting = true
    return new Promise(resolve => {
      const promptId = ++sequence
      const cancel = () => finish(null)
      function finish(value) {
        if (!prompts.delete(promptId)) return
        active.waiting = false
        active.signal.removeEventListener('abort', cancel)
        resolve(value)
      }
      prompts.set(promptId, { callId: active.id, answer: finish })
      active.signal.addEventListener('abort', cancel, { once:true })
      post({ id:active.id, promptId, prompt:spec })
    })
  }
  const ui = {
    showMessage(text) {
      const message = label(text)
      if (session) session.message = sensitive.test(message) || /https?:\/\//i.test(message) ? '已隐藏可能含敏感信息的提示' : message
    },
    showLoading: () => 0, cancelLoading() {}, launchUrl() {},
    async showInputDialog(title, validator) {
      const active = session
      let invalid = false
      while (active && session === active && !active.signal.aborted) {
        const value = await ask({ kind:'input', title:label(title), invalid })
        if (typeof value !== 'string' || value.length > 512) return null
        if (typeof validator !== 'function' || !(await validator(value))) return value
        invalid = true
      }
      return null
    },
    async showSelectDialog(title, options, initialIndex = 0) {
      if (!Array.isArray(options) || !options.length || options.length > 100) return null
      const index = await ask({ kind:'select', title:label(title), options:options.map(label),
        initial:Number.isInteger(initialIndex) && initialIndex >= 0 && initialIndex < options.length ? initialIndex : 0 })
      return Number.isInteger(index) && index >= 0 && index < options.length ? index : null
    },
    async showConfirmDialog(title, content) {
      return await ask({ kind:'confirm', title:label(title), content:label(content) }) === true
    },
    showDialog(title, content, actions) {
      const active = session
      if (!active) return
      const list = Array.isArray(actions) ? actions.slice(0, 8) : []
      // 原接口不要求 await，宿主仍需等到选择及其异步回调结束。
      const job = ask({ kind:'dialog', title:label(title), content:label(content),
        options:list.length ? list.map(action=>label(action.text)) : ['确定'] }).then(async index => {
        if (Number.isInteger(index) && !active.signal.aborted) await list[index]?.callback?.()
      })
      active.jobs.push(job)
      job.catch(() => {}) // run 会在回调返回后统一收集错误
      return job
    },
  }
  async function run(id, signal, callback) {
    const active = { id, signal, count:0, jobs:[], message:'' }
    session = active
    try {
      await callback()
      for (const job of active.jobs) await job
      return active.message
    } finally {
      session = undefined
      for (const entry of prompts.values()) if (entry.callId === id) entry.answer(null)
    }
  }
  return { ui, run }
}
