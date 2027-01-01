<script setup lang="ts">
import { trackDraft } from './draft'
import { computed, onMounted, ref } from 'vue'
import { ChevronDown, ImagePlus, Loader2, Sparkles } from 'lucide-vue-next'
import { MdEditor, type ExposeParam } from 'md-editor-v3'
import 'md-editor-v3/lib/style.css'
import { post, put } from '@/lib/api'
import { prefs } from '@/lib/prefs'
import { toast } from '@/lib/toast'
import { imgBackend, uploadImage } from './uploadImage'

const props = defineProps<{ editing: any }>()
const emit = defineEmits<{ saved: []; cancel: []; unauthorized: [] }>()

const AI_TASKS = [
  { name: '续写', desc: '接着往下写 200–400 字' },
  { name: '润色', desc: '改得更通顺' },
  { name: '缩写', desc: '压缩到一半' },
  { name: '扩写', desc: '展开一倍' },
  { name: '改语气', desc: '二次元口吻' },
  { name: '标题建议', desc: '给 5 个候选' },
  { name: '错别字与病句', desc: '列出问题' },
]

const id = ref<number | null>(null)
const title = ref('')
const category = ref('')
const tagsText = ref('')
const slug = ref('')
const pinned = ref(false)
const cover = ref('')
const excerpt = ref('')
const content = ref('')
const editor = ref<ExposeParam>()

const coverUp = ref(false)
/** 助手收起后编辑器占满整条工作区 */
const narrowEditor = window.matchMedia('(max-width: 767px)').matches
const showAi = ref(!narrowEditor)

const metaPreview = computed(() => {
  const bits: string[] = []
  const cat = category.value.trim()
  if (cat) bits.push(cat)
  const tagCount = tagsText.value.split(',').map((t) => t.trim()).filter(Boolean).length
  if (tagCount) bits.push(`${tagCount} 个标签`)
  if (slug.value.trim()) bits.push('自定义链接')
  if (cover.value.trim()) bits.push('已设封面')
  return bits.join(' · ')
})
const excerptPreview = computed(() => excerpt.value.trim() || '留空自动生成')

/** 封面直接传到后台配的图床，省掉「先传图再复制地址」两步 */
async function pickCover(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return

  coverUp.value = true
  try {
    if (!(await imgBackend())) {
      toast('请先在「图片管理」中完成存储配置', 'err')
      return
    }
    cover.value = await uploadImage(file)
    toast('封面已上传', 'ok')
  } catch (err) {
    toast(err instanceof Error ? err.message : '上传失败', 'err')
  } finally {
    coverUp.value = false
  }
}

const saving = ref(false)
const aiBusy = ref('')
const aiOut = ref('')
const aiLeft = ref('每次消耗 1 次额度')

const editorTheme = computed(() => (prefs.dark ? 'dark' : 'light'))

/** 编辑器里拖进来、粘贴或点图标选的图片直接进图床，不用再手动复制地址 */
async function onUploadImg(files: File[], callback: (urls: string[]) => void) {
  if (!(await imgBackend())) {
    toast('请先在「图片管理」中完成存储配置', 'err')
    return callback([])
  }

  const urls: string[] = []
  for (const f of files) {
    try {
      urls.push(await uploadImage(f))
    } catch (e) {
      toast(e instanceof Error ? e.message : '有图片没传上去', 'err')
    }
  }
  callback(urls)
}

async function save(status: 'draft' | 'published') {
  if (saving.value) return
  if (!title.value.trim()) return toast('先填标题', 'err')
  saving.value = true
  const body = {
    title: title.value.trim(),
    content: content.value,
    category: category.value.trim(),
    tags: tagsText.value.split(',').map((t) => t.trim()).filter(Boolean),
    slug: slug.value.trim(),
    pinned: pinned.value,
    cover: cover.value.trim(),
    excerpt: excerpt.value.trim(),
    status,
  }
  try {
    if (id.value) await put('/api/blog/admin/posts/' + id.value, body)
    else await post('/api/blog/admin/posts', body)
    toast(status === 'published' ? '已发布' : '已存为草稿', 'ok')
    emit('saved')
  } catch (e: any) {
    if (e?.status === 401) return emit('unauthorized')
    toast(e instanceof Error ? e.message : '保存失败', 'err')
  } finally {
    saving.value = false
  }
}

