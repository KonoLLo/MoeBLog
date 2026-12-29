import type { EmbyServer } from '@shared/media/emby'
import { del, post } from '@/lib/api'
import { EmbyClient } from './client'

const bindingUrl = (server: EmbyServer) => '/api/video/admin/emby/' + encodeURIComponent(server.id) + '/bind'

export async function bindEmby(server: EmbyServer, username: string, password: string, signal: AbortSignal) {
  const client = new EmbyClient(server, () => {})
  // 密码只在浏览器和选定的 Emby 服务之间传递。
  const grant = await client.login(username, password, signal)
  try {
    await post(bindingUrl(server), grant, { signal })
  } finally {
    client.forget()
  }
}

export async function unbindEmby(server: EmbyServer) {
  await del(bindingUrl(server))
}
