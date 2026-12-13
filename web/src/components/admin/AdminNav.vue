<script setup lang="ts">
import type { Component } from 'vue'
import { LogOut } from 'lucide-vue-next'

interface MenuItem {
  id: string
  label: string
  icon: Component
}
interface MenuGroup {
  group: string
  items: MenuItem[]
}

defineProps<{ menu: MenuGroup[]; tab: string; pending: number }>()
const emit = defineEmits<{ select: [id: string]; logout: [] }>()
</script>

<template>
  <nav class="adm-nav">
    <template v-for="g in menu" :key="g.group">
      <div class="adm-group">{{ g.group }}</div>
      <button
        v-for="m in g.items"
        :key="m.id"
        class="mitem"
        :class="{ on: tab === m.id }"
        @click="emit('select', m.id)"
      >
        <component :is="m.icon" class="size-4 shrink-0" />
        <span class="flex-1 text-left">{{ m.label }}</span>
        <span v-if="m.id === 'cmt' && pending" class="bdg">{{ pending }}</span>
      </button>
    </template>

    <div class="adm-sep">
      <button class="mitem text-faint" @click="emit('logout')">
        <LogOut class="size-4 shrink-0" />
        <span class="flex-1 text-left">退出登录</span>
      </button>
    </div>
  </nav>
</template>

<style scoped>
.adm-nav {
  padding: 10px;
}

.adm-group {
  padding: 12px 12px 6px;
  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: 0.04em;
  color: var(--color-text-subtle);
}
.adm-group:first-child {
  padding-top: 2px;
}

.adm-sep {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--color-border);
}

.mitem {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 10px;
  min-height: 40px;
  padding: 8px 12px;
  border-radius: var(--r-s);
  color: var(--dim);
  font-size: 14px;
  font-weight: 600;
  transition: background 0.18s ease, color 0.18s ease;
}
.mitem:hover {
  background: color-mix(in oklch, var(--primary) 10%, transparent);
  color: var(--text);
}
.mitem.on {
  background: var(--primary);
  color: var(--on-primary);
  box-shadow: var(--sh-1);
}

.bdg {
  display: grid;
  place-items: center;
  min-width: 20px;
  height: 20px;
  padding-inline: 6px;
  border-radius: 99px;
  background: var(--err);
  color: #fff;
  font-size: 11.5px;
  font-weight: 800;
}
</style>
