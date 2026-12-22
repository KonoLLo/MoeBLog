import { Hono } from 'hono'
import type { Bindings } from '../lib/types'
import { requireAdmin } from '../lib/auth'
import { parsePublicHttpUrl } from '../lib/net'
import { invalidate } from '../lib/cache'
import { MORO_GATEWAY, retryDeadline } from '../lib/musicCooldown'
import { readSiteConfig } from '../lib/site'
import { musicCatalog, type Plugin } from './musicCatalog'

const music = new Hono<{ Bindings: Bindings }>()

const DIGITS = /^\d{1,20}$/
const isDigits = (value: string) => DIGITS.test(value)
const isText = (min: number, max: number) => (value: string) =>
  value.length >= min && value.length <= max && !/[\x00-\x1f\x7f]/.test(value)
const isAscii = (max: number) => (value: string) => /^[\x20-\x7e]*$/.test(value) && value.length <= max
const oneOf = (...values: string[]) => (value: string) => values.includes(value)

type Check = (value: string) => boolean
const hasOwn = (object: object, key: string) => Object.prototype.hasOwnProperty.call(object, key)

function checkQuery(url: URL, required: Record<string, Check>, optional: Record<string, Check> = {}) {
  const keys = [...url.searchParams.keys()]
  if (new Set(keys).size !== keys.length) return false
  const allowed = new Set([...Object.keys(required), ...Object.keys(optional)])
  for (const key of keys) {
    if (!allowed.has(key)) return false
    const values = url.searchParams.getAll(key)
    if (values.length !== 1) return false
    const check = hasOwn(required, key) ? required[key] : optional[key]
    if (!check(values[0])) return false
  }
  for (const key of Object.keys(required)) if (!url.searchParams.has(key)) return false
  return true
}

function checkEncodedQuery(url: URL, raw: string, checks: Record<string, Check>) {
  if (url.search !== '?' + raw) return false
  return checkQuery(url, checks)
}

const FQ_DEVICE_KEYS = new Set([
  'device_platform', 'os', 'ssmix', '_rticket', 'cdid', 'channel', 'aid', 'app_name',
  'version_code', 'version_name', 'manifest_version_code', 'update_version_code',
  'resolution', 'dpi', 'device_type', 'device_brand', 'language', 'os_api', 'os_version',
  'ac', 'device_id', 'need_personal_recommend', 'iid', 'comment_tag_c', 'vip_state',
  'category_style',
])
const fqDeviceValue = (value: string) => /^[\x20-\x7e]{1,300}$/.test(value)
const fqAid = (value: string) => value === '3040'
const fqTabType = (value: string) => isDigits(value) && Number(value) >= 1 && Number(value) <= 50

function fqQuery(url: URL, required: Record<string, Check>, device: boolean) {
  const keys = [...url.searchParams.keys()]
  if (new Set(keys).size !== keys.length) return false
  let seenDevice = false
  for (const key of keys) {
    const values = url.searchParams.getAll(key)
    if (values.length !== 1) return false
    const value = values[0]
    if (hasOwn(required, key)) {
      if (!required[key](value)) return false
    } else if (FQ_DEVICE_KEYS.has(key)) {
      if (!fqDeviceValue(value)) return false
      seenDevice = true
    } else return false
  }
  if (!Object.keys(required).every((key) => url.searchParams.has(key))) return false
  if (device && !seenDevice) return false
  const aid = url.searchParams.get('aid')
  if (aid !== null && aid !== '3040') return false
  return true
}

function isObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body)
  } catch {
    return undefined
  }
}

const FQ_SEARCH_KEYS = new Set([
  'limit', 'offset', 'query', 'search_ctx_info', 'search_entrance', 'search_id',
  'sub_tab_type', 'tab_type',
])
function fqPrimitive(value: unknown) {
  if (typeof value === 'string') return value.length <= 2000 && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)
  if (typeof value === 'number') return Number.isFinite(value)
  return typeof value === 'boolean'
}
function fqSearchBody(body: string) {
  const value = parseJson(body)
  if (!isObject(value)) return false
  const keys = Object.keys(value)
  if (!keys.every((key) => FQ_SEARCH_KEYS.has(key))) return false
  if (typeof value.query !== 'string' || value.query.length > 200) return false
  if (value.limit !== undefined && (!Number.isInteger(value.limit) || value.limit < 1 || value.limit > 100))
    return false
  if (value.offset !== undefined && (!Number.isInteger(value.offset) || value.offset < 0)) return false
  return keys.every((key) => fqPrimitive(value[key]))
}

const FQ_MGET_KEYS = new Set([
  'audio_type', 'bgm_used', 'book_id', 'device_score', 'item_ids', 'multi_shift', 'source',
  'tone_id', 'user_select_start_para', 'user_select_start_para_off',
])
function fqMgetBody(body: string) {
  const value = parseJson(body)
  if (!isObject(value)) return false
  const keys = Object.keys(value)
  if (!keys.every((key) => FQ_MGET_KEYS.has(key))) return false
  if (typeof value.book_id !== 'string' || !isDigits(value.book_id)) return false
  const ids = value.item_ids
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 20) return false
  if (!ids.every((id) => typeof id === 'string' && isDigits(id))) return false
  for (const key of keys) {
    if (key === 'book_id' || key === 'item_ids') continue
    const item = value[key]
    const ok =
      (typeof item === 'number' && Number.isFinite(item)) ||
      typeof item === 'boolean' ||
      (typeof item === 'string' && item.length <= 100 && !/[\x00-\x1f\x7f]/.test(item))
    if (!ok) return false
  }
  return true
}

function ximalayaMedia(url: URL) {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false
  if (url.username || url.password) return false
  const path = url.pathname
  if (
    !/^(?:\/download\/1\.0\.0)?\/storages\/[A-Za-z0-9._\-/]+$/.test(path) ||
    path.includes('..')
  )
    return false
  if (!url.search) return true
  return checkQuery(url, {
    buy_key: (value) => /^[A-Za-z0-9]{1,80}$/.test(value),
    sign: (value) => /^[a-fA-F0-9]{8,128}$/.test(value),
    token: isDigits,
    timestamp: isDigits,
    duration: isDigits,
  })
}

function fanqieMedia(url: URL) {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false
  if (url.username || url.password) return false
  if (!/^v\d+(?:-[a-z0-9]+)*-novelfm\.novelfmvod\.com$/.test(url.hostname)) return false
  if (
    !/^\/[A-Za-z0-9/_.\-]{1,1000}$/.test(url.pathname) ||
    url.pathname.includes('..')
  )
    return false
  return checkQuery(url, {}, {
    a: isAscii(1000),
    ch: isAscii(1000),
    cr: isAscii(1000),
    dr: isAscii(1000),
    er: isAscii(1000),
    cd: isAscii(1000),
    br: isAscii(1000),
    bt: isAscii(1000),
    ft: isAscii(1000),
    mime_type: isAscii(1000),
    qs: isAscii(1000),
    rc: isAscii(1000),
    btag: isAscii(1000),
    dy_q: isAscii(1000),
    l: isAscii(1000),
  })
}

