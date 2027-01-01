<script setup lang="ts">
import { ArrowDown, ArrowUp, Plus, RotateCcw, Trash2 } from 'lucide-vue-next'
import SelectMenu from '@/components/SelectMenu.vue'
import { FOOTER_FIELDS, NAV_GROUP_OPTIONS } from './fields'
import type { SiteModel } from './useSiteSettings'

const props = defineProps<{ part: 'nav' | 'footer'; model: SiteModel['nav'] }>()
const {
  navItems, moveNavItem, removeNavItem, addNavItem, resetNav, form,
} = props.model
</script>

<template>
    <section v-if="part === 'nav'" class="card p-5">
      <h3 class="h-sec mb-4">导航菜单</h3>
      <div class="nav-editor">
        <div v-for="(item, i) in navItems" :key="i" class="nav-row">
          <div class="nav-group">
            <SelectMenu v-model="item.group" block :options="NAV_GROUP_OPTIONS" />
          </div>
          <input
            v-model="item.label"
            class="inp nav-label"
            placeholder="菜单名称"
            maxlength="24"
            aria-label="菜单名称"
          />
          <input
            v-model="item.url"
            class="inp nav-url"
            placeholder="/about/ 或 https://…"
            maxlength="300"
            aria-label="菜单链接"
          />
          <label class="nav-newtab">
            <input v-model="item.newTab" type="checkbox" class="adm-cb" />
            新窗口
          </label>
          <div class="nav-ops">
            <button
              class="nav-op"
              type="button"
              title="上移"
              :disabled="i === 0"
              @click="moveNavItem(i, -1)"
            >
              <ArrowUp class="size-4" />
            </button>
            <button
              class="nav-op"
              type="button"
              title="下移"
              :disabled="i === navItems.length - 1"
              @click="moveNavItem(i, 1)"
            >
              <ArrowDown class="size-4" />
            </button>
            <button class="nav-op danger" type="button" title="删除" @click="removeNavItem(i)">
              <Trash2 class="size-4" />
            </button>
          </div>
        </div>
      </div>
      <div class="mt-3 flex flex-wrap items-center gap-2">
        <button class="btn btn-sm" type="button" @click="addNavItem">
          <Plus class="size-4" />添加菜单项
        </button>
        <button v-if="navItems.length<30 && !navItems.some(item=>item.url==='/listen/' || item.url==='/listen')"
          type="button" class="btn btn-ghost btn-sm" @click="navItems.push({label:'听书',url:'/listen/',group:'main',newTab:false})">
          <Plus class="size-4" />添加听书
        </button>
        <button class="btn btn-sm btn-ghost" type="button" @click="resetNav">
          <RotateCcw class="size-4" />恢复默认
        </button>
      </div>
      <p class="mt-3 text-[12px] leading-relaxed text-faint">
        主菜单显示在导航栏，更多菜单收进「更多」下拉；最多 30 项。链接支持站内路径（如
        /about/）、完整 http(s) 地址以及 mailto/tel，勾选「新窗口」后外链在新标签页打开。调整后点击保存，前台导航立即更新。
        酒馆入口固定在顶部导航的 ✨ 图标，不在菜单中配置。
      </p>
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
.nav-editor {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.nav-row {
  display: grid;
  grid-template-columns: 124px 140px minmax(0, 1fr) auto auto;
  gap: 8px;
  align-items: center;
}
.nav-newtab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  color: var(--color-text-muted);
  white-space: nowrap;
}
.nav-ops {
  display: flex;
  align-items: center;
  gap: 4px;
}
.nav-op {
  display: inline-grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border: 1px solid var(--color-border);
  border-radius: var(--r-s);
  background: var(--color-surface);
  color: var(--color-text-muted);
  transition:
    background var(--dur-fast) var(--ease-out),
    border-color var(--dur-fast) var(--ease-out),
    color var(--dur-fast) var(--ease-out);
}
.nav-op:hover:not(:disabled) {
  border-color: var(--primary-line);
  background: var(--color-primary-soft);
  color: var(--color-primary);
}
.nav-op.danger:hover:not(:disabled) {
  border-color: color-mix(in oklch, var(--err) 35%, transparent);
  background: color-mix(in oklch, var(--err) 10%, transparent);
  color: var(--err);
}
.nav-op:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

@media (pointer: coarse), (max-width: 959px) {
  .nav-op { width: var(--touch-target); height: var(--touch-target) }
}
@container (max-width: 760px) {
  .nav-row {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    padding: 12px;
    border: 1px solid var(--color-border);
    border-radius: var(--r-s);
    background: var(--color-surface-muted);
  }
  .nav-url {
    grid-column: 1 / -1;
  }
  .nav-ops {
    grid-column: 2;
    justify-content: flex-end;
  }
}
@container (max-width: 396px) {
  .nav-ops { grid-column: 1 / -1 }
}
</style>
