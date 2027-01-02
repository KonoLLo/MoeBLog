<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

const props = defineProps<{ name: string; ready: boolean }>()
const emit = defineEmits<{ input: [buttons: number[]] }>()
const pad = ref<HTMLElement>()
const held = ref<number[]>([])
const pointers = new Map<number, number[]>()
const system = computed(() => /\.(?:nes|gbc?)$/i.test(props.name) ? 'classic' : /\.(?:sfc|smc)$/i.test(props.name) ? 'snes' : 'gba')
// 编号沿用模拟器的手柄输入，100、108 是 B、A 连发。
const actions = computed(() => [
  ...(system.value === 'classic' ? [[100, 'B+'], [108, 'A+']] :
    system.value === 'snes' ? [[1, 'Y'], [9, 'X']] : [[10, 'L'], [11, 'R']]),
  [0, 'B'], [8, 'A'],
] as [number, string][])
const directions = ['上', '下', '左', '右']

function sync() {
  const next = [...new Set(Array.from(pointers.values()).flat())]
  if (next.length === held.value.length && next.every(id => held.value.includes(id))) return
  held.value = next
  emit('input', next)
}
function move(event: PointerEvent) {
  if (!pointers.has(event.pointerId)) return
  const target = document.elementFromPoint(event.clientX, event.clientY)
  const keys: number[] = []
  if (target && pad.value?.contains(target)) {
    const cross = target.closest('.cross')
    if (cross) {
      const rect = cross.getBoundingClientRect()
      const x = (event.clientX - rect.left) / rect.width - .5
      const y = (event.clientY - rect.top) / rect.height - .5
      if (Math.abs(x) > Math.max(.1, Math.abs(y) * .45)) keys.push(x < 0 ? 6 : 7)
      if (Math.abs(y) > Math.max(.1, Math.abs(x) * .45)) keys.push(y < 0 ? 4 : 5)
    } else {
      const button = target.closest<HTMLElement>('[data-key]')
      if (button) keys.push(Number(button.dataset.key))
    }
  }
  pointers.set(event.pointerId, keys)
  sync()
}
function down(event: PointerEvent) {
  if (!props.ready || event.button !== 0) return
  pad.value?.setPointerCapture(event.pointerId)
  pointers.set(event.pointerId, [])
  move(event)
}
function up(event: PointerEvent) {
  if (pointers.delete(event.pointerId)) sync()
}
function release() {
  pointers.clear()
  sync()
}
onMounted(() => {
  window.addEventListener('blur', release)
  window.addEventListener('resize', release)
  document.addEventListener('visibilitychange', release)
})
onBeforeUnmount(() => {
  window.removeEventListener('blur', release)
  window.removeEventListener('resize', release)
  document.removeEventListener('visibilitychange', release)
})
</script>

<template>
  <div ref="pad" class="pad" aria-label="虚拟手柄" :aria-disabled="!ready"
    @pointerdown.prevent="down" @pointermove="move" @pointerup="up" @pointercancel="up"
    @lostpointercapture="up" @contextmenu.prevent @selectstart.prevent @dragstart.prevent @dblclick.prevent>
    <div class="strip" aria-hidden="true">
      <span><i :class="{ lit: ready }"></i>POWER</span>
      <svg viewBox="0 0 84 32" fill="none" stroke="#263f46" stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round">
        <path fill="#fffaf0" d="M25 14 26 4Q26 1 29 3L36 8Q42 6 48 8L55 3Q58 1 58 5L59 14Q64 29 42 29Q20 29 25 14Z"/>
        <path stroke="#f7a790" stroke-width="2.5" d="m29 8 1 2m25-2-1 2"/>
        <path d="M34 16v2m16-2v2m-12 2q2 3 4 0 2 3 4 0M26 19l-5-1m5 4-4 1m36-4 5-1m-5 4 4 1"/>
        <path stroke="#f6a690" stroke-width="2.5" d="M30 20h2m20 0h2"/>
        <path fill="#ffda76" stroke-width="1.4" d="M11 6q1 6 6 7-5 1-6 7-1-6-6-7 5-1 6-7Zm62 7q1 5 5 6-4 1-5 6-1-5-5-6 4-1 5-6Z"/>
      </svg>
      <div class="speaker"><i v-for="n in 5" :key="n"></i></div>
    </div>
    <div class="controls">
      <div class="cross">
        <button v-for="(label, i) in directions" :key="label" :class="{ on: held.includes(i + 4) }"
          :aria-label="label" tabindex="-1">
          <svg width="18" height="12" viewBox="0 0 18 12" aria-hidden="true">
            <path d="m3 9 6-6 6 6" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="3.25" />
          </svg>
        </button>
        <svg class="rocker" viewBox="0 0 120 120" aria-hidden="true">
          <path d="M49 5H71Q78 5 78 12V36Q78 42 84 42H108Q115 42 115 49V71Q115 78 108 78H84Q78 78 78 84V108Q78 115 71 115H49Q42 115 42 108V84Q42 78 36 78H12Q5 78 5 71V49Q5 42 12 42H36Q42 42 42 36V12Q42 5 49 5Z" fill="#3c575e" stroke="#172d35" stroke-width="2.2"/>
          <path d="M46 15Q46 10 51 10H69M10 52Q10 47 15 47H35M84 47H105" fill="none" stroke="#779294" stroke-width="2.2" stroke-linecap="round"/>
          <circle cx="60" cy="61" r="11" fill="#60787c"/>
          <circle cx="60" cy="59.5" r="11" fill="#293f47"/>
        </svg>
      </div>
      <div class="actions">
        <button v-for="[id, label] in actions" :key="id" :data-key="id" :class="{ on: held.includes(id) }"
          :aria-label="label.replace('+', ' 连发')" tabindex="-1"><span>{{ label }}</span></button>
      </div>
    </div>
    <div class="system">
      <button v-if="system === 'snes'" data-key="10" :class="{ on: held.includes(10) }" tabindex="-1">L</button>
      <button data-key="2" aria-label="选择" :class="{ on: held.includes(2) }" tabindex="-1">SELECT</button>
      <button data-key="3" aria-label="开始" :class="{ on: held.includes(3) }" tabindex="-1">START</button>
      <button v-if="system === 'snes'" data-key="11" :class="{ on: held.includes(11) }" tabindex="-1">R</button>
    </div>
  </div>
