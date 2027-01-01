<script setup lang="ts">
import { computed, nextTick, ref, shallowRef } from 'vue'
import { ArrowDown, ArrowUp, Check, ExternalLink, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-vue-next'
import { resolveNavIcon, type NavMenuEntry } from '@/lib/nav'
import { FOOTER_FIELDS, NAV_GROUP_OPTIONS } from './fields'
import type { SiteModel } from './useSiteSettings'

const props = defineProps<{ part: 'nav' | 'footer'; model: SiteModel['nav'] }>()
const { navItems, moveNavItem, removeNavItem, addNavItem, resetNav, form } = props.model
type Group = NavMenuEntry['group']
const selected = ref<Group>('main')
const editing = shallowRef<NavMenuEntry>()
const editor = ref<HTMLElement>()
const groups = computed(() => NAV_GROUP_OPTIONS.map(g => ({
  ...g, rows: navItems.value.filter(item => item.group === g.value),
})))

function open(item: NavMenuEntry) {
  selected.value = item.group
  editing.value = item
  nextTick(() => editor.value?.querySelector<HTMLInputElement>('.nav-form input')?.focus())
}
function add(group: Group) {
  if (navItems.value.length >= 30) return
  addNavItem(group)
  open(navItems.value[navItems.value.length - 1])
}
function transfer(item: NavMenuEntry) {
  const group = item.group === 'main' ? 'more' : 'main'
  navItems.value.splice(navItems.value.indexOf(item), 1)
  item.group = group
  navItems.value.push(item)
  selected.value = group
  editing.value = undefined
}
</script>

<template>
    <section v-if="part === 'nav'" ref="editor" class="card p-5">
      <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
        <h3 class="h-sec">导航菜单 <small class="text-faint text-xs font-normal">{{ navItems.length }} / 30</small></h3>
        <div class="flex items-center gap-2">
          <button v-if="navItems.length<30 && !navItems.some(item=>item.url==='/listen/' || item.url==='/listen')"
            type="button" class="btn btn-ghost btn-sm" @click="navItems.push({label:'听书',url:'/listen/',group:'main',newTab:false}); selected='main'; editing=undefined">
            <Plus class="size-4" />添加听书
          </button>
          <button class="btn btn-sm btn-ghost" type="button" @click="resetNav(); editing=undefined; selected='main'">
            <RotateCcw class="size-4" />恢复默认
          </button>
        </div>
      </div>

      <div class="nav-tabs" role="group" aria-label="选择菜单">
        <button v-for="group in groups" :key="group.value" type="button" :aria-pressed="selected===group.value"
          @click="selected=group.value; editing=undefined">{{ group.label }} · {{ group.rows.length }}</button>
      </div>
      <div class="nav-columns">
        <section v-for="group in groups" :key="group.value" :aria-label="group.label" class="nav-group"
          :class="{active:selected===group.value}">
          <div class="nav-heading">
            <h4>{{ group.label }} <span class="text-faint font-normal">{{ group.rows.length }}</span></h4>
            <button type="button" class="adm-link" :disabled="navItems.length>=30" :aria-label="'添加到'+group.label" @click="add(group.value)">
              <Plus class="size-4" />添加
            </button>
          </div>
          <p v-if="!group.rows.length" class="text-faint text-sm py-3">暂无菜单项</p>
          <div v-for="(item,i) in group.rows" :key="i" class="nav-entry">
            <button type="button" class="nav-summary" :aria-expanded="editing===item"
              :aria-label="'编辑'+(item.label || '新菜单项')" @click="editing===item ? editing=undefined : open(item)">
              <component :is="resolveNavIcon(item.url)" class="size-4" />
              <strong class="truncate">{{ item.label || '新菜单项' }}</strong>
              <span class="truncate text-faint text-xs" :title="item.url">{{ item.url || '待填写链接' }}</span>
              <ExternalLink v-if="item.newTab" class="size-3.5" aria-label="新窗口" />
              <Pencil class="size-4" />
            </button>
            <div v-if="editing===item" class="nav-form" @keydown.esc.stop="editing=undefined">
              <label>菜单名称<input v-model="item.label" class="inp" maxlength="24" placeholder="菜单名称" /></label>
              <label>菜单链接<input v-model="item.url" class="inp" maxlength="300" placeholder="/about/ 或 https://…" /></label>
              <div class="nav-actions">
                <label class="inline-flex gap-2 items-center"><input v-model="item.newTab" type="checkbox" class="adm-cb" />新窗口</label>
                <button type="button" class="adm-link ml-auto" @click="transfer(item)">
                  移至{{ group.value==='main' ? '更多菜单' : '主菜单' }}
                </button>
              </div>
              <div class="nav-actions">
                <button type="button" aria-label="上移" title="上移" :disabled="i===0" @click="moveNavItem(navItems.indexOf(item),-1)"><ArrowUp class="size-4" /></button>
                <button type="button" aria-label="下移" title="下移" :disabled="i===group.rows.length-1" @click="moveNavItem(navItems.indexOf(item),1)"><ArrowDown class="size-4" /></button>
                <button type="button" aria-label="删除" title="删除" class="text-err" @click="removeNavItem(navItems.indexOf(item)); editing=undefined"><Trash2 class="size-4" /></button>
                <button type="button" class="btn btn-sm ml-auto" @click="editing=undefined"><Check class="size-4" />完成</button>
              </div>
            </div>
          </div>
        </section>
      </div>
      <p class="mt-3 text-xs leading-relaxed text-faint">点菜单项编辑或排序，修改后点击页面顶部的保存。酒馆入口固定在顶部导航栏。</p>
    </section>

    <section v-if="part === 'footer'" class="card p-5">
      <h3 class="h-sec mb-4">页脚</h3>
      <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div v-for="f in FOOTER_FIELDS" :key="f.key" class="field !mb-0">
          <label :for="`st-${f.key}`">{{ f.label }}</label>
          <input
            :id="`st-${f.key}`"
            v-model="form[f.key]"
            class="inp"
            :placeholder="f.placeholder"
            :maxlength="f.maxlength"
          />
        </div>
      </div>
      <p class="mt-3 text-[12px] leading-relaxed text-faint">
        版权文案留空时自动按「© 建站年份–当前年 站点名」生成；ICP 备案号显示在页脚并链接到工信部备案系统。
      </p>
    </section>
</template>

<style scoped>
.nav-columns { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:24px }
.nav-group { min-width:0 }
.nav-heading, .nav-summary, .nav-actions { display:flex; align-items:center; gap:10px; font-size:14px }
.nav-heading { justify-content:space-between; font-weight:650; color:var(--dim) }
.nav-entry { border-top:1px solid var(--line) }
.nav-summary { width:100%; min-height:44px; text-align:left; padding:0 4px }
.nav-summary strong { max-width:45%; font-weight:550 }
.nav-summary span { flex:1; min-width:0 }
.nav-summary svg { flex:none }
.nav-summary svg:last-child { color:var(--dim) }
.nav-summary:hover, .nav-summary[aria-expanded=true] { color:var(--primary) }
.nav-form { padding:4px 4px 12px; display:grid; gap:10px; font-size:13px }
.nav-form .inp { margin-top:4px; width:100% }
.nav-actions { gap:4px; flex-wrap:wrap }
.nav-actions button, .nav-heading button { display:inline-flex; align-items:center; justify-content:center; min-height:44px; min-width:44px; border-radius:var(--r-s) }
.nav-actions button:not(.btn):hover:enabled { background:var(--color-surface-3) }
.nav-actions button:disabled { opacity:.4 }
.nav-tabs { display:none }
@container (max-width:760px) {
  .nav-columns { display:block }
  .nav-group:not(.active), .nav-heading h4 { display:none }
  .nav-heading { justify-content:flex-end }
  .nav-tabs { display:flex; border-radius:var(--r-s); padding:3px; background:var(--color-surface-3) }
  .nav-tabs button { flex:1; font-size:14px; min-height:44px; border-radius:var(--r-s) }
  .nav-tabs button[aria-pressed=true] { background:var(--color-surface); color:var(--primary); font-weight:650; box-shadow:0 1px 3px #0001 }
}
</style>
