/**
 * 走后台配好的图床传图，返回能直接写进正文或封面的地址。
 * 库里存的是站内相对路径，外链要能贴到别处才补域名。
 */
export async function uploadImage(file: File): Promise<string> {
  if (file.size > 10 * 1024 * 1024) throw new Error('单张不能超过 10 MB')

  const fd = new FormData()
  fd.append('file', file)
  const res = await fetch('/api/img/upload', { method: 'POST', body: fd })
  const data = (await res.json().catch(() => null)) as { url?: string; error?: string } | null
  if (!res.ok || !data?.url) throw new Error(data?.error || `上传失败（HTTP ${res.status}）`)

  return /^https?:\/\//i.test(data.url) ? data.url : new URL(data.url, location.origin).href
}

/** 图床后端配没配好。没配就提示去后台配，而不是让用户对着一个转圈的按钮等报错 */
export async function imgBackend(): Promise<string | null> {
  const res = await fetch('/api/img/config')
  if (!res.ok) return null
  const d = (await res.json().catch(() => null)) as { configured?: boolean; backend?: string | null } | null
  return d?.configured ? d.backend ?? 'configured' : null
}