function lizhiMedia(url: URL) {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false
  if (url.username || url.password || url.search) return false
  return (
    url.hostname === 'cdn5.lizhi.fm' &&
    /^\/audio\/\d{4}\/\d{2}\/\d{2}\/\d+_(?:hd\.mp3|sd\.m4a)$/.test(url.pathname)
  )
}

function missevanMedia(url: URL) {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false
  if (url.username || url.password) return false
  if (url.hostname !== 'sound-ali-cdn-cn.maoercdn.com') return false
  if (
    !/^\/[A-Za-z0-9/_.\-]{1,1000}$/.test(url.pathname) ||
    url.pathname.includes('..') ||
    !/\.(?:m4s|mp3|m4a)$/.test(url.pathname)
  )
    return false
  return checkQuery(url, {}, {
    e: isAscii(4096),
    uipk: isAscii(4096),
    nbs: isAscii(4096),
    deadline: isAscii(4096),
    gen: isAscii(4096),
    os: isAscii(4096),
    oi: isAscii(4096),
    trid: isAscii(4096),
    mid: isAscii(4096),
    platform: isAscii(4096),
    og: isAscii(4096),
    upsig: isAscii(4096),
    uparams: isAscii(4096),
    bvc: isAscii(4096),
    nettype: isAscii(4096),
    orderid: isAscii(4096),
    logo: isAscii(4096),
    f: isAscii(4096),
  })
}

function neteaseMedia(url: URL) {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false
  if (url.username || url.password) return false
  if (!/^m\d+\.music\.126\.net$/.test(url.hostname)) return false
  if (
    !/^\/[A-Za-z0-9/_.\-+=]{1,1000}$/.test(url.pathname) ||
    url.pathname.includes('..') ||
    !/\.(?:mp3|m4a|flac|aac)$/.test(url.pathname)
  )
    return false
  return checkQuery(url, {}, { vuutv: isAscii(2000) })
}

function weapiBody(body: string) {
  return /^params=[A-Za-z0-9%+_.~=+/\-]{20,4000}&encSecKey=[a-f0-9]{256}$/.test(body)
}

// External MusicFree plugins still use these public endpoints without any built-in sources.
const paths = new Set([
  'search.kuwo.cn/r.s',
  'nmobi.kuwo.cn/mobi.s',
  'kbangserver.kuwo.cn/ksong.s',
  'nplserver.kuwo.cn/pl.svc',
  'wapi.kuwo.cn/openapi/v1/www/lyric/getlyric',
  'm.kuwo.cn/newh5/singles/songinfoandlrc',
  'wapi.kuwo.cn/api/pc/bang/list',
  'wapi.kuwo.cn/api/pc/classify/playlist/getRcmPlayList',
  'c.y.qq.com/splcloud/fcgi-bin/fcg_get_diss_by_tag.fcg',
  'c.y.qq.com/v8/fcg-bin/fcg_v8_playlist_cp.fcg',
  'songsearch.kugou.com/song_search_v2',
  'm.kugou.com/app/i/getSongInfo.php',
  'lyrics.kugou.com/search',
  'lyrics.kugou.com/download',
])

function qqVkeyBody(url: URL, body: string) {
  if (
    !checkQuery(url, {
      format: oneOf('json'),
      platform: oneOf('yqq'),
      guid: (value) => /^[0-9a-f]{16}$/i.test(value),
      uin: oneOf('0'),
    })
  )
    return false
  const data = parseJson(body)
  if (!isObject(data) || Object.keys(data).length !== 1) return false
  const vkey = data.vkey
  if (!isObject(vkey) || Object.keys(vkey).length !== 3) return false
  if (vkey.module !== 'vkey.GetVkeyServer' || vkey.method !== 'CgiGetVkey') return false
  const param = vkey.param
  if (!isObject(param)) return false
  const keys = ['guid', 'songmid', 'songtype', 'uin', 'loginflag', 'platform']
  if (Object.keys(param).length !== keys.length || !keys.every((key) => hasOwn(param, key))) return false
  if (param.guid !== url.searchParams.get('guid')) return false
  if (param.uin !== '0' || param.loginflag !== 0 || param.platform !== '11') return false
  const mids = param.songmid
  const types = param.songtype
  if (!Array.isArray(mids) || mids.length < 1 || mids.length > 10) return false
  if (!mids.every((mid) => typeof mid === 'string' && /^[A-Za-z0-9]{10,20}$/.test(mid))) return false
  if (!Array.isArray(types) || types.length !== mids.length || !types.every((type) => type === 0)) return false
  return true
}

type QQMusicSearch = { query: string; page: number; num: number }

function qqMusicSearch(url: URL, method: string, body: string): QQMusicSearch | null {
  if (
    method !== 'POST' ||
    url.protocol !== 'https:' ||
    url.hostname !== 'u.y.qq.com' ||
    url.pathname !== '/cgi-bin/musicu.fcg' ||
    url.search ||
    url.port ||
    url.username ||
    url.password ||
    url.hash
  )
    return null
  const data = parseJson(body)
  if (!isObject(data) || Object.keys(data).length !== 1) return null
  const req = data.req_1
  if (!isObject(req) || Object.keys(req).length !== 3) return null
  if (req.module !== 'music.search.SearchCgiService' || req.method !== 'DoSearchForQQMusicDesktop')
    return null
  const param = req.param
  if (!isObject(param)) return null
  const keys = ['num_per_page', 'page_num', 'query', 'search_type']
  if (Object.keys(param).length !== keys.length || !keys.every((key) => hasOwn(param, key))) return null
  if (param.search_type !== 0) return null
  if (typeof param.query !== 'string' || !isText(1, 100)(param.query)) return null
  const page = param.page_num
  const num = param.num_per_page
  if (!Number.isInteger(page) || page < 1 || page > 50) return null
  if (!Number.isInteger(num) || num < 1 || num > 50) return null
  return { query: param.query, page, num }
}

function qqMusicSearchResult(payload: unknown, search: QQMusicSearch) {
  if (!isObject(payload) || !isObject(payload.data) || !isObject(payload.data.song)) return null
  const song = payload.data.song
  if (!Array.isArray(song.list)) return null
  const list = song.list.slice(0, search.num)
  const totalnum = Number.isFinite(song.totalnum) ? song.totalnum : list.length
  return {
    code: 0,
    req_1: {
      code: 0,
      data: {
        body: { song: { list } },
        code: 0,
        meta: { perpage: search.num, curpage: search.page, totalnum },
      },
    },
  }
}

