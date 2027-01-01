<script setup lang="ts">
import { defineAsyncComponent } from 'vue'
import { Check, Loader2, Save } from 'lucide-vue-next'
import { trackDraft } from './draft'
import type { SettingsScope } from './settings/fields'
import BasicSettings from './settings/BasicSettings.vue'
import ProfileSettings from './settings/ProfileSettings.vue'
import NavigationSettings from './settings/NavigationSettings.vue'
import HomeSettings from './settings/HomeSettings.vue'
import AppearanceSettings from './settings/AppearanceSettings.vue'
import SeoSettings from './settings/SeoSettings.vue'
import ContentSettings from './settings/ContentSettings.vue'
import CodeSettings from './settings/CodeSettings.vue'
import IntegrationSettings from './settings/IntegrationSettings.vue'
import { useSiteSettings } from './settings/useSiteSettings'

const MaintenancePanel = defineAsyncComponent(() => import('./maintenance/MaintenancePanel.vue'))

const emit = defineEmits<{ unauthorized: [] }>()
const props = withDefaults(defineProps<{ scope?: SettingsScope }>(), { scope: 'site' })
// Embedded forms stay with their own controls when the parent collapses.
const pageActions = ['site', 'extensions', 'maintenance'].includes(props.scope)
const settings = useSiteSettings(emit, props.scope)
trackDraft(() => settings.dirtyCount.value > 0)
const {
  dirtyCount, saveHint, saving, save, loading, err, activeTab, selectTab, onTabKeydown,
  tabs, dirtyTabs,
} = settings
</script>

<template>
  <div class="site-settings">
    <Teleport to="#admin-page-actions" :disabled="!pageActions">
      <div v-if="!loading && !err && (scope !== 'maintenance' || activeTab === 'maintenance')" class="st-actions" :class="{ embedded: !pageActions }">
        <span class="sr-only" role="status" data-testid="settings-status">{{ saveHint }}</span>
        <button class="btn st-save" type="button" :disabled="saving || !dirtyCount"
          :title="saveHint" data-testid="settings-save-top" @click="save">
          <Loader2 v-if="saving" class="size-4 animate-spin" />
          <Save v-else-if="dirtyCount" class="size-4" />
          <Check v-else class="size-4" />
          {{ saving ? '保存中' : dirtyCount ? '保存更改' : '已保存' }}
        </button>
      </div>
    </Teleport>

    <div v-if="tabs.length > 1 && !loading && !err" class="st-toolbar" :class="{ 'maintenance-tabs': scope === 'maintenance' }">
      <div :ref="settings.tabListEl" class="st-tabs" role="tablist" :aria-label="scope === 'site' ? '站点设置分组' : scope === 'maintenance' ? '系统维护分组' : '扩展服务分组'">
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

    <div v-if="loading" class="card flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />加载中…
    </div>
    <div v-else-if="err" class="card empty">{{ err }}</div>

    <div v-else class="st-panel" :class="{ 'maint': scope === 'maintenance' }" :id="`st-panel-${activeTab}`"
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
      <MaintenancePanel v-if="scope === 'maintenance'" :model="settings.maintenance" :tab="activeTab"
        @select="selectTab" @unauthorized="emit('unauthorized')" />
    </div>
  </div>
</template>

<style scoped>
.site-settings { container-type: inline-size; margin-bottom: 16px; }
.st-toolbar {
  position: sticky;
  top: var(--adm-bar-height);
  z-index: 5;
  padding-block: 8px;
  margin: -8px 0 12px;
  background: var(--color-page);
}
.st-actions { display: flex; justify-content: flex-end; }
.st-actions.embedded { margin-bottom: 12px; }
.st-save {
  min-width: 104px;
  padding-inline: 14px;
  font-size: 14px;
}
.st-save:disabled {
  opacity: 1;
  background: transparent;
  color: var(--color-text-muted);
  cursor: default;
}
@media (pointer: fine) and (min-width: 1024px) {
  .st-save { min-height: 38px; padding-block: 6px; }
}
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
  display: grid; gap: 20px; grid-template-columns: minmax(0,1fr);
  min-width: 0;
}
.st-panel:focus-visible {
  outline: none;
}
@container (max-width: 740px) {
  .st-toolbar { position: static; }
  .st-tabs {
    flex-wrap: nowrap;
    overflow-x: auto;
    overscroll-behavior-x: contain;
  }
  .st-tab { flex: 1 0 auto; padding-inline: 12px; font-size: 13px; min-height: 44px; }
}
.maintenance-tabs .st-tabs {
  gap: 16px; padding: 0; border: 0; border-bottom: 1px solid var(--line);
  border-radius: 0; background: none;
}
.maintenance-tabs .st-tab { flex: none; padding-inline: 4px; min-height: 44px; background: transparent; box-shadow: none }
.maintenance-tabs .st-tab:is(:hover,.is-active) { color: var(--primary-deep) }
.maintenance-tabs .is-active::after {
  content: ''; position: absolute; inset: auto 3px 0; height: 3px; background: var(--primary); border-radius: 3px;
}
@container (max-width: 500px) {
  .maintenance-tabs .st-tabs { gap: 8px; justify-content: space-between }
  .maintenance-tabs .st-tab { padding-inline: 2px }
}
</style>
