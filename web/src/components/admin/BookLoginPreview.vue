<script setup lang="ts">
import type { LoginPreview } from '../../../../src/lib/readerLoginPreview'
defineProps<{preview:LoginPreview}>()
</script>

<template>
  <section v-if="preview.kind !== 'none'" class="src-cfg-panel book-login-preview" aria-label="书源登录表单结构预览">
    <div class="src-cfg-panel-head"><b>登录表单结构预览</b><span class="src-pill">仅预览</span></div>
    <p class="src-hint">控件不可操作，不会发送数据或连接源站；预览不代表本站已登录。未知名称和选项仅以序号显示。</p>
    <p v-if="preview.kind === 'unavailable'" class="src-cfg-warn" role="status">此规则不是受支持的静态登录表单，无法预览；不会执行任何源脚本。</p>
    <fieldset v-else-if="preview.kind === 'static'" disabled class="login-preview-fields">
      <legend class="sr-only">只读模拟表单</legend>
      <template v-for="(row,index) in preview.rows" :key="index">
        <p v-if="row.type === 'label'" class="src-hint">{{ row.label }}</p>
        <button v-else-if="row.type === 'button'" class="btn btn-soft" type="button" disabled>{{ row.label }}</button>
        <label v-else class="field">
          <span>{{ row.label }}</span>
          <select v-if="row.type === 'select'" class="inp" disabled>
            <option selected disabled>未选择（预览）</option>
            <option v-for="(option,i) in row.options" :key="i">{{ option }}</option>
          </select>
          <input v-else-if="row.type === 'toggle'" type="checkbox" disabled />
          <input v-else :type="row.type" class="inp" disabled autocomplete="off" />
        </label>
      </template>
    </fieldset>
  </section>
</template>

<style scoped>
.login-preview-fields { display: grid; gap: .75rem; border: 0; min-inline-size: 0; padding: 0; margin: 0; }
.login-preview-fields .inp { inline-size: 100%; min-inline-size: 0; }
.login-preview-fields :is(input,select,button):disabled { cursor:not-allowed; }
</style>