function pluginEndpoint(url: URL, method: string, body: string) {
  const key = url.hostname + url.pathname
  // The plugin's legacy Kugou public catalog has HTTP-only endpoints. No user headers or credentials.
  if (url.protocol === 'http:') {
    if (method !== 'GET' || body) return false
    if (key === 'mobilecdnbj.kugou.com/api/v3/rank/list')
      return url.search === '?version=9108&plat=0&area_code=1&with_res_tag=0&pagesize=100&page=1'
    if (key === 'mobilecdnbj.kugou.com/api/v3/rank/song')
      return /^\?[a-z_0-9=&]+$/.test(url.search) && /^\d+$/.test(url.searchParams.get('rankid') || '')
    if (key === 'www2.kugou.kugou.com/yueku/v9/special/getSpecial')
      return url.search === '?is_ajax=1&cdn=cdn&t=5&c=&p=1'
    return !url.search && /^www2\.kugou\.kugou\.com\/yueku\/v9\/special\/single\/\d+-5-9999\.html$/.test(key)
  }
  if (url.protocol !== 'https:') return false
  if (method === 'GET' && !body) {
    if (key === 'u.y.qq.com/cgi-bin/musicu.fcg') {
      try {
        const values = url.searchParams.getAll('data')
        if (values.length !== 1) return false
        const data = JSON.parse(values[0])
        const op = data.topList || data.detail
        return (
          Object.keys(data).length === 2 &&
          !!data.comm &&
          !data.comm.module &&
          !data.comm.method &&
          op?.module === 'musicToplist.ToplistInfoServer' &&
          op.method === (data.topList ? 'GetAll' : 'GetDetail')
        )
      } catch {
        return false
      }
    }
    if (url.hostname === 'downloads.spacedj.cn' && /^\/\d{8}_[a-f0-9]{32}\.mp3$/i.test(url.pathname))
      return checkQuery(url, { _token: isText(1,1024) })
    if (key === 'www.spacedj.cn/music/single' || key === 'www.spacedj.cn/music/cycle')
      return checkQuery(url, { page: isDigits }, { style: isText(1,100), style_name: isText(1,100) })
    if (key === 'www.spacedj.cn/') return !url.search
    if (key === 'www.spacedj.cn/search')
      return checkQuery(url, { keywords: isText(1,200), type: oneOf('single'), page: isDigits })
    return paths.has(key)
  }
  if (method !== 'POST' || body.length > 16384) return false
  if (url.search) return key === 'u.y.qq.com/cgi-bin/musicu.fcg' && qqVkeyBody(url, body)
  if (key === 'moro.cn.mt/api/kwting' && body.startsWith('{"action":"sheetsByTag",')) {
    const match = /,"page":([1-9]|[1-4][0-9]|50)\}$/.exec(body)
    if (!match) return false
    return /^\{"action":"sheetsByTag","tagId":"[a-zA-Z_0-9-]{0,60}","page":\d+\}$/.test(body)
  }
  if (key === 'gateway.kugou.com/v3/album_audio/audio') {
    try {
      const value = JSON.parse(body)
      return Array.isArray(value.data) && value.data.length <= 100 && value.appid === 1005
    } catch {
      return false
    }
  }
  if (key.startsWith('moro.cn.mt/api/')) {
    return (
      /^moro\.cn\.mt\/api\/(tx|kg|kw|kwting|wy)$/.test(key) &&
      /^\{"action":"(?:open|plan)"\}$/.test(body)
    )
  }
  if (key === 'u.y.qq.com/cgi-bin/musicu.fcg') {
    try {
      const data = JSON.parse(body)
      return (
        Object.keys(data).length === 1 &&
        data.req_1?.module === 'music.search.SearchCgiService' &&
        data.req_1.method === 'DoSearchForQQMusicDesktop'
      )
    } catch {
      return false
    }
  }
  return (
    [
      'interface3.music.163.com/eapi/toplist/detail/v2',
      'interface3.music.163.com/eapi/playlist/list',
      'interface3.music.163.com/eapi/v6/playlist/detail',
      'interface3.music.163.com/eapi/v3/song/detail',
      'interface3.music.163.com/eapi/cloudsearch/pc',
      'interface3.music.163.com/eapi/song/lyric/v1',
      'interface3.music.163.com/eapi/song/enhance/player/url/v1',
    ].includes(key) && /^params=[\da-f]+$/i.test(body)
  )
}

