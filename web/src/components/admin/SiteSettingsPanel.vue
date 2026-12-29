<script setup lang="ts">
import { Loader2, Save } from 'lucide-vue-next'
import { TABS } from './settings/fields'
import BasicSettings from '@/components/admin/settings/BasicSettings.vue'
import ProfileSettings from '@/components/admin/settings/ProfileSettings.vue'
import NavigationSettings from '@/components/admin/settings/NavigationSettings.vue'
import HomeSettings from '@/components/admin/settings/HomeSettings.vue'
import AppearanceSettings from '@/components/admin/settings/AppearanceSettings.vue'
import SeoSettings from '@/components/admin/settings/SeoSettings.vue'
import ContentSettings from '@/components/admin/settings/ContentSettings.vue'
import CodeSettings from '@/components/admin/settings/CodeSettings.vue'
import IntegrationSettings from '@/components/admin/settings/IntegrationSettings.vue'
import MaintenanceSettings from '@/components/admin/settings/MaintenanceSettings.vue'
import { useSiteSettings } from './settings/useSiteSettings'

const emit = defineEmits<{ unauthorized: [] }>()
const settings = useSiteSettings(emit)
const {
  dirtyCount, saveHint, saving, save, loading, err, activeTab, selectTab, onTabKeydown,
  dirtyTabs, tabListEl,
} = settings
</script>

<template>
  <div class="site-settings">
    <div class="st-toolbar">
      <div class="adm-head">
        <div>
          <h2>站点设置</h2>
          <p>按分组管理站点信息、首页外观、内容评论、代码注入与外部集成</p>
        </div>
        <div class="adm-tools">
          <span class="st-status" :class="{ dirty: dirtyCount > 0 }" data-testid="settings-status">{{ saveHint }}</span>
          <button class="btn btn-sm" type="button" :disabled="loading || !!err || saving" data-testid="settings-save-top" @click="save">
            <Loader2 v-if="saving" class="size-4 animate-spin" />
            <Save v-else class="size-4" />
            保存
          </button>
        </div>
      </div>

      <div v-if="!loading && !err" class="st-tabs-wrap">
        <div ref="tabListEl" class="st-tabs" role="tablist" aria-label="站点设置分组">
          <button
            v-for="(tab, i) in TABS"
            :key="tab.id"
            :id="`st-tab-${tab.id}`"
            :data-tab="tab.id"
            class="st-tab"
            :class="{ 'is-active': activeTab === tab.id }"
            type="button"
            role="tab"
            :aria-selected="activeTab === tab.id"
            :aria-controls="`st-panel-${tab.id}`"
            :tabindex="activeTab === tab.id ? 0 : -1"
            @click="selectTab(tab.id)"
            @keydown="onTabKeydown($event, i)"
          >
            <span>{{ tab.label }}</span>
            <i v-if="dirtyTabs[tab.id]" class="st-tab-dot" aria-label="有未保存修改"></i>
          </button>
        </div>
      </div>
    </div>

    <div v-if="loading" class="card flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />加载中…
    </div>
    <div v-else-if="err" class="card empty">{{ err }}</div>

    <template v-else>
      <BasicSettings v-if="activeTab === 'basic'" :model="settings.basic" />
      <ProfileSettings v-if="activeTab === 'profile'" :model="settings.profile" />
      <NavigationSettings v-if="activeTab === 'nav'" :model="settings.nav" />
      <HomeSettings v-if="activeTab === 'home'" :model="settings.home" />
      <AppearanceSettings v-if="activeTab === 'appearance'" :model="settings.appearance" />
      <SeoSettings v-if="activeTab === 'seo'" :model="settings.seo" />
      <ContentSettings v-if="activeTab === 'content'" :model="settings.content" />
      <CodeSettings v-if="activeTab === 'code'" :model="settings.code" />
      <IntegrationSettings v-if="activeTab === 'integrations'" :model="settings.integrations" />
      <MaintenanceSettings v-if="activeTab === 'maintenance'" :model="settings.maintenance" />
    </template>
  </div>
</template>

<style scoped>
.st-toolbar {
  position: sticky;
  top: 56px;
  z-index: 5;
  display: flow-root;
  background: var(--color-page);
}
.st-tabs-wrap {
  margin: 0 -2px 16px;
  padding: 6px 2px;
  border-bottom: 1px solid var(--color-border);
}
.st-tabs {
  display: flex;
  align-items: center;
  gap: 6px;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
  -webkit-overflow-scrolling: touch;
  padding: 4px;
  scroll-padding-inline: 4px;
}
.st-tabs::-webkit-scrollbar {
  display: none;
}
.st-tab {
  position: relative;
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 6px;
  min-height: var(--touch-target);
  min-width: var(--touch-target);
  padding: 0 14px;
  border: 1px solid transparent;
  border-radius: var(--radius-control);
  color: var(--color-text-muted);
  background: transparent;
  font-size: 13.5px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background var(--dur-fast) var(--ease-out),
    border-color var(--dur-fast) var(--ease-out),
    color var(--dur-fast) var(--ease-out),
    box-shadow var(--dur-fast) var(--ease-out);
}
.st-tab:hover {
  color: var(--color-text);
  background: color-mix(in oklch, var(--color-surface) 70%, transparent);
}
.st-tab.is-active {
  border-color: var(--color-border);
  color: var(--color-text);
  background: var(--color-surface);
  box-shadow: var(--sh-1);
}
.st-tab:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}
.st-tab-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--color-primary);
  box-shadow: 0 0 0 2px color-mix(in oklch, var(--color-primary) 20%, transparent);
}
.st-panel {
  min-width: 0;
}
.st-panel:focus-visible {
  outline: none;
}
.st-status {
  font-size: 12.5px;
  color: var(--color-text-muted);
  white-space: nowrap;
}
.st-status.dirty {
  color: var(--color-primary);
  font-weight: 600;
}

@media (max-width: 760px) {
  .st-tabs-wrap {
    margin-inline: -6px;
    padding-inline: 6px;
  }
  .st-tab {
    padding: 0 12px;
    font-size: 13px;
  }
  .adm-tools .st-status {
    display: none;
  }
}
</style>