async function runTask(task: string) {
  if (aiBusy.value) return
  // 使用编辑器保留的选区，点击工具栏后浏览器焦点已经移到按钮。
  const selection = editor.value?.getSelectedText()
  const text = (selection || content.value).trim()
  if (!text) return toast(selection ? '选中内容是空的' : '正文是空的', 'err')

  aiBusy.value = task
  aiOut.value = ''
  try {
    const r = await post<{ result: string; used: number; limit: number }>('/api/ai/write', { task, text })
    aiOut.value = r.result
    aiLeft.value = `今日剩余 ${r.limit - r.used} 次`
  } catch (e: any) {
    if (e?.status === 401) return emit('unauthorized')
    aiOut.value = e instanceof Error ? e.message : '生成失败'
  } finally {
    aiBusy.value = ''
  }
}

const draft = () => JSON.stringify([title.value, category.value, tagsText.value, slug.value,
  pinned.value, cover.value, excerpt.value, content.value])
let initial = draft()
trackDraft(() => initial !== draft())
onMounted(() => {
  const p = props.editing
  if (p?.id) {
    id.value = p.id
    title.value = p.title || ''
    category.value = p.category || ''
    tagsText.value = (p.tags || []).join(', ')
    slug.value = p.slug || ''
    pinned.value = !!p.pinned
    cover.value = p.cover || ''
    excerpt.value = p.excerpt || ''
    content.value = p.content || ''
  }
  initial = draft()
})
</script>