export function allowed(url: URL, method: string, body: string) {
  if (url.username || url.password || url.port || url.hash || url.href.length > 4096) return false
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
  if (body.length > 16384) return false
  method = method.toUpperCase()
  if (method === 'GET') {
    if (body) return false
  } else if (method === 'POST') {
    if (!body) return false
  } else return false

  const host = url.hostname
  const path = url.pathname
  if (pluginEndpoint(url, method, body)) return true
  const http = url.protocol === 'http:'

  if (host === 'mobile.ximalaya.com') {
    return (
      method === 'GET' &&
      http &&
      path === '/mobile/discovery/v2/rankingList/group' &&
      checkEncodedQuery(url, 'channel=and-a1&device=android&includeActivity=true&includeSpecial=true&scale=2&version=5.4.45', {
        channel: oneOf('and-a1'),
        device: oneOf('android'),
        includeActivity: oneOf('true'),
        includeSpecial: oneOf('true'),
        scale: oneOf('2'),
        version: oneOf('5.4.45'),
      })
    )
  }
  if (host === 'mobwsa.ximalaya.com') {
    return (
      method === 'GET' &&
      http &&
      path === '/mobile/playlist/album/page' &&
      checkQuery(url, { albumId: isDigits, pageId: isDigits })
    )
  }
  if (host === 'www.ximalaya.com') {
    if (method !== 'GET' || http) return false
    if (path === '/revision/search')
      return checkQuery(url, {
        core: oneOf('track', 'album', 'sheet'),
        kw: isText(1, 200),
        page: isDigits,
      })
    if (path === '/revision/category/queryCategoryPageAlbums')
      return checkQuery(url, {
        category: oneOf(
          'youshengshu', 'xiangsheng', 'ertong', 'qinggan', 'waiyu', 'yule', 'yinyue',
          'shangye', 'keji', 'lishi',
        ),
        subtype: oneOf('0'),
        state: (value) => /^\d+_\d+_ranking:album:[A-Za-z0-9_:.-]+$/.test(value),
        page: isDigits,
      })
    if (path === '/revision/play/tracks')
      return checkQuery(url, { trackIds: (value) => /^\d+(?:,\d+){0,49}$/.test(value) })
    return false
  }
  if (host === 'mpay.ximalaya.com') {
    return (
      method === 'GET' &&
      !http &&
      /^\/mobile\/track\/pay\/\d{1,20}$/.test(path) &&
      checkQuery(url, { device: oneOf('pc'), isBackend: oneOf('false'), _: isDigits })
    )
  }
  if (['aod.cos.tx.xmcdn.com', 'audiopay.cos.tx.xmcdn.com', 'audiofreepay.ali.xmcdn.com'].includes(host)) {
    return method === 'GET' && ximalayaMedia(url)
  }

  if (host === 'www.novelfm.com') {
    return method === 'GET' && !http && path === '/' && !url.search
  }
  if (host === 'm.novelfm.com') {
    return method === 'GET' && !http && /^\/music\/\d{1,30}$/.test(path) && !url.search
  }
  if (host === 'api.novelfm.com') {
    return (
      method === 'GET' &&
      !http &&
      path === '/novelfm/bookmall/tab_v2/v1/' &&
      fqQuery(url, { aid: fqAid, update_version_code: isDigits, tab_type: fqTabType }, false)
    )
  }
  if (host === 'api5-sinfonlinea.novelfm.com' || host === 'api5-sinfonlineb.novelfm.com') {
    if (http) return false
    if (path === '/novelfm/bookapi/detail/v1/' && method === 'GET')
      return fqQuery(url, { book_id: isDigits }, true)
    if (path === '/novelfm/bookmall/search/page/v1/' && method === 'POST')
      return fqQuery(url, {}, true) && fqSearchBody(body)
    if (path === '/novelfm/playerapi/video_model/mget/v1/' && method === 'POST')
      return fqQuery(url, {}, true) && fqMgetBody(body)
    return false
  }
  if (host === 'api5-normal-sinfonlineb.fqnovel.com') {
    return (
      method === 'GET' &&
      !http &&
      path === '/reading/bookapi/directory/all_items/v' &&
      fqQuery(url, { book_id: isDigits }, true)
    )
  }
  if (/^v\d+(?:-[a-z0-9]+)*-novelfm\.novelfmvod\.com$/.test(host)) {
    return method === 'GET' && fanqieMedia(url)
  }

  if (host === 'm.lizhi.fm') {
    if (method !== 'GET' || http) return false
    if (path === '/vodapi/search/voice')
      return checkQuery(url, {
        deviceId: (value) => /^h5-[A-Za-z0-9-]{8,100}$/.test(value),
        keywords: isText(1, 100),
        page: (value) => isDigits(value) && Number(value) >= 1 && Number(value) <= 100,
        receiptData: isAscii(2000),
      })
    if (path === '/vodapi/topic/getH5Home')
      return checkQuery(url, {
        performanceId: oneOf('{"pageNo":1,"moduleNum":0,"position":0}'),
        channelClassId: oneOf('90013'),
        deviceId: (value) => /^h5-[A-Za-z0-9-]{8,100}$/.test(value),
        verCode: oneOf('156200'),
        deviceType: oneOf('Android 14'),
      })
    if (path === '/vodapi/playsheet/data')
      return checkQuery(url, {
        id: isDigits,
        page: (value) => isDigits(value) && Number(value) >= 1 && Number(value) <= 50,
        count: (value) => isDigits(value) && Number(value) >= 1 && Number(value) <= 30,
      })
    if (/^\/vodapi\/voice\/info\/\d{1,30}$/.test(path)) return !url.search
    if (/^\/vodapi\/user\/\d{1,30}$/.test(path))
      return checkQuery(url, { pageNo: isDigits, pageSize: isDigits })
    return false
  }
  if (host === 'cdn5.lizhi.fm') return method === 'GET' && lizhiMedia(url)

  if (host === 'www.missevan.com') {
    if (method !== 'GET' || http) return false
    if (path === '/sound/getsearch')
      return checkQuery(url, {
        s: isText(1, 100),
        p: isDigits,
        type: oneOf('3'),
        page_size: isDigits,
      })
    if (/^\/sound\/m\/\d{1,20}$/.test(path)) return !url.search
    if (path === '/sound/getsound') return checkQuery(url, { soundid: isDigits })
    if (path === '/dramaapi/getdrama') return checkQuery(url, { drama_id: isDigits })
    if (path === '/x/sound/hls.m3u8')
      return checkQuery(url, {
        sound_id: isDigits,
        quality_id: oneOf('64', '128'),
        expire_time: isDigits,
        token: (value) => /^[a-f0-9]{8,128}$/.test(value),
      })
    if (/^\/\d{1,30}\/getusersound$/.test(path))
      return checkQuery(url, { page_size: isDigits, p: isDigits })
    return false
  }
  if (host === 'bvc-drm.bilivideo.com') {
    if (http) return false
    if (path === '/cer/bilidrm_pub.key') return method === 'GET' && !url.search
    if (path === '/bilidrm' && method === 'POST') {
      if (url.search) return false
      const value = parseJson(body)
      if (!isObject(value)) return false
      const keys = Object.keys(value)
      return (
        keys.length === 1 &&
        keys[0] === 'spc' &&
        typeof value.spc === 'string' &&
        /^[A-Za-z0-9+/=_-]{4,8192}$/.test(value.spc)
      )
    }
    return false
  }
  if (host === 'sound-ali-cdn-cn.maoercdn.com') return method === 'GET' && missevanMedia(url)

  if (host === 'music.163.com') {
    if (http) return false
    if (
      method === 'POST' &&
      !url.search &&
      ['/weapi/search/get', '/weapi/dj/program/byradio', '/weapi/djradio/get/byuser'].includes(path)
    )
      return weapiBody(body)
    if (method !== 'GET') return false
    if (path === '/api/song/enhance/player/url')
      return checkQuery(url, {
        ids: (value) => /^\[\d+(?:,\d+)*\]$/.test(value),
        br: isDigits,
      })
    if (path === '/api/song/lyric')
      return checkQuery(
        url,
        { id: isDigits },
        { lv: (value) => value === '-1' || isDigits(value), tv: (value) => value === '-1' || isDigits(value) },
      )
    if (path === '/song/media/outer/url')
      return checkQuery(url, { id: (value) => /^\d+\.mp3$/.test(value) })
    return false
  }
  if (/^m\d+\.music\.126\.net$/.test(host)) return method === 'GET' && neteaseMedia(url)

  return false
}

class BodyTooLarge extends Error {}

async function limited(stream: ReadableStream | null, limit: number) {
  if (!stream) throw Error()
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let result = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return result + decoder.decode()
    limit -= value.byteLength
    if (limit < 0) {
      await reader.cancel()
      throw Error()
    }
    result += decoder.decode(value, { stream: true })
  }
}

async function upstreamText(stream: ReadableStream | null, limit: number) {
  if (!stream) return ''
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let result = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return result + decoder.decode()
    if (!value) continue
    limit -= value.byteLength
    if (limit < 0) {
      await reader.cancel()
      throw new BodyTooLarge()
    }
    result += decoder.decode(value, { stream: true })
  }
}

async function upstreamBytes(stream: ReadableStream | null, limit: number) {
  if (!stream) return new Uint8Array(0)
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    if (!value?.byteLength) continue
    const room = limit - total
    if (room <= 0) {
      await reader.cancel()
      break
    }
    if (value.byteLength > room) {
      chunks.push(value.subarray(0, room))
      total += room
      await reader.cancel()
      break
    }
    chunks.push(value)
    total += value.byteLength
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
function toBase64(bytes: Uint8Array) {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0
    out += BASE64[b0 >> 2] + BASE64[((b0 & 3) << 4) | (b1 >> 4)]
    out += i + 1 < bytes.length ? BASE64[((b1 & 15) << 2) | (b2 >> 6)] : '='
    out += i + 2 < bytes.length ? BASE64[b2 & 63] : '='
  }
  return out
}

const RESPONSE_HEADERS = new Set([
  'location', 'content-type', 'content-length', 'content-range', 'accept-ranges',
  'last-modified', 'etag', 'cache-control', 'expires', 'date',
])
function responseHeaders(response: Response) {
  const out: Record<string, string> = {}
  response.headers.forEach((value, key) => {
    const name = key.toLowerCase()
    if (RESPONSE_HEADERS.has(name)) out[name] = value
  })
  return out
}

