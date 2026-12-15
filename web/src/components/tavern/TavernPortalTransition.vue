<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { clearTavernSource, rememberTavernSource, warmTavernOrigin } from '@/lib/tavern'

type Phase = 'enter' | 'leave'

const PORTAL_MS: Record<Phase, number> = { enter: 2800, leave: 2200 }
const COMPACT_PORTAL_MS: Record<Phase, number> = { enter: 1500, leave: 1100 }

const phase = ref<Phase>('enter')
const visible = ref(false)
const compact = ref(false)
const run = ref(0)
const route = useRoute()
const router = useRouter()
let timer: number | undefined

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
const isCompactViewport = () => window.matchMedia('(max-width: 760px), (pointer: coarse)').matches

function play(next: Phase) {
  if (reducedMotion()) return
  compact.value = isCompactViewport()
  phase.value = next
  run.value += 1
  visible.value = true
  clearTimeout(timer)
  timer = window.setTimeout(() => {
    visible.value = false
  }, (compact.value ? COMPACT_PORTAL_MS : PORTAL_MS)[next])
}

const stopGuard = router.beforeEach((to, from) => {
  if (to.name === 'tavern' && from.name !== 'tavern') {
    // 刷新 /tavern/ 时 from 是 START_LOCATION，保留上次进入前的页面
    if (from.name !== undefined) rememberTavernSource(from.fullPath)
    warmTavernOrigin()
    play('enter')
  } else if (from.name === 'tavern' && to.name !== 'tavern') {
    clearTavernSource()
    play('leave')
  }
})

onMounted(() => {
  // 直接打开 /tavern/ 时 App 的守卫可能还没来得及注册，这里补一次入场
  if (route.name === 'tavern') {
    warmTavernOrigin()
    if (!visible.value) play('enter')
  }
})

onBeforeUnmount(() => {
  stopGuard()
  clearTimeout(timer)
})
</script>

<template>
  <div v-if="visible" :key="run" class="tavern-portal" :class="[`is-${phase}`, { 'is-compact': compact }]" :data-phase="phase" data-testid="tavern-portal" aria-hidden="true">
    <div class="portal-sky"></div><div class="portal-nebula"></div><div class="portal-stars"></div>
    <div class="portal-circle portal-circle--outer"><span v-for="n in 24" :key="n" :style="{ '--n': n }"></span></div>
    <div class="portal-circle portal-circle--inner"></div>
    <div class="portal-gate"><div class="portal-gate__light"></div><div class="portal-guide"><i class="guide-halo"></i><i class="guide-head"></i><i class="guide-hair"></i><i class="guide-body"></i><i class="guide-cloak"></i></div></div>
    <div class="portal-moon">✦</div>
    <div class="portal-copy"><strong>{{ phase === 'enter' ? 'ASTRAL GATEWAY' : 'UNTIL WE MEET AGAIN' }}</strong><small>{{ phase === 'enter' ? '星月秘境 · 正在开启异世界之门' : '星门正在关闭 · 愿星光指引下一次相逢' }}</small></div>
    <div class="portal-flash"></div>
  </div>
</template>

