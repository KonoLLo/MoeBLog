<script setup lang="ts">
import { Loader2, Save } from 'lucide-vue-next'
import { trackDraft } from './draft'
import type { SettingsScope } from './settings/fields'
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
const props = withDefaults(defineProps<{ scope?: SettingsScope }>(), { scope: 'site' })
const settings = useSiteSettings(emit, props.scope)
trackDraft(() => settings.dirtyCount.value > 0)
const {
  dirtyCount, saveHint, saving, save, loading, err, activeTab, selectTab, onTabKeydown,
  tabs, dirtyTabs, tabListEl,
} = settings
</script>

<template>
  <div class="site-settings" :class="{ standalone: tabs.length > 1 }">
    <div class="st-toolbar">
      <div class="st-actions">
        <span v-show="!loading && !err" class="st-status" :class="{ dirty: dirtyCount > 0 }" data-testid="settings-status">{{ saveHint }}</span>
        <button class="btn btn-sm" type="button" :disabled="loading || !!err || saving || !dirtyCount" data-testid="settings-save-top" @click="save">
          <Loader2 v-if="saving" class="size-4 animate-spin" />
          <Save v-else class="size-4" />
          保存
        </button>
      </div>

      <div v-if="tabs.length > 1 && !loading && !err" class="st-tabs-wrap">
        <div ref="tabListEl" class="st-tabs" role="tablist" :aria-label="scope === 'site' ? '站点设置分组' : '扩展服务分组'">
          <button
            v-for="(tab, i) in tabs"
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

    <div v-else class="st-panel" :id="`st-panel-${activeTab}`"
      :role="tabs.length > 1 ? 'tabpanel' : undefined"
      :aria-labelledby="tabs.length > 1 ? `st-tab-${activeTab}` : undefined">
      <BasicSettings v-if="activeTab === 'basic'" :model="settings.basic" />
      <NavigationSettings v-if="activeTab === 'layout'" part="nav" :model="settings.nav" />
      <HomeSettings v-if="activeTab === 'layout' || activeTab === 'music'" :part="activeTab" :model="settings.home" />
      <ProfileSettings v-if="activeTab === 'basic' || activeTab === 'layout' || activeTab === 'quote'" :part="activeTab" :model="settings.profile" />
      <NavigationSettings v-if="activeTab === 'layout'" part="footer" :model="settings.nav" />
      <AppearanceSettings v-if="activeTab === 'appearance' || activeTab === 'live2d'" :part="activeTab" :model="settings.appearance" />
      <SeoSettings v-if="activeTab === 'seo'" :model="settings.seo" />
      <ContentSettings v-if="activeTab === 'posts' || activeTab === 'comments'" :part="activeTab" :model="settings.content" />
      <CodeSettings v-if="activeTab === 'seo' || activeTab === 'code' || activeTab === 'video'" :part="activeTab" :model="settings.code" />
      <IntegrationSettings v-if="activeTab === 'tavern' || activeTab === 'cdn' || activeTab === 'bangumi'" :part="activeTab" :model="settings.integrations" />
      <MaintenanceSettings v-if="activeTab === 'maintenance'" :model="settings.maintenance" />
    </div>
  </div>
</template>

<style scoped>
.site-settings { container-type: inline-size; margin-bottom: 16px; }
.standalone { display: flex; flex-direction: column; }
.standalone .st-toolbar {
  position: sticky;
  top: calc(60px + env(safe-area-inset-top, 0px));
  z-index: 5;
  padding-block: 6px;
  background: var(--color-page);
}
.st-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 16px;
}
.st-actions {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-left: auto;
  order: 1;
}
.st-tabs-wrap { flex: 1 1 auto; }
.st-tabs {
  display: flex;
  gap: 4px;
  background: var(--color-surface);
  padding: 4px;
  border: 1px solid var(--color-border);
  border-radius: var(--r-s);
}
.st-tab {
  position: relative;
  display: inline-flex;
  flex: 1;
  justify-content: center;
  align-items: center;
  gap: 6px;
  min-height: var(--touch-target);
  min-width: var(--touch-target);
  padding: 0 8px;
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
  background: var(--primary-soft);
  color: var(--primary-deep);
}
.st-tab:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}
.st-tab-dot {
  position: absolute; top: 4px; right: 4px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--color-primary);
  box-shadow: 0 0 0 2px color-mix(in oklch, var(--color-primary) 20%, transparent);
}
.st-panel {
  display: grid; gap: 16px; grid-template-columns: minmax(0,1fr);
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

@container (max-width: 740px) {
  .standalone .st-toolbar { display: contents; }
  .standalone .st-actions {
    position: sticky;
    top: calc(60px + env(safe-area-inset-top, 0px));
    z-index: 5;
    margin-bottom: 12px;
    padding-block: 8px;
    background: var(--color-page);
  }
  .standalone .st-panel, .standalone .empty { order: 2; }
  .st-tabs-wrap { flex: none; }
  .st-tabs { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .st-tab { padding: 0 2px; font-size: 13px; min-height: 44px; }
  .st-actions { width: 100%; justify-content: space-between; }
}
</style>