// A limited upstream must not be hammered by repeated plugin attempts. This is
// an isolate-local cooldown; independent upstreams retain their endpoint/login
// scope, but Moro is one shared gateway for playback and audiobook discovery.
const upstreamCooldowns = new Map<string, number>()
let moroCooldownUntil = 0
const RATE_LIMIT_MESSAGE = '上游音乐服务请求过于频繁，请稍后重试或切换音源'
function rememberRateLimit(key: string, header: string | null) {
  const now = Date.now()
  if (key === MORO_GATEWAY) {
    moroCooldownUntil = Math.max(moroCooldownUntil, retryDeadline(header, now))
    return moroCooldownUntil
  }
  for (const [k, until] of upstreamCooldowns) if (until <= now) upstreamCooldowns.delete(k)
  if (upstreamCooldowns.size >= 256 && !upstreamCooldowns.has(key)) {
    const oldest = upstreamCooldowns.keys().next().value
    if (oldest !== undefined) upstreamCooldowns.delete(oldest)
  }
  const until = Math.max(upstreamCooldowns.get(key) || 0, retryDeadline(header, now))
  upstreamCooldowns.set(key, until)
  return until
}

function refererFor(host: string) {
  if (host.endsWith('.kuwo.cn')) return 'https://www.kuwo.cn/'
  if (host === 'c.y.qq.com' || host === 'u.y.qq.com') return 'https://y.qq.com/'
  if (host === 'www.spacedj.cn' || host === 'downloads.spacedj.cn') return 'https://www.spacedj.cn/'
  if (host.endsWith('.xmcdn.com') || host.endsWith('.ximalaya.com'))
    return 'https://www.ximalaya.com/'
  if (host === 'cdn5.lizhi.fm' || host === 'm.lizhi.fm') return 'https://m.lizhi.fm/'
  if (
    host === 'www.missevan.com' ||
    host === 'sound-ali-cdn-cn.maoercdn.com' ||
    host === 'bvc-drm.bilivideo.com'
  )
    return 'https://www.missevan.com/'
  if (host === 'music.163.com' || /^m\d+\.music\.126\.net$/.test(host))
    return 'https://music.163.com/'
  if (
    host.endsWith('.novelfm.com') ||
    host.endsWith('.novelfmvod.com') ||
    host.endsWith('.fqnovel.com')
  )
    return 'https://www.novelfm.com/'
  return ''
}

function isTimeout(error: unknown) {
  const name = (error as { name?: string } | null)?.name
  return name === 'TimeoutError' || name === 'AbortError'
}

const admin = new Hono<{ Bindings: Bindings }>()
admin.use('*', requireAdmin())
async function remoteText(raw: string, limit: number) {
  const url = parsePublicHttpUrl(raw)
  if (!url || url.protocol !== 'https:' || url.port) throw Error('请输入公开 HTTPS 地址')
  const res = await fetch(url.href, { redirect: 'error', signal: AbortSignal.timeout(10000) })
  if (!res.ok) throw Error('下载失败')
  return limited(res.body, limit)
}
admin.post('/subscription', async (c) => {
  try {
    const { url } = await c.req.json()
    const feed = JSON.parse(await remoteText(url, 500000))
    const entries = Array.isArray(feed) ? feed : feed.plugins ?? feed.data
    if (!Array.isArray(entries)) throw Error()
    const base = new URL(feed.baseUrl || url, url)
    const items = entries.slice(0, 100).flatMap((entry) => {
      try {
        const raw = typeof entry === 'string' ? entry : entry.url || entry.file || entry.srcUrl
        if (!raw) return []
        const link = parsePublicHttpUrl(new URL(raw, base).href)
        if (link?.protocol !== 'https:' || link.port) return []
        const id = link.pathname.split('/').pop()!.replace(/\.js$/i, '').toLowerCase()
        return [{ id, name: entry.name || entry.platform || id, url: link.href }]
      } catch {
        return []
      }
    })
    return c.json({ items })
  } catch {
    return c.json({ error: '无法读取订阅，请检查 JSON 地址及格式' }, 400)
  }
})

async function manifest(env: Bindings) {
  const cfg = await readSiteConfig(env.DB, ['music_plugins', 'music_sources', 'music_default'])
  const items = musicCatalog(cfg.music_plugins)
  const enabled = new Set<string>()
  if (cfg.music_sources === undefined) {
    for (const item of items) enabled.add(item.id)
  } else {
    for (const id of (cfg.music_sources || '').split(',')) {
      const key = id.trim()
      if (key && items.some((item) => item.id === key)) enabled.add(key)
    }
  }
  return { cfg, items, enabled }
}

async function saveManifest(
  env: Bindings,
  items: Plugin[],
  enabled: Set<string>,
  preferred: string,
  changes: D1PreparedStatement[],
) {
  await env.DB.prepare(
    'CREATE TABLE IF NOT EXISTS music_source_data (id TEXT PRIMARY KEY, script TEXT, login TEXT)',
  ).run()
  const all = musicCatalog(JSON.stringify(items.filter((item) => item.custom)))
  const ids = all.filter((item) => enabled.has(item.id)).map((item) => item.id)
  const values = {
    music_plugins: JSON.stringify(all),
    music_sources: ids.join(','),
    music_default: ids.includes(preferred) ? preferred : '',
  }
  await env.DB.batch([
    ...changes,
    ...Object.entries(values).map(([key, value]) =>
      env.DB.prepare(
        'INSERT INTO site_config (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at',
      ).bind(key, value, Math.floor(Date.now() / 1000)),
    ),
  ])
  await invalidate(env, 'site-config')
}

