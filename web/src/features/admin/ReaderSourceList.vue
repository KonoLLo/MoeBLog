<script setup lang="ts" generic="T extends {id:number; name:string; source_key:string; enabled:number}">
import { ChevronDown, ChevronUp, Loader2, Search, Trash2 } from 'lucide-vue-next'
import type { useSourceOrder } from './sourceOrder'

const props=defineProps<{
  kind:'comic'|'listen'; label:string; sources:T[]; loading:boolean; err:string
  order:ReturnType<typeof useSourceOrder<T>>
}>()
const emit=defineEmits<{diagnose:[rows:T[]]; toggle:[row:T]; remove:[id:number]}>()
const {
  filter, query, counts, filtered, selected, allVisibleSelected,
  toggleSel, toggleAllVisible, clearSel, move, batch,
}=props.order
</script>

<template>
    <div class="src-head">
      <div class="src-head-copy">
        <p class="src-lead"><slot name="lead" /></p>
        <div class="src-stats" :aria-label="label+'统计'">
          <span class="src-stat"><b>{{ counts.all }}</b> 个书源</span>
          <span class="src-stat"><i class="src-dot ok"></i><b>{{ counts.enabled }}</b> 个已启用</span>
          <span class="src-stat"><i class="src-dot muted"></i><b>{{ counts.disabled }}</b> 个已停用</span>
        </div>
      </div>
      <div class="src-head-actions">
        <slot name="actions" />
      </div>
    </div>

    <div v-if="loading" class="card flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />加载中…
    </div>
    <div v-else-if="err" class="card empty">{{ err }}</div>

    <template v-else>
      <section class="card src-card" :aria-labelledby="kind+'-list-title'">
        <div class="src-card-head">
          <div class="src-card-title">
            <h2 :id="kind+'-list-title'">书源列表</h2>
            <span class="src-card-meta">{{ sources.length }} 个书源</span>
          </div>
        </div>
        <div class="src-toolbar">
          <div class="src-toolbar-left">
            <div class="src-seg" role="group" aria-label="按启用状态筛选">
              <button type="button" :aria-pressed="filter === 'all'" @click="filter = 'all'">
                全部<span class="n">{{ counts.all }}</span>
              </button>
              <button type="button" :aria-pressed="filter === 'enabled'" @click="filter = 'enabled'">
                已启用<span class="n">{{ counts.enabled }}</span>
              </button>
              <button type="button" :aria-pressed="filter === 'disabled'" @click="filter = 'disabled'">
                已停用<span class="n">{{ counts.disabled }}</span>
              </button>
            </div>
            <label class="src-search">
              <Search aria-hidden="true" />
              <input
                v-model="query"
                class="inp"
                type="search"
                placeholder="搜索名称或标识"
                :aria-label="'搜索'+label"
                autocomplete="off"
                spellcheck="false"
              />
            </label>
          </div>
        </div>
        <div v-if="selected.size" class="src-bulk" aria-live="polite">
          <span>已选 <b>{{ selected.size }}</b> 个</span>
          <button type="button" class="src-btn" @click="batch('enable')">启用</button>
          <button type="button" class="src-btn" @click="batch('disable')">停用</button>
          <button type="button" class="src-btn" @click="emit('diagnose', sources.filter(s => selected.has(s.id)))">批量诊断</button>
          <button type="button" class="src-btn danger" @click="batch('delete')">删除</button>
          <span class="src-spacer"></span>
          <button type="button" class="src-btn" @click="clearSel">取消选择</button>
        </div>
        <div class="src-scroll" tabindex="0" role="region" :aria-label="label+'列表'">
          <table class="tbl src-tbl-comic">
            <thead>
              <tr>
                <th class="src-check-col">
                  <input
                    type="checkbox"
                    class="src-check"
                    :checked="allVisibleSelected"
                    :disabled="!filtered.length"
                    :aria-label="'全选当前'+label"
                    @change="toggleAllVisible"
                  />
                </th>
                <th>名称</th>
                <slot name="head" />
                <th>启用</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="s in filtered" :key="s.id">
                <td class="src-check-col">
                  <input
                    type="checkbox"
                    class="src-check"
                    :checked="selected.has(s.id)"
                    :aria-label="'选择 ' + s.name"
                    @change="toggleSel(s.id)"
                  />
                </td>
                <td>
                  <span class="src-name">
                    <strong :title="s.name + ' · ' + s.source_key">{{ s.name }}</strong> <slot name="level" :row="s" />
                  </span>
                </td>
                <slot name="info" :row="s" />
                <td>
                  <button
                    type="button"
                    class="sw"
                    :class="{ on: s.enabled }"
                    role="switch"
                    :aria-checked="!!s.enabled"
                    :aria-label="'启用 ' + s.name"
                    @click="emit('toggle',s)"
                  ><i></i></button>
                </td>
                <td>
                  <div class="src-row-actions">
                    <button
                      type="button"
                      class="src-btn icon-only"
                      :disabled="s === sources[0]"
                      title="上移"
                      :aria-label="'上移 ' + s.name"
                      @click="move(s, -1)"
                    >
                      <ChevronUp class="size-3.5" />
                    </button>
                    <button
                      type="button"
                      class="src-btn icon-only"
                      :disabled="s === sources[sources.length - 1]"
                      title="下移"
                      :aria-label="'下移 ' + s.name"
                      @click="move(s, 1)"
                    >
                      <ChevronDown class="size-3.5" />
                    </button>
                    <slot name="options" :row="s" />
                    <button type="button" class="src-btn" @click="emit('diagnose',[s])">诊断</button>
                    <slot name="config" :row="s" />
                    <button type="button" class="src-btn danger" title="删除" :aria-label="'删除 ' + s.name" @click="emit('remove',s.id)">
                      <Trash2 class="size-3.5" />删除
                    </button>
                  </div>
                </td>
              </tr>
              <tr v-if="!filtered.length">
                <td colspan="6" class="src-empty-cell">
                  <div class="src-empty">{{ sources.length ? '没有匹配的书源' : '还没有书源' }}</div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="src-note"><slot name="note" /></p>
      </section>
    </template>
</template>
