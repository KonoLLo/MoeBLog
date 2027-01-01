<script setup lang="ts">
import PageHeading from '@/components/PageHeading.vue'
import type { Component } from 'vue'
import {
  ArrowUp,
  ChevronRight,
  Download,
  File,
  FileArchive,
  FileAudio,
  FileCode,
  FileImage,
  FileText,
  FileVideo,
  Folder,
  Loader2,
  RefreshCw,
} from 'lucide-vue-next'
import { useDriveDirectory, type DriveFile } from '@/features/drive/useDriveDirectory'
import { fmtSize } from '@/lib/format'

const { path, files, provider, loading, err, crumbs, parent, sorted, dirPage, total, load, go, open } = useDriveDirectory()

const KINDS: Record<string, string[]> = {
  img: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'svg', 'bmp', 'ico', 'heic'],
  vid: ['mp4', 'mkv', 'webm', 'avi', 'mov', 'flv', 'm4v', 'ts', 'rmvb', 'wmv'],
  aud: ['mp3', 'flac', 'wav', 'm4a', 'ogg', 'aac', 'wma', 'opus'],
  arc: ['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'iso'],
  doc: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md', 'epub', 'mobi', 'azw3', 'csv'],
  code: ['js', 'ts', 'json', 'html', 'css', 'vue', 'py', 'go', 'java', 'sh', 'yml', 'yaml', 'toml', 'xml', 'sql'],
}

function kindOf(f: DriveFile): string {
  if (f.isDir) return 'dir'
  const ext = f.name.includes('.') ? f.name.split('.').pop()!.toLowerCase() : ''
  for (const k in KINDS) if (KINDS[k].includes(ext)) return k
  return 'file'
}

const ICONS: Record<string, Component> = {
  img: FileImage,
  vid: FileVideo,
  aud: FileAudio,
  arc: FileArchive,
  doc: FileText,
  code: FileCode,
  file: File,
}

function fmtTime(s: string | null): string {
  if (!s) return ''
  const d = new Date(s)
  if (Number.isNaN(d.getTime())) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}
</script>

<template>
  <section class="paper-page">
    <div class="paper-toolbar mb-4">
      <PageHeading section="drive" note="点击文件名打开直链" />
      <button class="btn btn-soft" :disabled="loading" @click="load(path, dirPage, true)">
        <RefreshCw class="size-4" :class="{ 'animate-spin': loading }" />刷新
      </button>
    </div>

    <div class="card overflow-hidden directory">
      <div class="crumbs flex flex-wrap items-center gap-1 border-b border-line bg-surface-2/60 px-4 py-3 text-[13.5px] sm:px-6">
        <template v-for="(c, i) in crumbs" :key="c.path">
          <ChevronRight v-if="i" class="size-3.5 shrink-0 text-faint" />
          <button
            class="rounded-[var(--r-s)] px-2 py-1 font-semibold transition-colors hover:bg-primary-soft hover:text-primary-deep"
            :class="i === crumbs.length - 1 ? 'text-text' : 'text-dim'"
            @click="go(c.path)"
          >
            {{ c.name }}
          </button>
        </template>
        <span v-if="!loading && !err" class="ml-auto flex items-center gap-2 text-[12.5px] text-faint">
          <span>{{ total }} 项</span>
          <span v-if="provider && provider !== 'unknown'">· {{ provider }}</span>
        </span>
      </div>

      <div v-if="loading" class="flex items-center justify-center gap-2 py-16 text-faint">
        <Loader2 class="size-5 animate-spin" />读取目录…
      </div>
      <div v-else-if="err" class="empty">{{ err }}</div>
      <div v-else-if="!files.length" class="empty">这个目录是空的</div>

      <div v-else class="divide-y divide-dashed divide-line">
        <button v-if="path !== '/'" class="row text-dim" @click="go(parent)">
          <span class="ic"><ArrowUp class="size-4" /></span>
          <span class="nm font-semibold">返回上级</span>
        </button>

        <button v-for="f in sorted" :key="f.name" class="row group" @click="open(f)">
          <span class="ic" :class="kindOf(f)">
            <Folder v-if="f.isDir" class="size-4" />
            <component :is="ICONS[kindOf(f)]" v-else class="size-4" />
          </span>
          <span class="nm" :title="f.name">{{ f.name }}</span>
          <span class="hidden w-36 shrink-0 text-right text-[12.5px] text-faint sm:block">
            {{ fmtTime(f.modified) }}
          </span>
          <span class="w-20 shrink-0 text-right text-[12.5px] text-faint">
            {{ f.isDir ? '目录' : fmtSize(f.size) }}
          </span>
          <span v-if="!f.isDir" class="chip hidden shrink-0 opacity-0 transition-opacity group-hover:opacity-100 sm:inline-flex">
            <Download class="size-3" />直链
          </span>
          <span v-else class="hidden w-[62px] shrink-0 sm:block"></span>
        </button>
      </div>
      <div v-if="total > 200 && !loading" class="flex justify-center items-center gap-3 my-4">
        <button class="btn btn-soft" :disabled="dirPage===1" @click="load(path,dirPage-1)">上一页</button>
        {{ dirPage }} / {{ Math.ceil(total/200) }}
        <button class="btn btn-soft" :disabled="dirPage*200>=total" @click="load(path,dirPage+1)">下一页</button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.directory .crumbs { padding-block: 6px; background: color-mix(in srgb,var(--primary-soft) 52%,var(--surface)); }
.crumbs button { min-height: 44px; max-width: 100%; overflow-wrap: anywhere; }
.crumbs button:hover { color: var(--primary-deep); text-decoration: underline var(--primary-line) 3px; }
.row {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 12px;
  padding: 11px clamp(14px, 3vw, 24px);
  text-align: left;
  transition: background 0.18s ease;
}
.row:hover {
  color: var(--primary-deep);
}

.ic {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  flex: none;
  border-radius: 10px; border: 1px solid var(--line);
  background: var(--surface-2);
  color: var(--dim);
  transition: transform 0.24s var(--ease), background 0.2s ease, color 0.2s ease;
}
.ic.dir {
  background: var(--primary-soft); border-color: var(--primary-line);
  color: var(--primary-deep);
}
/* 文件类型只换图标色，底色统一：类型靠色相区分，但不能抢目录的风头 */
.ic.img {
  color: oklch(56% 0.09 150);
}
.ic.vid {
  color: oklch(56% 0.09 260);
}
.ic.aud {
  color: oklch(58% 0.1 320);
}
.ic.arc {
  color: oklch(60% 0.09 70);
}
.ic.doc {
  color: oklch(56% 0.08 230);
}
.ic.code {
  color: oklch(56% 0.08 290);
}
.row:hover .ic {
  transform: scale(1.08);
}

.nm {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14.5px;
  font-weight: 500;
}
.row:hover .nm {
  color: var(--primary-deep);
}
</style>