<template>
  <div class="wp">
    <div class="adm-head">
      <div>
        <p>展开下方条目填写文章信息，可在编辑器工具栏切换预览。</p>
      </div>
      <div class="adm-tools">
        <button class="btn btn-ghost btn-sm" @click="showAi = !showAi">
          <Sparkles class="size-4" />{{ showAi ? '收起助手' : '写作助手' }}
        </button>
        <button class="btn btn-ghost btn-sm" @click="emit('cancel')">取消</button>
        <button class="btn btn-soft btn-sm" :disabled="saving" @click="save('draft')">存为草稿</button>
        <button class="btn btn-sm" :disabled="saving" @click="save('published')">
          <Loader2 v-if="saving" class="size-4 animate-spin" />
          发布
        </button>
      </div>
    </div>

    <section class="card meta-panel mb-3">
      <details class="meta-item">
        <summary>
          <span class="meta-label">标题与置顶</span>
          <span class="meta-preview" :class="{ 'is-empty': !title.trim() }">{{ title.trim() || '未填写标题' }}</span>
          <span v-if="pinned" class="meta-flag">已置顶</span>
          <ChevronDown class="meta-chev size-4" />
        </summary>
        <div class="meta-body">
          <div class="flex flex-wrap items-end gap-3">
            <div class="field !mb-0 min-w-0 flex-1">
              <label>标题</label>
              <input v-model="title" class="inp" maxlength="160" placeholder="输入标题…" />
            </div>
            <div class="field !mb-0">
              <label>置顶</label>
              <button type="button" role="switch" class="sw" :class="{ on: pinned }" :aria-checked="pinned" aria-label="置顶" @click="pinned = !pinned"><i></i></button>
            </div>
          </div>
        </div>
      </details>

      <details class="meta-item">
        <summary>
          <span class="meta-label">分类、标签与封面</span>
          <span class="meta-preview" :class="{ 'is-empty': !metaPreview }">{{ metaPreview || '未填写' }}</span>
          <ChevronDown class="meta-chev size-4" />
        </summary>
        <div class="meta-body">
          <div class="grid grid-cols-1 gap-3 lg:grid-cols-[1fr_1.4fr_1fr_2fr]">
            <div class="field !mb-0">
              <label>分类</label>
              <input v-model="category" class="inp" maxlength="24" placeholder="如：架构" />
            </div>
            <div class="field !mb-0">
              <label>标签（逗号分隔）</label>
              <input v-model="tagsText" class="inp" placeholder="如：架构, 边缘计算" />
            </div>
            <div class="field !mb-0">
              <label>自定义链接（可空）</label>
              <input v-model="slug" class="inp" placeholder="留空自动生成" />
            </div>
            <div class="field !mb-0">
              <label>封面图（可空）</label>
              <div class="flex items-center gap-2">
                <input v-model="cover" class="inp min-w-0 flex-1" maxlength="500" placeholder="图片地址，或点右边上传到图床" />
                <label
                  class="btn btn-sm shrink-0 cursor-pointer select-none"
                  :class="{ 'pointer-events-none opacity-60': coverUp }"
                >
                  <Loader2 v-if="coverUp" class="size-4 animate-spin" />
                  <ImagePlus v-else class="size-4" />
                  {{ coverUp ? '上传中…' : '上传' }}
                  <input type="file" accept="image/*" class="hidden" @change="pickCover" />
                </label>
                <img
                  v-if="cover"
                  :src="cover"
                  alt=""
                  referrerpolicy="no-referrer"
                  class="h-10 w-16 shrink-0 rounded-xs border border-line object-cover"
                />
              </div>
            </div>
          </div>
        </div>
      </details>

      <details class="meta-item">
        <summary>
          <span class="meta-label">简介</span>
          <span class="meta-preview" :class="{ 'is-empty': !excerpt.trim() }">{{ excerptPreview }}</span>
          <span class="meta-count">{{ excerpt.length }}/300</span>
          <ChevronDown class="meta-chev size-4" />
        </summary>
        <div class="meta-body">
          <div class="field !mb-0">
            <label>简介（可空）</label>
            <textarea
              v-model="excerpt"
              class="inp !h-auto min-h-[72px] resize-y !rounded-[var(--radius-input)] py-2.5 leading-relaxed"
              maxlength="300"
              rows="2"
              placeholder="留空时自动从正文生成，用于首页、文章列表、详情页与 RSS 摘要"
            ></textarea>
          </div>
          <p class="mt-2 text-[12px] text-faint">简介留空时，会自动从正文截取一段作为摘要；封面留空时，列表页自动用正文里的第一张图。</p>
        </div>
      </details>
    </section>

    <div class="wp-body">
      <section class="card wp-editor overflow-hidden">
        <MdEditor
          ref="editor"
          v-model="content"
          editor-id="write-editor"
          :preview="!narrowEditor"
          :theme="editorTheme"
          :toolbars-exclude="['github', 'save', 'mermaid', 'katex']"
          style="height: 100%"
          placeholder="# 标题

