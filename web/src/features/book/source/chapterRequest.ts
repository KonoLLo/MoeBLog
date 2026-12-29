// 章节原始响应获取。仅由正文模块调用。
import { raceAbort, throwIfAborted, isAbortError, abortError } from '@/lib/abort'
import { looksLikeJson } from './sigmaPage'
import { pollutedBookRaw, pollutedBookText } from './markup'
import { requestRaw, errorFromBody } from './request'
import type { BookSource } from './types'

/* ---------- 阅读器票据（第三方站点新版反爬/加密接口） ---------- */
const READER_CLIENT = 'web-reader-1'

const readerTickets = new Map<string, { token: string; exp: number }>()

const readerTicketPending = new Map<string, Promise<string>>()

function fnv1a(text: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i) & 0xff
    hash = Math.imul(hash, 0x1000193) >>> 0
  }
  return hash >>> 0
}

function readerProof(client: string, ts: number, nonce: string): string {
  const r = fnv1a(`nb-rtk-v1:${client}:${ts}:${nonce}`)
  const l = fnv1a(`nb-rtk-v1#:${nonce}:${ts}:${client}:${r.toString(16)}`)
  return r.toString(16).padStart(8, '0') + l.toString(16).padStart(8, '0')
}

function randomNonceHex(): string {
  const bytes = new Uint8Array(8)
  try {
    crypto.getRandomValues(bytes)
  } catch {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256)
  }
  let out = ''
  for (const b of bytes) out += b.toString(16).padStart(2, '0')
  return out
}

function decodeReaderContent(encoded: string, nonce: string, token: string): string {
  const key = new TextEncoder().encode(`nb-rs-v1:${nonce}:${token}`)
  const bin = atob(String(encoded || '').replace(/\s+/g, ''))
  const data = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i += 1) data[i] = bin.charCodeAt(i)
  const s = new Uint8Array(256)
  for (let i = 0; i < 256; i += 1) s[i] = i
  let j = 0
  for (let i = 0; i < 256; i += 1) {
    j = (j + s[i] + (key.length ? key[i % key.length] : 0)) & 255
    const t = s[i]
    s[i] = s[j]
    s[j] = t
  }
  let a = 0
  j = 0
  // 前端解密在 KSA 后先丢掉 256 字节密钥流再开始异或，这里保持同一算法
  for (let i = 0; i < 256; i += 1) {
    a = (a + 1) & 255
    j = (j + s[a]) & 255
    const t = s[a]
    s[a] = s[j]
    s[j] = t
  }
  const out = new Uint8Array(data.length)
  for (let i = 0; i < data.length; i += 1) {
    a = (a + 1) & 255
    j = (j + s[a]) & 255
    const t = s[a]
    s[a] = s[j]
    s[j] = t
    out[i] = data[i] ^ s[(s[a] + s[j]) & 255]
  }
  return new TextDecoder('utf-8').decode(out)
}

