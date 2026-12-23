import { lxCatalogMediaUrl, lxCatalogRouteUrl } from '../../../../src/modules/lxCatalog'
import type { Entry } from '../tracks'
import type { LxCatalogTrack } from '../../../../src/modules/lxCatalog'
import { findLxBundle, resolveLxBundleTrack } from './client'

/** The namespace is disjoint from old plugin IDs. Even invalid tagged entries
 * must never be routed into the old plugin request bridge. */
export function isLxCatalogEntry(entry:Entry|undefined):boolean {
  return typeof entry?.source==='string'&&entry.source.startsWith('lx-catalog/')
}

export async function resolveLxCatalogEntry(entry:Entry,quality:string,signal?:AbortSignal):Promise<{url:string;rawLrc?:string}>{
  signal?.throwIfAborted()
  if(!/^lx-catalog\/[a-z0-9_-]{1,48}$/.test(entry.source)||typeof entry.item?.id!=='string'||!/^[A-Za-z0-9_-]{1,96}$/.test(entry.item.id))throw Error('音乐清单标识无效')
  const media=entry.item.media
  if(media?.kind==='lx'){
    const bundle=await findLxBundle(entry.source.slice('lx-catalog/'.length),signal)
    return resolveLxBundleTrack(bundle,entry.item as LxCatalogTrack,quality,signal)
  }
  if(media?.kind!=='direct')throw Error('音乐清单播放类型无效')
  const url=lxCatalogRouteUrl(media.url)
  if(!url)throw Error('音乐清单直连地址无效或不受支持')
  const lyric=entry.item.lyric
  const inline=typeof lyric==='string'&&lyric.length<=16000&&/^\s*\[(?:\d{1,3}:\d{2}|[a-z]{1,8}:)/i.test(lyric)?lyric:undefined
  return {url,...(inline?{rawLrc:inline}:{})}
}

/** Preserve a previously saved, credential-free direct link in a single legacy
 * entry. Never title-match or make a request to a disabled source. */
export function legacyDirectUrl(value:unknown):string {
  return lxCatalogMediaUrl(value)
}