正文…"
          @on-upload-img="onUploadImg"
        />
      </section>

      <!-- AI 助手 -->
      <aside v-if="showAi" class="card wp-ai p-4">
        <div class="mb-3 flex items-center gap-2">
          <span class="grid size-7 place-items-center rounded-[9px] bg-gradient-to-br from-primary to-accent text-on-primary">
            <Sparkles class="size-3.5" />
          </span>
          <b class="text-[14.5px] font-extrabold">写作助手</b>
          <span class="ml-auto text-[11.5px] text-faint">{{ aiLeft }}</span>
        </div>

        <p class="mb-3 text-[12px] leading-relaxed text-faint">
          先在正文里选中一段再点功能，只处理选中的部分；不选就处理全文。
        </p>

        <div class="space-y-1.5">
          <button
            v-for="t in AI_TASKS"
            :key="t.name"
            class="flex w-full items-center justify-between gap-2 rounded-[var(--r-s)] border border-line px-3 py-2 text-left transition-all hover:border-primary-line hover:bg-primary-soft disabled:opacity-50"
            :disabled="!!aiBusy"
            @click="runTask(t.name)"
          >
            <span class="text-[13.5px] font-bold">{{ t.name }}</span>
            <span class="text-[11.5px] text-faint">{{ aiBusy === t.name ? '生成中…' : t.desc }}</span>
          </button>
        </div>

        <div v-if="aiOut" class="mt-3 rounded-md bg-surface-2 p-3 text-[13px] leading-relaxed whitespace-pre-wrap">
          {{ aiOut }}
        </div>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.wp-editor :deep(.md-editor) {
  --md-color: var(--text);
  --md-bk-color: var(--surface);
  --md-bk-color-outstand: var(--surface-2);
  --md-border-color: var(--line);
  --md-hover-color: var(--primary);
}
@media (max-width: 959px), (pointer: coarse) {
  .wp-editor :deep(.md-editor-toolbar-item) {
    min-width: 44px;
    min-height: 44px;
    justify-content: center;
  }
  .wp-editor :deep(.md-editor-toolbar-wrapper) {
    overscroll-behavior-x: contain;
  }
}
.meta-panel {
  overflow: hidden;
}
.meta-item + .meta-item {
  border-top: 1px solid var(--color-border);
}
.meta-item > summary {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 42px;
  padding: 8px 16px;
  list-style: none;
  cursor: pointer;
  user-select: none;
  transition: background var(--dur-fast) var(--ease-out);
}
.meta-item > summary::-webkit-details-marker {
  display: none;
}
.meta-item > summary:hover {
  background: color-mix(in oklch, var(--color-primary) 6%, transparent);
}
.meta-item > summary:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}
.meta-label {
  flex: none;
  font-size: 13px;
  font-weight: 700;
  color: var(--color-text-muted);
}
.meta-preview {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  font-size: 13px;
  color: var(--color-text);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.meta-preview.is-empty {
  font-weight: 400;
  color: var(--color-text-subtle);
}
.meta-flag,
.meta-count {
  flex: none;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--color-surface-muted);
  color: var(--color-text-subtle);
  font-size: 11.5px;
  line-height: 1.6;
}
.meta-flag {
  background: var(--color-primary-soft);
  color: var(--color-primary);
}
.meta-chev {
  flex: none;
  color: var(--color-text-subtle);
  transition: transform var(--dur-fast) var(--ease-out);
}
.meta-item[open] .meta-chev {
  transform: rotate(180deg);
}
.meta-body {
  padding: 0 16px 16px;
}

/* 宽屏把整屏高度吃满：头部和表单固定，编辑器拿走剩下的全部，页面本身不再整条滚动 */
@media (min-width: 1280px) {
  .wp {
    display: flex;
    flex-direction: column;
    height: calc(100dvh - var(--adm-bar-height) - max(48px, env(safe-area-inset-bottom)));
    min-height: 520px;
  }
  .wp:has(.meta-item[open]) {
    height: auto;
  }
  .wp-body {
    display: flex;
    gap: 16px;
    flex: 1;
    min-height: 0;
  }
  .wp:has(.meta-item[open]) .wp-body {
    height: min(68dvh, 760px);
    min-height: 480px;
  }
  .wp-editor {
    flex: 1;
    min-width: 0;
  }
  .wp-ai {
    width: 300px;
    flex: none;
    overflow-y: auto;
  }
}

/* 窄屏放不下并排：编辑器给一个够写的固定高度，助手落到它下面 */
@media (max-width: 1279px) {
  .wp-body {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
  }
  .wp-editor {
    height: 64dvh;
    min-height: 420px;
  }
}
@media (max-width: 639px) {
  .wp .adm-tools { display: grid; grid-template-columns: 1fr 1fr; width: 100%; }
  .wp .adm-tools button { min-height: var(--touch-target); }
}
</style>
