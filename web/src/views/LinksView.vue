<script setup lang="ts">
import { onMounted, onScopeDispose, ref } from 'vue'
import { ArrowUpRight, Check, Link2, Plus, Send } from 'lucide-vue-next'
import { linkFormError, linkLimits, type FriendLink, type LinkForm, type LinkPage } from '@shared/friendLinks'
import PageHeading from '@/components/PageHeading.vue'
import PageNav from '@/components/PageNav.vue'
import { publicAssetUrl } from '@/lib/assets'
import { api, post } from '@/lib/api'

const endpoint = '/api/blog/links'
const links = ref<FriendLink[]>([])
const broken = ref(new Set<string>())
const page = ref(1)
const hasNext = ref(false)
const loading = ref(true)
const error = ref('')
const lifetime = new AbortController()
onScopeDispose(() => lifetime.abort())
onMounted(() => load(1))

async function load(n: number) {
  loading.value = true
  error.value = ''
  page.value = n
  try {
    const data = await api<LinkPage<FriendLink>>(endpoint + '?page=' + n, { signal: lifetime.signal })
    links.value = data.items
    hasNext.value = data.hasNext
  } catch (e) {
    error.value = e instanceof Error ? e.message : '友链加载失败'
  } finally {
    loading.value = false
  }
}

const emptyForm = (): LinkForm => ({ name: '', url: '', description: '', logo: '', note: '' })
const form = ref(emptyForm())
const expanded = ref(false)
const sending = ref(false)
const submitted = ref(false)
const issue = ref('')

async function submit() {
  if (sending.value) return
  issue.value = linkFormError(form.value)
  if (issue.value) return
  sending.value = true
  try {
    await post(endpoint, form.value, { signal: lifetime.signal })
    submitted.value = true
    expanded.value = false
    form.value = emptyForm()
  } catch (e) {
    issue.value = e instanceof Error ? e.message : '提交失败，请稍后重试'
  } finally {
    sending.value = false
  }
}

function hostOf(url: string) { return new URL(url).host }
</script>