admin.put('/sources/:id', async (c) => {
  const id = c.req.param('id')
  if (!/^[a-z0-9_-]{1,48}$/.test(id))
    return c.json({ error: '标识仅支持小写字母、数字、下划线和短横线' }, 400)
  const changes: D1PreparedStatement[] = []
  const input = await c.req.json().catch(() => null)
  if (!input || typeof input !== 'object' || Array.isArray(input))
    return c.json({ error: '参数无效' }, 400)
  const { items, enabled, cfg } = await manifest(c.env)
  const old = items.find((item) => item.id === id)
  let nextItems = items
  if (input.script || input.url) {
    let script = ''
    try {
      script = String(input.script || (await remoteText(input.url, 350000)))
    } catch {
      return c.json({ error: '插件下载失败' }, 400)
    }
    const bytes = new TextEncoder().encode(script)
    if (
      bytes.length > 350000 ||
      !/(module\s*(?:\.|\[)|exports\s*[.\[])/.test(script) ||
      /^\s*</.test(script)
    )
      return c.json({ error: '请使用不超过 350 KB 的 MusicFree CommonJS 插件' }, 400)
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join('')
    if (old?.hash === hash && old.custom) return c.json({ ok: true, unchanged: true })
    changes.push(
      old
        ? c.env.DB.prepare('UPDATE music_source_data SET script=?, login=NULL WHERE id=?').bind(script, id)
        : c.env.DB.prepare('INSERT OR REPLACE INTO music_source_data (id,script,login) VALUES (?,?,NULL)').bind(id, script),
    )
    const updated: Plugin = {
      id,
      name: String(input.name || id).trim().slice(0, 48) || id,
      hash,
      custom: true,
    }
    nextItems = old ? items.map((entry) => (entry.id === id ? updated : entry)) : [...items, updated]
    if (!old) enabled.add(id)
  } else if (old && input.login !== undefined) {
    if (input.login === null) {
      changes.push(
        c.env.DB.prepare('UPDATE music_source_data SET login=NULL WHERE id=?').bind(id),
      )
      delete old.authHost
    } else {
      const login = input.login
      if (!login || typeof login !== 'object' || Array.isArray(login))
        return c.json({ error: '请填写完整接口域名与有效 Cookie 或令牌' }, 400)
      const host = typeof login.host === 'string' ? login.host.trim().toLowerCase() : ''
      const cookie = login.cookie ?? ''
      const token = login.token ?? ''
      const url = host ? parsePublicHttpUrl('https://' + host) : null
      if (
        !url ||
        url.hostname !== host ||
        url.port ||
        url.pathname !== '/' ||
        url.search ||
        url.hash ||
        (!cookie && !token) ||
        [cookie, token].some(
          (value) => typeof value !== 'string' || value.length > 4096 || /[^ -~]/.test(value),
        )
      )
        return c.json({ error: '请填写完整接口域名与有效 Cookie 或令牌' }, 400)
      changes.push(
        c.env.DB.prepare(
          'INSERT INTO music_source_data (id,login) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET login=excluded.login',
        ).bind(id, JSON.stringify({ host, cookie, token, hash: old.hash })),
      )
      old.authHost = host
    }
  } else return c.json({ error: '缺少插件或登录配置' }, 400)
  await saveManifest(c.env, nextItems, enabled, cfg.music_default, changes)
  return c.json({ ok: true })
})

admin.delete('/sources/:id', async (c) => {
  const id = c.req.param('id')
  const { items, enabled, cfg } = await manifest(c.env)
  const old = items.find((item) => item.id === id)
  if (!old?.custom) return c.json({ error: '音源不存在' }, 400)
  enabled.delete(id)
  await saveManifest(c.env, items.filter((item) => item !== old), enabled, cfg.music_default, [
    c.env.DB.prepare('DELETE FROM music_source_data WHERE id=?').bind(id),
  ])
  return c.json({ ok: true })
})
music.route('/admin', admin)

type KwtingChapter = { id: string; title: string; artist: string; duration: number }
type KwtingAlbumData = {
  albumId: string
  title: string
  artist: string
  artwork: string
  total: number
  items: KwtingChapter[]
}
const KWTING_PAGE_SIZE = 300
const KWTING_MAX_PAGES = 20
const KWTING_MAX_FETCHES = 32
const KWTING_TTL = 600000
const kwtingCache = new Map<string, { expires: number; data: KwtingAlbumData }>()
const kwtingInflight = new Map<string, Promise<KwtingAlbumData>>()

function kwtingText(value: unknown, max: number) {
  if (typeof value !== 'string' && typeof value !== 'number') return ''
  return String(value)
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

function kwtingArtwork(value: unknown) {
  const text = kwtingText(value, 500)
  if (!text) return ''
  try {
    const url = new URL(text.replace(/^http:/i, 'https:'))
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      !url.hostname.endsWith('.kuwo.cn')
    )
      return ''
    url.pathname = url.pathname.replace(/\/(?:120|240)\//, '/500/')
    return url.href
  } catch {
    return ''
  }
}

async function kwtingPage(albumId: string, pn: number) {
  let last: unknown
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const url = new URL('https://searchlist.kuwo.cn/r.s')
      url.searchParams.set('stype', 'albuminfo')
      url.searchParams.set('albumid', albumId)
      url.searchParams.set('show_copyright_off', '1')
      url.searchParams.set('alflac', '1')
      url.searchParams.set('vipver', '1')
      url.searchParams.set('sortby', '1')
      url.searchParams.set('newver', '1')
      url.searchParams.set('mobi', '1')
      url.searchParams.set('pn', String(pn))
      url.searchParams.set('rn', String(KWTING_PAGE_SIZE))
      const response = await fetch(url.href, {
        method: 'GET',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Referer: 'https://www.kuwo.cn/',
          Accept: 'application/json, text/plain, */*',
        },
        signal: AbortSignal.timeout(8000),
        redirect: 'manual',
      })
      if (!response.ok) throw Error('upstream status ' + response.status)
      const data = parseJson(await upstreamText(response.body, 1500000))
      if (!isObject(data) || !Array.isArray(data.musiclist)) throw Error('upstream payload')
      return data
    } catch (error) {
      last = error
      if (error instanceof BodyTooLarge) break
    }
  }
  throw last
}

async function fetchKwtingAlbum(albumId: string): Promise<KwtingAlbumData> {
  const first = await kwtingPage(albumId, 0)
  const firstRows = first.musiclist as unknown[]
  if (!firstRows.length) throw Object.assign(Error('empty'), { code: 'empty' })
  const declared = Number(first.songnum)
  const declaredTotal = Number.isFinite(declared) && declared > 0 ? Math.floor(declared) : 0
  const target = Math.min(declaredTotal, KWTING_MAX_PAGES * KWTING_PAGE_SIZE)
  const totalHint = declaredTotal || firstRows.length
  const pages = Math.min(
    Math.max(1, Math.ceil(totalHint / KWTING_PAGE_SIZE)),
    KWTING_MAX_PAGES,
  )
  const albumArtist = kwtingText(first.artist, 200)
  const seen = new Set<string>()
  const tracks = new Set<number>()
  let trackMode = declaredTotal > 0
  const entries: { track: number; order: number; item: KwtingChapter }[] = []
  const addRows = (rows: unknown[]) => {
    let added = 0
    for (const raw of rows) {
      if (entries.length >= KWTING_MAX_PAGES * KWTING_PAGE_SIZE) break
      if (!isObject(raw)) continue
      const rid = kwtingText(raw.id ?? raw.rid ?? raw.musicrid, 20)
      if (!/^\d{1,20}$/.test(rid) || seen.has(rid)) continue
      const title = kwtingText(raw.name ?? raw.songname, 400)
      if (!title) continue
      const track = Number(raw.track)
      if (!Number.isInteger(track) || track <= 0 || (declaredTotal && track > declaredTotal)) {
        trackMode = false
      } else if (tracks.has(track)) {
        trackMode = false
      } else {
        tracks.add(track)
      }
      const artist = kwtingText(raw.artist, 120) || albumArtist
      const duration = Math.max(0, Math.round(Number(raw.duration) || 0))
      seen.add(rid)
      entries.push({
        track: Number.isFinite(track) && track > 0 ? track : 0,
        order: entries.length,
        item: { id: 'kwting_song_' + rid, title, artist, duration },
      })
      added++
    }
    return added
  }
  addRows(firstRows)
  const fetchPages = async (list: number[]) => {
    const results = await Promise.allSettled(list.map((pn) => kwtingPage(albumId, pn)))
    let added = 0
    for (const result of results) {
      if (result.status !== 'fulfilled') continue
      const rows = result.value.musiclist
      if (Array.isArray(rows)) added += addRows(rows as unknown[])
    }
    return added
  }
  let fetches = 1
  if (pages > 1) {
    fetches += pages - 1
    await fetchPages(Array.from({ length: pages - 1 }, (_, index) => index + 1))
  }
  let zeroRounds = 0
  for (let round = 0; round < 8 && target > 0 && entries.length < target; round++) {
    if (zeroRounds >= 4) break
    const candidates = new Set<number>()
    if (trackMode) {
      for (let track = 1; track <= target; track++) {
        if (tracks.has(track)) continue
        const ascending = Math.floor((track - 1) / KWTING_PAGE_SIZE)
        const descending = Math.floor((declaredTotal - track) / KWTING_PAGE_SIZE)
        if (ascending >= 0 && ascending < pages) candidates.add(ascending)
        if (descending >= 0 && descending < pages) candidates.add(descending)
      }
    }
    if (!candidates.size) for (let pn = 0; pn < pages; pn++) candidates.add(pn)
    const budget = KWTING_MAX_FETCHES - fetches
    if (budget <= 0) break
    const batch = [...candidates].slice(0, budget)
    if (!batch.length) break
    fetches += batch.length
    const added = await fetchPages(batch)
    if (added === 0) zeroRounds++
    else zeroRounds = 0
  }
  if (!entries.length) throw Object.assign(Error('empty'), { code: 'empty' })
  if (entries.every((entry) => entry.track > 0))
    entries.sort((a, b) => a.track - b.track || a.order - b.order)
  const items = entries.map((entry) => entry.item)
  const fallbackPic = firstRows.find((row) => isObject(row) && row.pic120)
  const artwork =
    kwtingArtwork(first.hts_img || first.img || first.pic) ||
    kwtingArtwork(isObject(fallbackPic) ? fallbackPic.pic120 : '')
  return {
    albumId,
    title: kwtingText(first.name || first.title, 200) || '有声书',
    artist: albumArtist,
    artwork,
    total: items.length,
    items,
  }
}

