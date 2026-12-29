<script setup lang="ts">
import { ref } from 'vue'
import { usePanelFocus } from '@/composables/usePanelFocus'

const visible = defineModel<boolean>({ required: true })
const panel = ref<HTMLElement | null>(null)
usePanelFocus(panel)
</script>

<template>
  <Transition name="rd-drawer">
    <div v-if="visible" class="rd-mask" @click.self="visible = false">
      <aside ref="panel" class="rd-drawer right rd-settings" role="dialog" aria-modal="true" aria-label="阅读设置">
        <header class="rd-drawer-head">
          <h3>阅读设置</h3>
          <button type="button" aria-label="关闭设置" @click="visible = false">完成</button>
        </header>
        <div class="rd-drawer-body"><slot /></div>
      </aside>
    </div>
  </Transition>
</template>

<style>
.rd-drawer.rd-settings {
  --rs-fill: color-mix(in srgb, var(--rd-text) 7%, var(--rd-panel));
  --rs-subtle: color-mix(in srgb, var(--rd-text) 75%, var(--rd-panel));
  --rs-accent: var(--rd-active-text);
  width: min(418px, 100vw);
  font: 15px/1.45 var(--font-ui);
  letter-spacing: normal;
  color-scheme: light;
  touch-action: auto;
}
.c-reader .rd-settings, .b-reader[data-bg="night"] .rd-settings {
  --rs-accent: #96c6ff;
  color-scheme: dark;
}
.b-reader[data-bg="night"] .rd-settings { --rs-accent: var(--rd-active-text) }
.rd-settings .rd-drawer-head { padding: 7px 18px 7px 20px }
.rd-settings h3 { font-size: 18px; font-weight: 680 }
.rd-settings .rd-drawer-head button {
  min-width: 44px; min-height: 44px; font-size: 15px; color: var(--rs-accent); font-weight: 650;
}
.rd-settings .rd-drawer-body { padding: 0 20px 16px; touch-action: pan-y }
.rd-settings section { padding: 12px 0; display: grid; gap: 6px; grid-template-columns: minmax(0, 1fr) }
.rd-settings section + section { border-top: 1px solid var(--rd-line) }
.rd-settings h4 { color: var(--rs-subtle); font-size: 13px; font-weight: 600; margin: 2px 0 3px }
.rd-settings .rs-row, .rd-settings .rs-switch {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  min-height: 44px; font-weight: 500; text-align: start;
}
.rd-settings button { cursor: pointer; touch-action: manipulation }
.rd-settings button:disabled { opacity: .42; cursor: default }
.rd-settings button:focus-visible, .rd-settings input:focus-visible, .rd-settings select:focus-visible {
  outline: 2px solid var(--rs-accent); outline-offset: 1px;
}
.rd-settings button:enabled:active { opacity: .68 }
.rd-settings .rs-segment {
  display: flex; padding: 3px; gap: 2px; border-radius: 13px; background: var(--rs-fill);
  max-width: 100%; align-items: center; font-size: 14px; font-weight: 550;
}
.rs-segment button, .rs-segment output {
  flex: 1 1 0; min-width: 44px; min-height: 44px; display: grid; place-items: center;
  padding-inline: 10px; white-space: nowrap; border-radius: var(--radius-control); color: var(--rs-subtle);
}
.rs-segment button[aria-pressed="true"] {
  background: var(--rd-panel); color: var(--rs-accent); font-weight: 700;
  box-shadow: 0 1px 4px #0002, 0 0 0 1px var(--rd-line);
}
.rs-segment output { color: var(--rd-text); font-size: 16px; font-variant-numeric: tabular-nums }
.rs-row .rs-segment button { flex-basis: auto; padding-inline: 14px }
.c-reader .rs-row .rs-segment { width: min(72%, 230px) }
.c-reader .rs-row .rs-segment button { flex-basis: 0; padding-inline: 3px }
.rs-row .rs-numbers button { padding: 0 }
.rd-settings .rs-switch { width: 100%; position: relative }
.rs-switch::after {
  content: ''; width: 44px; height: 26px; flex: none; border-radius: 18px;
  background: color-mix(in srgb, var(--rd-text) 21%, var(--rd-panel));
}
.rs-switch::before {
  content: ''; position: absolute; inset-inline-end: 21px; top: calc(50% - 10px);
  border-radius: 50%; background: white; box-shadow: 0 1px 4px #0003;
  width: 20px; height: 20px;
}
.rs-switch[aria-checked="true"]::after { background: var(--switch-on) }
.rs-switch[aria-checked="true"]::before { transform: translateX(18px) }
.rd-settings .rs-tools .rs-icon { flex: 0 0 44px }
.rd-settings .rs-row small { font-size: 13px; color: var(--rs-subtle); margin-inline-start: 5px; font-variant-numeric: tabular-nums }
.rd-settings select, .rd-settings .rs-action {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  border: none; border-radius: var(--radius-control); min-height: 44px; padding: 0 12px;
  background: var(--rs-fill); color: var(--rs-accent); font-weight: 600; font-size: 14px;
}
.rd-settings select { max-width: 65%; color: var(--rd-text); cursor: pointer }
.rd-settings .rs-action[aria-pressed="true"] { background: var(--rd-active-bg); box-shadow: inset 0 0 0 1px var(--rd-active-border) }
.rd-settings .rs-note { color: var(--rs-subtle); font-size: 13px; line-height: 1.55; margin-bottom: 2px }
.rd-settings .rs-tools { display: flex; gap: 6px; flex-wrap: wrap }
.rd-settings .rs-tools button { flex: 1 0 auto; padding: 0 9px }
@media (hover: hover) {
  .rd-settings button:enabled:hover { color: var(--rs-accent); filter: brightness(.94) }
  .rd-settings .rs-segment button:enabled:not([aria-pressed="true"]):hover { background: var(--rd-btn-bg-hover) }
}
@media (prefers-reduced-motion: no-preference) {
  .rs-switch::before { transition: transform .16s ease }
  .rs-switch::after { transition: background .16s ease }
}
@media (max-width: 680px) {
  .rd-drawer.right.rd-settings {
    width: 100%; top: auto; max-height: min(84dvh, 780px);
    padding-top: 0; border: 0; border-radius: 24px 24px 0 0;
    padding-left: var(--rd-safe-left); overflow: hidden;
  }
  .rd-settings .rd-drawer-head { padding-block: 6px }
  .rd-settings .rd-drawer-body { padding-inline: 16px }
  .rd-drawer-enter-from .rd-drawer.right.rd-settings,
  .rd-drawer-leave-to .rd-drawer.right.rd-settings { transform: translateY(100%) }
}
@media (max-width: 360px) {
  .rd-settings .rd-drawer-body { padding-inline: 12px }
  .rd-settings .rs-row, .rd-settings .rs-switch { font-size: 14px; gap: 4px }
  .rs-row .rs-segment button { padding-inline: 9px }
  .rs-row .rs-numbers button { padding-inline: 0 }
}
@media (prefers-reduced-motion: reduce) {
  .rd-drawer-enter-active:has(.rd-settings), .rd-drawer-leave-active:has(.rd-settings),
  .rd-drawer-enter-active .rd-settings, .rd-drawer-leave-active .rd-settings { transition: none }
}
</style>