function readerApiPrefix(chapterUrl: string): string {
  const m = chapterUrl.match(/^(https?:\/\/[^/]+\/api\/v\d+)\//)
  if (m) return m[1]
  return new URL(chapterUrl).origin + '/api/v1'
}

function cachedReaderTicket(chapterUrl: string): string {
  try {
    const hit = readerTickets.get(readerApiPrefix(chapterUrl))
    if (hit && hit.exp - 60_000 > Date.now()) return hit.token
  } catch {
    // 地址异常时按无票据处理
  }
  return ''
}

async function ensureReaderTicket(
  chapterUrl: string,
  src: BookSource,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<string> {
  const prefix = readerApiPrefix(chapterUrl)
  const hit = readerTickets.get(prefix)
  if (hit && hit.exp - 60_000 > Date.now()) return hit.token
  let pending = readerTicketPending.get(prefix)
  if (pending) return raceAbort(pending, signal)
  const task = (async () => {
    throwIfAborted(signal)
    const ts = Math.floor(Date.now() / 1000)
    const nonce = randomNonceHex()
    const sig = readerProof(READER_CLIENT, ts, nonce)
    const ticketHeaders: Record<string, string> = {
      ...headers,
      'content-type': 'application/json; charset=utf-8',
      'x-reader-client': READER_CLIENT,
      accept: 'application/json',
    }
    const res = await requestRaw(
      prefix + '/reader/ticket',
      src.bookSourceUrl,
      { method: 'POST', body: JSON.stringify({ ts, nonce, sig }), headers: ticketHeaders },
      src.sourceId,
      src.bookSourceUrl,
      signal,
    )
    if (res.status < 200 || res.status >= 300) return ''
    let data: any
    try {
      data = JSON.parse(res.text)
    } catch {
      return ''
    }
    const token = String(data?.data?.token ?? data?.token ?? '')
    if (!token) return ''
    const expiresIn = Number(data?.data?.expires_in ?? data?.expires_in ?? 1200)
    const ttl = Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 1200
    readerTickets.set(prefix, { token, exp: Date.now() + ttl * 1000 })
    return token
  })().finally(() => {
    if (readerTicketPending.get(prefix) === task) readerTicketPending.delete(prefix)
  })
  readerTicketPending.set(prefix, task)
  return raceAbort(task, signal)
}

/** 拉章节正文：遇到新版 reader ticket 校验时按公开网页端同样的流程取票据并解密返回内容 */
export async function fetchChapterText(
  url: string,
  src: BookSource,
  headers: Record<string, string>,
  signal?: AbortSignal,
  fresh = false,
): Promise<{ text: string; polluted: boolean }> {
  throwIfAborted(signal)
  let readerToken = cachedReaderTicket(url)
  const withReader = (token: string): Record<string, string> => ({
    ...headers,
    'x-reader-token': token,
    'x-reader-shield': '1',
  })
  let res = await requestRaw(
    url,
    src.bookSourceUrl,
    { method: 'GET', headers: readerToken ? withReader(readerToken) : headers },
    src.sourceId,
    src.bookSourceUrl,
    signal,
    fresh,
  )
  if (/^https:\/\/ixdzs8\.com\/read\//i.test(url) &&
      (res.status === 403 || /<title[^>]*>\s*Loading\.\.\./i.test(res.text))) {
    throw Error('爱下电子书限制了本章的站外阅读。请打开原站阅读，或查找其他书源。')
  }
  if (res.status === 403 && looksLikeJson(res.text)) {
    let ticketRequired = false
    try {
      const j = JSON.parse(res.text)
      ticketRequired = j?.code === 'READER_TICKET_REQUIRED'
    } catch {
      ticketRequired = false
    }
    if (ticketRequired) {
      try {
        // 缓存的票据可能刚失效；先清掉再取一张新的
        readerTickets.delete(readerApiPrefix(url))
        const token = await ensureReaderTicket(url, src, headers, signal)
        if (token) {
          readerToken = token
          res = await requestRaw(
            url,
            src.bookSourceUrl,
            { method: 'GET', headers: withReader(token) },
            src.sourceId,
            src.bookSourceUrl,
            signal,
            fresh,
          )
        }
      } catch (e) {
        if (isAbortError(e) || signal?.aborted) throw abortError()
        // 取票失败时继续按原始响应处理
      }
    }
  }
  if (
    !readerToken &&
    res.status >= 200 &&
    res.status < 300 &&
    looksLikeJson(res.text) &&
    /"content_encoded"\s*:/.test(res.text) &&
    /"can_read"\s*:\s*true/.test(res.text)
  ) {
    try {
      const token = await ensureReaderTicket(url, src, headers, signal)
      if (token) {
        readerToken = token
        res = await requestRaw(
          url,
          src.bookSourceUrl,
          { method: 'GET', headers: withReader(token) },
          src.sourceId,
          src.bookSourceUrl,
          signal,
          fresh,
        )
      }
    } catch (e) {
      if (isAbortError(e) || signal?.aborted) throw abortError()
      // 取票失败时保留原始响应
    }
  }
  if (res.status >= 200 && res.status < 300 && looksLikeJson(res.text)) {
    try {
      const j = JSON.parse(res.text)
      const d = j?.data
      if (
        d &&
        typeof d === 'object' &&
        !d.content &&
        d.content_encoded &&
        d.content_nonce &&
        d.can_read !== false &&
        readerToken
      ) {
        try {
          const decoded = decodeReaderContent(
            String(d.content_encoded),
            String(d.content_nonce),
            readerToken,
          )
          if (decoded) {
            d.content = decoded
            const polluted = res.polluted || pollutedBookRaw(res.text) || pollutedBookText(decoded)
            return { text: JSON.stringify(j), polluted }
          }
        } catch {
          // 解密失败时保留原始响应
        }
      }
    } catch {
      // 非 JSON 或结构变化
    }
  }
  if (res.status < 200 || res.status >= 300) throw errorFromBody(res.status, res.text, res.failureOrigin)
  let polluted = res.polluted || pollutedBookRaw(res.text)
  if (polluted && !fresh) {
    for (let attempt = 0; attempt < 2 && polluted; attempt++) {
      try {
        await new Promise((resolve) => setTimeout(resolve, 900))
        throwIfAborted(signal)
        const retry = await requestRaw(
          url,
          src.bookSourceUrl,
          { method: 'GET', headers: readerToken ? withReader(readerToken) : headers },
          src.sourceId,
          src.bookSourceUrl,
          signal,
          true,
        )
        if (
          retry.status >= 200 &&
          retry.status < 300 &&
          !retry.polluted &&
          !pollutedBookRaw(retry.text)
        ) {
          res = retry
          polluted = false
        }
      } catch (e) {
        if (isAbortError(e) || signal?.aborted) throw abortError()
        // 重试失败时保留上一次响应
      }
    }
  }
  return { text: res.text, polluted }
}
