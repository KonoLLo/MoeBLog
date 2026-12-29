<script setup lang="ts">
import { Plus } from 'lucide-vue-next'
import type { Component } from 'vue'

interface MenuItem {
  id: string
  label: string
  icon: Component
}
interface MenuGroup {
  group: string
  items: MenuItem[]
}

/** collapsed 只给桌面端折叠用；窄屏走抽屉，不折叠 */
defineProps<{ menu: MenuGroup[]; tab: string; pending: number; collapsed?: boolean }>()
const emit = defineEmits<{ select: [id: string] }>()
</script>

<template>
  <nav v-oscroll class="adm-nav" :class="{ collapsed }" aria-label="后台导航">
    <button class="btn w-full" type="button" title="新建文章" aria-label="新建文章" @click="emit('select', 'write')">
      <Plus class="size-4 shrink-0" /><span v-if="!collapsed">新建文章</span>
    </button>
    <template v-for="g in menu" :key="g.group">
      <div v-if="!collapsed" class="adm-group">{{ g.group }}</div>
      <div v-else class="adm-group-line"></div>
      <button
        v-for="m in g.items"
        :key="m.id"
        class="mitem"
        :class="{ on: tab === m.id }"
        :aria-current="tab === m.id ? 'true' : undefined"
        :title="m.label"
        :aria-label="m.label"
        @click="emit('select', m.id)"
      >
        <component :is="m.icon" class="size-4 shrink-0" />
        <span v-if="!collapsed" class="flex-1 text-left">{{ m.label }}</span>
        <span v-if="m.id === 'cmt' && pending" class="bdg">{{ pending }}</span>
      </button>
    </template>
  </nav>
</template>

<style scoped>
.adm-nav {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 14px 12px 10px;
}
/* 折叠成图标栏时不留左右内边距，图标自己居中 */
.adm-nav.collapsed {
  padding: 14px 8px 10px;
}

.adm-group {
  padding: 14px 12px 5px;
  font-size: 12px;
  line-height: 17px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--color-text-subtle);
}
.adm-nav.collapsed .btn { padding-inline: 0; }
.adm-group-line {
  height: 1px;
  margin: 10px 8px;
  background: var(--color-border);
}

.mitem {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 12px;
  min-height: var(--touch-target);
  padding: 8px 12px;
  border-radius: var(--radius-control);
  color: var(--dim);
  font-size: var(--type-callout);
  font-weight: 500;
  transition:
    background 0.18s ease,
    color 0.18s ease;
}
.mitem:hover {
  background: color-mix(in oklch, var(--primary) 10%, transparent);
  color: var(--text);
}
.mitem.on {
  background: var(--primary-soft);
  color: var(--primary-deep);
  font-weight: 600;
}
.adm-nav.collapsed .mitem {
  justify-content: center;
  padding-inline: 0;
}

.bdg {
  display: grid;
  place-items: center;
  min-width: 20px;
  height: 20px;
  padding-inline: 6px;
  border-radius: 99px;
  background: var(--err);
  color: var(--on-status);
  font-size: 11.5px;
  font-weight: 800;
}
/* 折叠时角标贴到图标右上角，不然挤不出位置 */
.adm-nav.collapsed .mitem {
  position: relative;
}
.adm-nav.collapsed .bdg {
  position: absolute;
  top: 4px;
  right: 6px;
  min-width: 16px;
  height: 16px;
  padding-inline: 4px;
  font-size: 10.5px;
}
@media (min-width: 1024px) and (pointer: fine) {
  .mitem { min-height: clamp(40px, 4.4dvh, 46px); padding-block: 6px; }
}
@media (min-height: 1000px) {
  .adm-group { padding-block: 18px 7px; }
}
</style>