function loadKwtingAlbum(albumId: string) {
  const recent = kwtingCache.get(albumId)
  if (recent && recent.expires > Date.now()) return Promise.resolve(recent.data)
  const waiting = kwtingInflight.get(albumId)
  if (waiting) return waiting
  const task = fetchKwtingAlbum(albumId)
    .then((data) => {
      const now = Date.now()
      for (const [key, entry] of kwtingCache) {
        if (entry.expires <= now) kwtingCache.delete(key)
      }
      while (kwtingCache.size >= 24) {
        const oldest = kwtingCache.keys().next().value
        if (oldest === undefined) break
        kwtingCache.delete(oldest)
      }
      kwtingCache.set(albumId, { expires: now + KWTING_TTL, data })
      return data
    })
    .finally(() => kwtingInflight.delete(albumId))
  kwtingInflight.set(albumId, task)
  return task
}

music.get('/kwting/album/:id', async (c) => {
  c.header('X-Content-Type-Options', 'nosniff')
  const albumId = c.req.param('id')
  if (!/^\d{1,15}$/.test(albumId))
    return c.json({ error: '专辑标识无效', code: 'bad_request' }, 400)
  try {
    const data = await loadKwtingAlbum(albumId)
    c.header('Cache-Control', 'public, max-age=600')
    return c.json(data)
  } catch (error) {
    const empty = (error as { code?: string } | null)?.code === 'empty'
    const timeout = !empty && isTimeout(error)
    const code = empty ? 'empty' : timeout ? 'timeout' : 'network'
    c.header('Cache-Control', 'no-store')
    return c.json(
      {
        error: empty
          ? '未找到该有声书'
          : timeout
            ? '听书章节加载超时'
            : '听书章节加载失败',
        code,
      },
      empty ? 404 : timeout ? 504 : 502,
    )
  }
})

// Always serve third-party script as inert data; the client checks the pinned digest before use.
music.get('/plugin/:id', async (c) => {
  const id = c.req.param('id')
  const hash = c.req.query('v')
  if (!/^[a-z0-9_-]{1,48}$/.test(id) || !hash || !/^[a-f0-9]{64}$/.test(hash))
    return c.notFound()
  const { items, enabled } = await manifest(c.env)
  if (!items.some((item) => item.custom && item.id === id && item.hash === hash && enabled.has(id)))
    return c.notFound()
  const script = await c.env.DB.prepare('SELECT script FROM music_source_data WHERE id=?')
    .bind(id)
    .first<string>('script')
  if (!script) {
    c.header('Cache-Control', 'no-store')
    c.header('X-Content-Type-Options', 'nosniff')
    return c.json({ error: '音源同步中，请稍后重试' }, 503)
  }
  return c.text(script, 200, {
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'public,max-age=86400',
  })
})