<style scoped>
.tavern-portal{--gold:#f4d9a0;--violet:#bca0ff;--portal-enter:2.8s;--portal-leave:2.2s;position:fixed;z-index:140;inset:0;overflow:hidden;pointer-events:none;isolation:isolate;background:#090817;color:#f8edff}
.tavern-portal.is-compact{--portal-enter:1.4s;--portal-leave:1s}
.portal-sky,.portal-nebula,.portal-stars{position:absolute;inset:-12%;}
.portal-sky{background:radial-gradient(ellipse at 50% 48%,#35265e 0,#17132f 38%,#080816 78%);animation:sky-breathe 7s ease-in-out infinite alternate}
.portal-nebula{background:radial-gradient(ellipse at 20% 28%,#8b61c833,transparent 42%),radial-gradient(ellipse at 82% 70%,#536acb33,transparent 42%);filter:blur(24px)}
.portal-stars{opacity:.75;background-image:radial-gradient(1px 1px at 12% 20%,#fff,transparent),radial-gradient(2px 2px at 72% 14%,#f4d9a0,transparent),radial-gradient(1px 1px at 88% 66%,#fff,transparent),radial-gradient(1px 1px at 26% 78%,#d5c4ff,transparent),radial-gradient(2px 2px at 52% 32%,#fff,transparent);background-size:190px 170px;animation:star-drift 18s linear infinite}
.portal-circle{position:absolute;left:50%;top:47%;aspect-ratio:1;border-radius:50%;transform:translate(-50%,-50%);}
.portal-circle--outer{width:min(74vmin,620px);border:1px solid #f4d9a088;box-shadow:0 0 28px #b99bff44,inset 0 0 30px #b99bff22;animation:circle-turn 24s linear infinite}
.portal-circle--outer:before,.portal-circle--outer:after,.portal-circle--inner:before{content:'';position:absolute;inset:7%;border:1px dashed #f4d9a077;border-radius:50%}
.portal-circle--outer:after{inset:15%;border-style:solid;border-color:#c7b0ff66}
.portal-circle--outer span{position:absolute;left:50%;top:-5px;width:2px;height:13px;background:var(--gold);transform:rotate(calc(var(--n)*15deg));transform-origin:0 calc(min(37vmin,310px) + 5px);box-shadow:0 0 8px var(--gold)}
.portal-circle--inner{width:min(48vmin,390px);border:1px solid #cbb5ff99;box-shadow:0 0 45px #9d7cff55,inset 0 0 48px #9d7cff33;animation:circle-turn 16s linear infinite reverse}
.portal-circle--inner:before{inset:12%;border:1px dotted #f4d9a099}
.portal-gate{position:absolute;left:50%;top:47%;width:min(32vmin,270px);height:min(48vmin,400px);min-height:180px;transform:translate(-50%,-50%);border-radius:50%;background:radial-gradient(ellipse,#fff8 0,#c9adff55 30%,#7458bd22 58%,transparent 72%);filter:drop-shadow(0 0 32px #bba1ff88)}
.portal-gate__light{position:absolute;inset:10% 18%;border-radius:50%;border:2px solid #fff6;background:linear-gradient(180deg,#d7c5ff22,#fff8 50%,#a48aff33);box-shadow:0 0 35px #d9c5ff,inset 0 0 35px #fff8;animation:gate-pulse 2.8s ease-in-out infinite}
.portal-guide{position:absolute;left:50%;bottom:15%;width:42%;height:70%;transform:translateX(-50%);filter:drop-shadow(0 0 14px #fff9);opacity:.88}
.guide-halo{position:absolute;left:4%;top:0;width:92%;aspect-ratio:1;border:1px solid #fff9;border-radius:50%;box-shadow:0 0 22px #e9dfff}
.guide-head{position:absolute;z-index:2;left:35%;top:13%;width:30%;height:23%;border-radius:48% 48% 44% 44%;background:linear-gradient(90deg,#171326,#332746 50%,#100d20)}
.guide-hair{position:absolute;z-index:3;left:25%;top:9%;width:50%;height:43%;border-radius:55% 45% 35% 40%;background:#171326;clip-path:polygon(15% 0,85% 0,100% 75%,75% 60%,70% 100%,50% 65%,25% 100%,20% 58%,0 80%)}
.guide-body{position:absolute;left:22%;top:37%;width:56%;height:42%;background:linear-gradient(90deg,#100d20,#39304d 48%,#100d20);clip-path:polygon(32% 0,68% 0,100% 100%,0 100%)}
.guide-cloak{position:absolute;left:0;top:42%;width:100%;height:58%;background:linear-gradient(90deg,#100d20,#504365 50%,#100d20);clip-path:polygon(35% 0,65% 0,100% 100%,0 100%);opacity:.9}
.portal-moon{position:absolute;top:calc(47% - min(40vmin,330px));left:50%;color:#f7e5bd;font-size:clamp(22px,4vmin,42px);text-shadow:0 0 24px #f4d9a0;transform:translateX(-50%);animation:moon-glow 2.4s ease-in-out infinite}
.portal-copy{position:absolute;top:calc(47% + min(39vmin,320px));left:50%;width:min(90%,520px);text-align:center;transform:translate(-50%,-50%);text-shadow:0 2px 18px #080516}
.portal-copy strong{display:block;font:500 clamp(20px,3.2vmin,30px)/1.3 Georgia,serif;letter-spacing:.25em;color:#f5e5c5}
.portal-copy small{display:block;margin-top:10px;font-size:clamp(11px,1.5vmin,14px);letter-spacing:.16em;color:#d9c9f2}
.portal-flash{position:absolute;inset:0;background:radial-gradient(circle at 50% 47%,#fff 0,#e6d9ffbb 8%,#a98bff33 28%,transparent 58%);opacity:0}
.is-enter .portal-sky{animation:veil-in var(--portal-enter) ease both,sky-breathe 7s ease-in-out var(--portal-enter) infinite alternate}
.is-enter .portal-circle{animation:circle-arrive var(--portal-enter) cubic-bezier(.16,.8,.2,1) both,circle-turn 24s linear var(--portal-enter) infinite}
.is-enter .portal-gate{animation:gate-open var(--portal-enter) cubic-bezier(.16,.8,.2,1) both}
.is-enter .portal-guide{animation:guide-appear var(--portal-enter) ease both}
.is-enter .portal-flash{animation:flash-in var(--portal-enter) ease both}
.is-leave .portal-sky{animation:veil-out var(--portal-leave) ease both}
.is-leave .portal-circle{animation:circle-collapse var(--portal-leave) ease-in both}
.is-leave .portal-gate{animation:gate-close var(--portal-leave) ease-in both}
.is-leave .portal-guide{animation:guide-fade calc(var(--portal-leave) * .82) ease both}
.is-leave .portal-flash{animation:flash-out var(--portal-leave) ease both}
@keyframes circle-turn{to{rotate:360deg}}@keyframes sky-breathe{to{transform:scale(1.06);filter:hue-rotate(12deg)}}@keyframes star-drift{to{transform:translate3d(-30px,20px,0)}}@keyframes gate-pulse{50%{opacity:.65;transform:scale(.96)}}@keyframes moon-glow{50%{filter:brightness(1.6);transform:translateX(-50%) scale(1.12)}}
@keyframes veil-in{0%{opacity:0;transform:scale(1.15)}35%{opacity:1}100%{opacity:1;transform:scale(1)}}@keyframes circle-arrive{0%{opacity:0;scale:.25;filter:blur(12px)}45%{opacity:1;scale:1.08;filter:blur(0)}100%{opacity:1;scale:1}}@keyframes gate-open{0%{opacity:0;scale:.08 .2;filter:blur(20px)}45%{opacity:1;scale:.7 .8;filter:blur(3px)}100%{opacity:1;scale:1;filter:blur(0)}}@keyframes guide-appear{0%,35%{opacity:0;translate:0 24px}70%{opacity:1;translate:0 -4px}100%{opacity:.88;translate:0 0}}@keyframes flash-in{0%,58%{opacity:0}72%{opacity:.95}100%{opacity:0}}@keyframes veil-out{0%{opacity:1}100%{opacity:0;transform:scale(.92)}}@keyframes circle-collapse{0%{opacity:1;scale:1}75%{opacity:1;scale:.3}100%{opacity:0;scale:0}}@keyframes gate-close{0%{opacity:1;scale:1}70%{opacity:.8;scale:.08 .15}100%{opacity:0;scale:0}}@keyframes guide-fade{to{opacity:0;transform:translate(-50%,20px)}}@keyframes flash-out{0%,65%{opacity:0}78%{opacity:.9}100%{opacity:0}}
@media(max-width:760px){.portal-circle--outer{width:82vmin}.portal-circle--inner{width:56vmin}.portal-guide{opacity:.6}.portal-copy{top:calc(47% + 42vmin)}.portal-circle--outer span{display:none}}
@media(prefers-reduced-motion:reduce){.tavern-portal{display:none}}
</style>
