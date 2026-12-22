import { readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'

const D1_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const KV_ID = /^[0-9a-f]{32}$/i
const stringValue = (line, key) => {
  const match = line.match(new RegExp('^\\s*' + key + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')\\s*(?:#.*)?$'))
  return match ? match[1] ?? match[2] : undefined
}

/** Only supports the canonical, deliberately ID-less production template. Fail closed on ambiguity. */
export function pinProductionBindings(source, d1, kv) {
  if (typeof d1 !== 'string' || typeof kv !== 'string' || !D1_ID.test(d1) || !KV_ID.test(kv)) {
    throw new Error('Expected one D1 UUID and one KV namespace ID (32 hexadecimal characters)')
  }
  const lines = source.split(/\r?\n/)
  const sections = { root: [], d1_databases: [], kv_namespaces: [] }
  const counts = { d1_databases: 0, kv_namespaces: 0 }
  let section = 'root'
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    if (trimmed.startsWith('[')) {
      const match = trimmed.match(/^\[\[?\s*([a-zA-Z0-9_.-]+)\s*\]\]?\s*(?:#.*)?$/)
      if (!match) throw new Error('Unsupported TOML section syntax')
      section = match[1]
      if (section === 'd1_databases' || section === 'kv_namespaces') {
        if (!trimmed.startsWith('[[') || !trimmed.match(/\]\]\s*(?:#.*)?$/) || ++counts[section] !== 1)
          throw new Error('Expected exactly one array section for ' + section)
      } else if (/(?:^|\.)(?:d1_databases|kv_namespaces)(?:\.|$)/.test(section)) {
        throw new Error('Unexpected environment-specific database or KV section')
      }
      continue
    }
    if (section in sections) {
      const key = line.match(/^\s*([a-zA-Z0-9_-]+)\s*=/)?.[1]
      if (!key) throw new Error('Unsupported assignment in ' + section)
      if (sections[section].some(item => item.key === key)) throw new Error('Duplicate configuration key: ' + key)
      sections[section].push({ key, line, index: i })
    } else if (['DB', 'CACHE'].includes(stringValue(line, 'binding'))) {
      throw new Error('Duplicate production binding outside its expected section')
    }
  }
  const requireValue = (group, key, expected) => {
    const entry = sections[group].find(item => item.key === key)
    if (!entry || stringValue(entry.line, key) !== expected) throw new Error('Missing or unexpected ' + group + '.' + key)
    return entry.index
  }
  requireValue('root', 'name', 'moeblog')
  const dbAt = requireValue('d1_databases', 'binding', 'DB')
  requireValue('d1_databases', 'database_name', 'moeblog')
  const kvAt = requireValue('kv_namespaces', 'binding', 'CACHE')
  if (counts.d1_databases !== 1 || counts.kv_namespaces !== 1) throw new Error('Expected one D1 and one KV section')
  if (sections.d1_databases.some(({key}) => ['database_id', 'preview_database_id'].includes(key)) ||
      sections.kv_namespaces.some(({key}) => ['id', 'preview_id'].includes(key))) {
    throw new Error('Template must not contain production or preview resource IDs')
  }
  // Insert after each binding, keeping the rest of the portable template intact.
  const additions = [[dbAt, 'database_id = "' + d1.toLowerCase() + '"'], [kvAt, 'id = "' + kv.toLowerCase() + '"']]
  for (const [index, assignment] of additions.sort((a,b) => b[0] - a[0])) lines.splice(index + 1, 0, assignment)
  return lines.join(source.includes('\r\n') ? '\r\n' : '\n')
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    if (process.argv.length !== 4) throw new Error('Usage: node scripts/pin-production-bindings.mjs <d1-uuid> <kv-id>')
    const input = new URL('../wrangler.toml', import.meta.url)
    const output = new URL('../.wrangler.production.toml', import.meta.url)
    const data = pinProductionBindings(readFileSync(input, 'utf8'), process.argv[2], process.argv[3])
    const temp = new URL('../.wrangler.production.' + randomUUID() + '.tmp', import.meta.url)
    try {
      writeFileSync(temp, data, { mode: 0o600, flag: 'wx' })
      renameSync(temp, output)
    } finally { rmSync(temp, { force: true }) }
    console.log('Production binding configuration generated.')
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Production binding configuration failed')
    process.exitCode = 1
  }
}