</template>

<style scoped>
.pad { display:none; }
@media (pointer: coarse) {
  .pad {
    display:block; width:100%; max-width:540px; margin-inline:auto; flex:none; color:var(--print);
    font: 750 10px/1.2 system-ui,sans-serif; letter-spacing:1px;
    --unit:clamp(40px,12vw,50px); --cap:clamp(45px,13vw,60px);
  }
  .pad, .pad * { touch-action:none; -webkit-tap-highlight-color:transparent; user-select:none; -webkit-user-select:none; -webkit-touch-callout:none; }
  .strip, .strip span, .speaker, .controls, .system { display:flex; align-items:center; }
  .strip { margin:10px 7px 6px; justify-content:space-between; font-size:9px; }
  .strip svg { width:78px; }
  .strip span, .speaker { width:62px; gap:6px; }
  .strip span i { width:10px; height:10px; border:1.5px solid var(--ink); border-radius:50%; background:#8faaa8; }
  .strip span .lit { background:#74e8b3; box-shadow:inset 1px 1px 0 #fff9,0 0 5px #56dba8; }
  .speaker { justify-content:flex-end; transform:skew(-15deg); }
  .speaker i { width:4px; height:13px; border-radius:3px; background:var(--print); box-shadow:0 1px 0 var(--glint); }
  .speaker i:nth-child(odd) { height:9px; }
  .speaker i:nth-child(3) { height:17px; }
  .controls { justify-content:space-between; padding:6px 4%; }
  .cross {
    position:relative; display:grid; grid-template:repeat(3,var(--unit))/repeat(3,var(--unit));
    border-radius:50%; background:var(--recess);
    box-shadow:inset 0 2px 3px #2447412e,0 2px 0 var(--glint);
  }
  .rocker {
    position:absolute; inset:0; width:100%; height:100%; pointer-events:none;
    filter:drop-shadow(0 3px 0 #172d35) drop-shadow(0 3px 2px #132a2e33);
  }
  .cross button { z-index:1; display:grid; place-items:center; color:#e3f2ea; border-radius:10px; }
  .cross button:nth-child(1) { grid-area:1/2; }
  .cross button:nth-child(2) { grid-area:3/2; transform:rotate(180deg); }
  .cross button:nth-child(3) { grid-area:2/1; transform:rotate(-90deg); }
  .cross button:nth-child(4) { grid-area:2/3; transform:rotate(90deg); }
  .cross button.on svg { color:#ffdc79; transform:translateY(2px); }
  .cross:has(.on) .rocker { transform:translateY(2px); filter:drop-shadow(0 1px 0 #172d35); }
  .actions { display:grid; grid-template-columns:repeat(2,var(--cap)); gap:9px 12px; transform:rotate(-14deg); }
  .actions button { height:var(--cap); transform:rotate(14deg); display:grid; place-items:center; }
  .actions span {
    display:grid; place-items:center; width:100%; aspect-ratio:1; border-radius:50%;
    border:2px solid var(--ink); color:var(--ink); font:850 22px/1 system-ui,sans-serif;
    background:#ff9986; --edge:#d97064;
    box-shadow:inset 0 3px 0 #fffc, 0 3px 0 -1px var(--edge), 0 5px 0 var(--ink), 0 7px 3px #132a2e26;
  }
  .actions button[data-key="0"] span { background:#ffda80; --edge:#d8a24b; }
  .actions button:nth-child(-n+2) span {
    width:84%; aspect-ratio:1.25; border-radius:40px; font-size:15px;
    background:#fffaf0; --edge:#cfc5ab;
  }
  .actions button.on span, .system button.on::before {
    transform:translateY(4px); box-shadow:inset 0 2px 4px #172d3538,0 1px 0 var(--ink);
  }
  .system { justify-content:center; gap:14px; margin-top:7px; }
  .system button { min-width:53px; min-height:46px; font:inherit; letter-spacing:inherit; }
  .system button::before {
    content:""; display:block; width:44px; height:15px; margin:0 auto 9px; background:#617e81; border-radius:12px;
    border:2px solid #1b353b; box-shadow:inset 0 2px 0 #90aeac,0 2px 0 #1b353b;
  }
}
@media (pointer: coarse) and (orientation: landscape) {
  .machine:is(:fullscreen,.expanded) .pad {
    position:absolute; inset:0 max(10px,env(safe-area-inset-right)) 0 max(10px,env(safe-area-inset-left));
    max-width:none; width:auto; display:flex; flex-direction:column; justify-content:center; pointer-events:none;
    --unit:calc((var(--wing) - 10px) / 3); --cap:calc((var(--wing) - 30px) / 2);
  }
  .machine:is(:fullscreen,.expanded) .strip { display:none; }
  .machine:is(:fullscreen,.expanded) .controls { padding:0 7px 0 0; }
  .machine:is(:fullscreen,.expanded) .system { justify-content:space-between; padding:0 5px; gap:4px; margin-top:14px; }
  .machine:is(:fullscreen,.expanded) .system button:nth-child(2):not(:last-child) { margin-right:auto; }
  .cross, .actions, .system button { pointer-events:auto; }
}
</style>