<template>
  <div class="paper-page space-y-5">
    <header class="paper-toolbar">
      <PageHeading section="links" />
      <button class="btn btn-soft" :disabled="sending" :aria-expanded="expanded" aria-controls="link-form"
        @click="expanded = !expanded; submitted = false">
        <Plus v-if="!expanded" class="size-4" />{{ expanded ? '收起申请' : '申请友链' }}
      </button>
    </header>

    <form v-show="expanded" id="link-form" class="card apply" @submit.prevent="submit">
      <h2 class="text-lg font-bold">申请友链</h2>
      <p class="mt-1 text-sm text-dim">站长审核通过后，网站会显示在这里。申请说明仅站长可见。</p>
      <fieldset :disabled="sending" class="mt-4 grid min-w-0 gap-4 md:grid-cols-2">
        <label>网站名称<input v-model.trim="form.name" class="inp" required :maxlength="linkLimits.name" placeholder="你的站点名称" /></label>
        <label>网站地址<input v-model.trim="form.url" class="inp" type="url" required :maxlength="linkLimits.url" placeholder="https://example.com" /></label>
        <label class="md:col-span-2">Logo 地址 <small>选填</small>
          <input v-model.trim="form.logo" class="inp" type="url" :maxlength="linkLimits.logo" placeholder="https://example.com/logo.png" />
        </label>
        <label>网站简介<textarea v-model="form.description" class="inp" rows="3" required :maxlength="linkLimits.description"
          placeholder="简单介绍一下你的网站，会展示在友链卡片上"></textarea></label>
        <label>申请说明 <small>选填</small><textarea v-model="form.note" class="inp" rows="3" :maxlength="linkLimits.note"
          placeholder="可以留下互链页面地址，或给站长捎句话"></textarea></label>
      </fieldset>
      <div class="mt-4 flex flex-wrap items-center justify-end gap-3">
        <p v-if="issue" role="alert" class="mr-auto text-sm text-err">{{ issue }}</p>
        <button type="submit" class="btn" :disabled="sending">
          <Send class="size-4" />{{ sending ? '提交中…' : '提交申请' }}
        </button>
      </div>
    </form>
    <p v-if="submitted" class="card flex items-center gap-2 p-4 text-primary-deep" role="status">
      <Check class="size-5 shrink-0" />申请已提交，审核通过后会在这里展示。
    </p>
    <div v-if="loading" role="status" class="empty">正在加载友链…</div>
    <div v-else-if="error" role="alert" class="empty">{{ error }} <button class="btn btn-soft" @click="load(page)">重试</button></div>
    <div v-else-if="links.length" class="stagger grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <a v-for="l in links" :key="l.id" class="lcard group" :href="l.url" target="_blank" rel="noopener noreferrer ugc">
        <span class="avatar" aria-hidden="true">
          <img v-if="l.logo && !broken.has(l.logo)" :src="l.logo" alt="" loading="lazy" decoding="async"
            referrerpolicy="no-referrer" class="size-full object-cover" @error="broken.add(l.logo)" />
          <template v-else>{{ Array.from(l.name)[0] }}</template>
        </span>
        <span class="min-w-0 flex-1 text-left">
          <b class="flex items-center gap-1 text-[17px] font-bold break-all">
            {{ l.name }}
            <ArrowUpRight class="size-3.5 opacity-0 transition-all duration-200 group-hover:translate-x-0.5 group-hover:opacity-60" />
          </b>
          <span class="mt-1 line-clamp-2 break-all text-[14px] text-dim">{{ l.description }}</span>
          <span class="mt-0.5 block truncate text-[12px] text-faint">{{ hostOf(l.url) }}</span>
        </span>
        <Link2 class="size-4 shrink-0 text-faint transition-colors group-hover:text-primary" />
      </a>
    </div>

    <div v-else-if="!expanded && !submitted" class="card letter">
      <img :src="publicAssetUrl('/deco/book-kitten.webp')" alt="" width="156" height="104" />
      <h2>这里还没有友链</h2>
      <p>想交换链接？点「申请友链」介绍一下你的网站吧。</p>
      <RouterLink to="/about/" class="btn btn-soft">关于我 <ArrowUpRight class="size-4" /></RouterLink>
    </div>
    <PageNav v-if="!loading && !error" :page="page" :pages="0" :has-next="hasNext" @change="load" />
    <RouterLink v-if="links.length" to="/about/" class="btn btn-ghost">联系我 <ArrowUpRight class="size-4" /></RouterLink>
  </div>
</template>

<style scoped>
.apply { padding: clamp(16px, 3vw, 26px); }
.apply label { min-width: 0; font-size: 14px; font-weight: 600; }
.apply small { margin-left: 4px; color: var(--faint); font-weight: 400; }
.apply .inp { display: block; margin-top: 6px; font-weight: 400; }
.apply textarea { resize: vertical; }
.letter {
  text-align:center; padding: clamp(34px,6vw,72px) 18px;
  background: linear-gradient(175deg, var(--surface) 72%, var(--primary-soft) 72.2%);
}
.letter img { margin: 0 auto 15px; }
.letter h2 { font-weight: 700; font-size: 22px; }
.letter p { margin: 8px 0 20px; color: var(--dim); font-size: 15px; }
.lcard {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 20px;
  border-radius: var(--radius-panel);
  border: 1px solid var(--line);
  background: var(--surface);
  box-shadow: var(--sh-card);
  transition: transform 0.28s var(--ease-out), box-shadow 0.28s var(--ease-out), border-color 0.2s ease;
}
.lcard:hover {
  transform: translateY(-2px);
  border-color: var(--primary-line);
  box-shadow: var(--sh-card-h);
}

.avatar {
  overflow: hidden;
  display: grid;
  place-items: center;
  width: 46px;
  height: 46px;
  flex: none;
  border-radius: 14px;
  background: var(--primary-soft);
  border: 1px solid var(--primary-line);
  color: var(--primary-deep);
  transform: rotate(-4deg);
  font-size: 18px;
  font-weight: 800;
}
</style>
