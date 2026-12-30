<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { BACKUP_MODULES, type BackupModule } from '@shared/maintenance/backup'
import type { Manifest } from '@shared/maintenance/jobs'

const props = defineProps<{ manifest: Manifest; deleting: boolean; busy: boolean; error: string }>()
const emit = defineEmits<{ close: []; confirm: [modules: BackupModule[], password: string] }>()
const dialog = ref<HTMLDialogElement>()
const selected = ref<BackupModule[]>([])
const password = ref('')
const confirmed = ref(false)

function submit() {
  if (props.busy || !confirmed.value || !password.value || (!props.deleting && !selected.value.length)) return
  emit('confirm', [...selected.value], password.value)
  password.value = ''
  confirmed.value = false
}
onMounted(() => dialog.value?.showModal())
onBeforeUnmount(() => dialog.value?.close())
</script>

<template>
  <dialog ref="dialog" class="backup-dialog card p-5" aria-labelledby="backup-action-title"
    @cancel.prevent="!busy && emit('close')">
    <form class="space-y-4 text-sm" autocomplete="off" @submit.prevent="submit">
      <header>
        <h3 id="backup-action-title" class="h-sec">{{ deleting ? '删除备份' : '选择恢复内容' }}</h3>
        <p class="mt-1 text-dim">{{ new Date(manifest.at).toLocaleString('zh-CN') }} · {{ manifest.pages }} 个数据分块 · {{ manifest.imageCount }} 个图片文件</p>
      </header>
      <p v-if="deleting" class="text-err">此备份及其关联的备份文件将被永久删除。站点当前数据不受影响。</p>
      <template v-else>
        <p class="text-warn">恢复会覆盖所选模块的现有数据，包括备份中记录数为零的模块。系统会先暂停所选数据表的写入，创建安全还原点后再覆盖。请等任务完成后再编辑。</p>
        <fieldset :disabled="busy" class="space-y-3">
          <legend class="mb-2 font-bold">选择模块（至少一项）</legend>
          <label v-for="item in BACKUP_MODULES.filter(m => manifest.modules.includes(m.id))" :key="item.id"
            class="flex items-start gap-2">
            <input v-model="selected" type="checkbox" :value="item.id" class="mt-1" />
            <span>
              <strong>{{ item.label }} · {{ manifest.counts[item.id] ?? 0 }} 条</strong>
              <span class="block text-dim">{{ item.description }}</span>
            </span>
          </label>
        </fieldset>
        <p v-if="selected.includes('images')" class="text-dim">{{ manifest.images
          ? '图片文件只补回缺失项，现有对象不会被覆盖。'
          : '本备份不含图片文件，恢复索引后部分图片可能无法显示。' }}</p>
      </template>
      <label class="field">
        重新输入管理员密码
        <input v-model="password" class="inp" type="password" required autocomplete="off" :disabled="busy" />
      </label>
      <label class="flex items-start gap-2">
        <input v-model="confirmed" class="mt-1" type="checkbox" required :disabled="busy" />
        {{ deleting ? '我确认永久删除这份备份' : '我确认暂停写入并覆盖所选模块' }}
      </label>
      <p v-if="error" role="alert" class="text-err">{{ error }}</p>
      <div class="flex flex-wrap justify-end gap-2">
        <button type="button" class="btn btn-ghost btn-sm" :disabled="busy" @click="emit('close')">取消</button>
        <button class="btn btn-sm" style="background:var(--err);color:white"
          :disabled="busy || !confirmed || !password || (!deleting && !selected.length)">
          {{ busy ? '提交中…' : deleting ? '永久删除' : '确认恢复' }}
        </button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.backup-dialog {
  width: min(34rem, calc(100vw - 2rem));
  max-height: 90dvh;
  margin: auto;
  color: var(--text);
  background: var(--surface);
  overflow: auto;
}
.backup-dialog::backdrop { background: rgb(0 0 0 / 45%); }
</style>