music.post('/request', async (c) => {
  c.header('Cache-Control', 'no-store')
  c.header('X-Content-Type-Options', 'nosniff')
  if (
    !c.req.header('content-type')?.startsWith('application/json') ||
    (c.req.header('origin') && c.req.header('origin') !== new URL(c.req.url).origin)
  )
    return c.json({ error: '请求来源无效', code: 'forbidden' }, 403)
  let input: any
  try {
    input = JSON.parse(await limited(c.req.raw.body, 24576))
  } catch {
    return c.json({ error: '请求参数无效', code: 'bad_request' }, 400)
  }
  if (!input || typeof input !== 'object' || Array.isArray(input))
    return c.json({ error: '请求参数无效', code: 'bad_request' }, 400)
  if (typeof input.url !== 'string' || typeof input.method !== 'string')
    return c.json({ error: '请求参数无效', code: 'bad_request' }, 400)
  const method = input.method.toUpperCase()
  if (method !== 'GET' && method !== 'POST')
    return c.json({ error: '请求参数无效', code: 'bad_request' }, 400)
  if (input.body !== undefined && typeof input.body !== 'string')
    return c.json({ error: '请求参数无效', code: 'bad_request' }, 400)
  let body = input.body ?? ''
  // Some versions send the same eapi field as JSON instead of form data.
  if (input.url.startsWith('https://interface3.music.163.com/eapi/')) {
    const params = /^\{"params":"([a-f0-9]+)"\}$/i.exec(body)
    if (params) body = 'params=' + params[1]
  }
  if (body.length > 16384) return c.json({ error: '请求参数无效', code: 'bad_request' }, 400)
  const responseType = input.responseType === undefined || input.responseType === ''
    ? 'text'
    : input.responseType
  if (responseType !== 'text' && responseType !== 'arraybuffer')
    return c.json({ error: '请求参数无效', code: 'bad_request' }, 400)
  if (
    input.headers !== undefined &&
    (!input.headers || typeof input.headers !== 'object' || Array.isArray(input.headers))
  )
    return c.json({ error: '请求参数无效', code: 'bad_request' }, 400)
  const headerEntries = Object.entries(input.headers || {})
  if (headerEntries.length > 64)
    return c.json({ error: '请求参数无效', code: 'bad_request' }, 400)
  let url: URL
  try {
    url = new URL(input.url)
  } catch {
    return c.json({ error: '请求参数无效', code: 'bad_request' }, 400)
  }
  if (!allowed(url, method, body))
    return c.json({ error: '该请求不在音乐源白名单内', code: 'forbidden' }, 403)

  const headers = new Headers({ 'User-Agent': 'Mozilla/5.0' })
  for (const [rawKey, rawValue] of headerEntries) {
    if (typeof rawValue !== 'string' && typeof rawValue !== 'number') continue
    const key = rawKey.toLowerCase()
    const value = String(rawValue)
    if (url.hostname === 'moro.cn.mt' && ['x-ts','x-sig'].includes(key) && /^[\x21-\x7e]{1,300}$/.test(value))
      headers.set(key, value)
    else if (key === 'user-agent' || key === 'accept') {
      if (/^[\x20-\x7e]{1,300}$/.test(value))
        headers.set(key === 'user-agent' ? 'User-Agent' : 'Accept', value)
    } else if (key === 'accept-language') {
      if (/^[\x20-\x7e]{1,100}$/.test(value)) headers.set('Accept-Language', value)
    } else if (key === 'range') {
      if (/^bytes=\d+-\d+$/.test(value)) headers.set('Range', value)
    } else if (['x-argus', 'x-ladon', 'x-khronos', 'x-ss-req-ticket', 'x-ss-stub'].includes(key)) {
      const fqHost = url.hostname.endsWith('.novelfm.com') || url.hostname.endsWith('.fqnovel.com')
      if (fqHost && /^[\x21-\x7e]{1,4096}$/.test(value)) headers.set(rawKey, value)
    }
  }
  if (url.hostname === 'gateway.kugou.com') headers.set('x-router', 'kmr.service.kugou.com')
  if (url.hostname === 'downloads.spacedj.cn') headers.set('Range', 'bytes=0-1023')
  const referer = refererFor(url.hostname)
  if (referer) headers.set('Referer', referer)
  if (url.hostname === 'music.163.com') headers.set('Origin', 'https://music.163.com')

  // Credentials are injected only for an existing allowed endpoint, never exposed to plugin code.
  if (input.loginId != null || input.hash != null) {
    if (
      typeof input.loginId !== 'string' ||
      !/^[a-z0-9_-]{1,48}$/.test(input.loginId) ||
      typeof input.hash !== 'string' ||
      !/^[a-f0-9]{64}$/.test(input.hash) ||
      url.protocol !== 'https:' ||
      url.port
    )
      return c.json({ error: '登录凭据无效', code: 'forbidden' }, 403)
    const { items, enabled } = await manifest(c.env)
    const plugin = items.find((item) => item.id === input.loginId)
    if (
      !plugin ||
      !plugin.custom ||
      !enabled.has(plugin.id) ||
      plugin.hash !== input.hash ||
      plugin.authHost !== url.hostname
    )
      return c.json({ error: '登录凭据无效', code: 'forbidden' }, 403)
    const login = JSON.parse(
      (await c.env.DB.prepare('SELECT login FROM music_source_data WHERE id=?')
        .bind(input.loginId)
        .first<string>('login')) || 'null',
    )
    if (!login || login.host !== url.hostname || login.hash !== input.hash)
      return c.json({ error: '登录凭据无效', code: 'forbidden' }, 403)
    if (login.cookie) headers.set('Cookie', login.cookie)
    if (login.token)
      headers.set('Authorization', /^Bearer /i.test(login.token) ? login.token : 'Bearer ' + login.token)
  }
  if (method === 'POST')
    headers.set(
      'Content-Type',
      (url.hostname === 'music.163.com' || url.hostname === 'interface3.music.163.com') ? 'application/x-www-form-urlencoded' : 'application/json',
    )
  const scope = typeof input.loginId === 'string' ? input.loginId + ':' + input.hash : 'public'
  const cooldownKey = (target: URL) => target.origin === MORO_GATEWAY ? MORO_GATEWAY : target.origin + target.pathname + '|' + scope
  const cooldownUntil = (key: string) => key === MORO_GATEWAY ? moroCooldownUntil : upstreamCooldowns.get(key) || 0
  const limitedResult = (until: number) => {
    c.header('Retry-After', String(Math.max(1, Math.ceil((until - Date.now()) / 1000))))
    c.header('X-Music-Status', 'rate_limited')
    return c.json({ error: RATE_LIMIT_MESSAGE, code: 'rate_limited' }, 429)
  }
  const cooldown = cooldownUntil(cooldownKey(url))
  if (cooldown > Date.now()) return limitedResult(cooldown)
  try {
    if (method === 'POST') {
      const search = qqMusicSearch(url, method, body)
      if (search) {
        try {
          const target = new URL('https://c.y.qq.com/soso/fcgi-bin/client_search_cp')
          target.searchParams.set('w', search.query)
          target.searchParams.set('p', String(search.page))
          target.searchParams.set('n', String(search.num))
          target.searchParams.set('format', 'json')
          target.searchParams.set('cr', '1')
          target.searchParams.set('new_json', '1')
          const searchCooldown = cooldownUntil(cooldownKey(target))
          if (searchCooldown > Date.now()) return limitedResult(searchCooldown)
          const r = await fetch(target, {
            method: 'GET',
            headers: new Headers({
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/106.0.0.0 Safari/537.36',
              Referer: 'https://y.qq.com/',
              Accept: 'application/json, text/plain, */*',
            }),
            signal: AbortSignal.timeout(9000),
            redirect: 'manual',
          })
          if (r.status === 429) {
            return limitedResult(rememberRateLimit(cooldownKey(target), r.headers.get('Retry-After')))
          }
          if (r.ok) {
            const converted = qqMusicSearchResult(
              JSON.parse(await upstreamText(r.body, 1200000)),
              search,
            )
            if (converted)
              return c.json({
                status: 200,
                statusText: 'OK',
                headers: { 'content-type': 'application/json; charset=utf-8' },
                text: JSON.stringify(converted),
              })
          }
        } catch {}
      }
    }
    const r = await fetch(url, {
      method,
      headers,
      body: method === 'POST' ? body : undefined,
      signal: AbortSignal.timeout(9000),
      redirect: 'manual',
    })
    if (r.status === 429)
      return limitedResult(rememberRateLimit(cooldownKey(url), r.headers.get('Retry-After')))
    const responseHeadersValue = responseHeaders(r)
    if (responseType === 'arraybuffer') {
      const bytes = await upstreamBytes(r.body, 131072)
      return c.json({
        status: r.status,
        statusText: r.statusText || '',
        headers: responseHeadersValue,
        base64: toBase64(bytes),
      })
    }
    const text = await upstreamText(r.body, 1200000)
    return c.json({
      status: r.status,
      statusText: r.statusText || '',
      headers: responseHeadersValue,
      text,
    })
  } catch (error) {
    const tooLarge = error instanceof BodyTooLarge
    const code = tooLarge ? 'too_large' : isTimeout(error) ? 'timeout' : 'network'
    const message = tooLarge
      ? '上游响应过大'
      : code === 'timeout'
        ? '上游请求超时'
        : '上游请求失败'
    c.header('X-Music-Status', code)
    return c.json({ error: message, code }, 502)
  }
})

export default music
