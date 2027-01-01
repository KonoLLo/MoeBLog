<script setup lang="ts">
defineProps<{ decor: boolean }>()
</script>

<template>
  <svg class="landscape" viewBox="0 0 1040 270" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id="meadow-sky" x1="0" x2="0" y1="0" y2="1"><stop stop-color="var(--sky)"/><stop offset=".78" stop-color="var(--mist)"/></linearGradient>
      <pattern id="meadow-dots" width="8" height="8" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".7" fill="var(--pen)" opacity=".19"/></pattern>
      <g id="meadow-tree" stroke="var(--pen)" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5">
       <path d="M-6 -14C-21 -12 -24 -24 -18 -34C-23 -43 -16 -51 -13 -52C-12 -66 -4 -73 3 -70Q16 -68 15 -49C22 -43 21 -33 17 -29Q23 -9 -6 -14Z" fill="currentColor"/>
       <path d="M0 0Q3 -32 0 -53M1 -30L-9 -40M2 -38L10 -47M-13 -28l2 3M5 -58l2 4" fill="none"/>
      </g>
      <g id="meadow-fir" stroke="var(--pen)" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">
       <path fill="currentColor" d="M-1 -66L-14 -39L-7 -40L-20 -19L-12 -20L-25 -4Q-5 -1 23 -6L13 -22L20 -21L8 -41L12 -41Z"/><path d="M0 -37L0 4M1 -23L-7 -30M0 -14L9 -20" fill="none"/>
      </g>
      <g id="meadow-cloud" fill="var(--cloud)" stroke="var(--pen)" stroke-width="1.2" stroke-linecap="round">
       <path d="M1 33Q1 26 17 25C13 11 27 5 39 10C47 -7 78 -2 79 18Q95 13 100 26Q117 25 119 33Q54 36 1 33Z"/><path d="M10 39h30m9 0h9M48 11q6 -7 15 -5" fill="none"/>
      </g>
      <g id="meadow-sprout" stroke="var(--pen)" stroke-width="1.4" stroke-linecap="round">
       <path d="M0 2Q1 -5 -4 -11M3 -1l4 -6" fill="none"/>
      </g>
      <g id="meadow-bloom" stroke="var(--pen)" stroke-width="1.25" stroke-linejoin="round">
       <path d="M0 3Q4 13 1 22M1 17Q-8 16 -8 10Q-3 9 1 17M2 12Q6 4 11 7Q9 13 2 12" fill="var(--leaf)"/>
       <path d="M-3 -3C-4 -10 5 -10 4 -3C12 -4 10 5 4 3C5 11 -3 9 -3 4C-11 7 -12 -5 -3 -3Z" fill="currentColor"/><circle r="2.8" fill="#ffc852"/>
      </g>
      <g id="meadow-house" stroke="var(--pen)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
       <path d="M5 1L6 -31L34 -58L95 -27L94 2Z" fill="var(--cream)"/><path d="M57 1L57 -32H95V2Z" fill="var(--wheat)"/>
       <path d="M68 -48V-67H78L79 -38" fill="var(--cream)"/>
       <path d="M-3 -28L30 -61L75 -58L102 -30L54 -29L30 -53L3 -25Z" fill="var(--coral)"/><path d="M42 -56l19 21m-10 -21l18 20m-7 -18l17 18m-7 -16l13 14" fill="none"/>
       <path d="M26 1L25 -19H38V1M68 -19H84V-7H68ZM12 -18H19V-8H12Z" fill="var(--surf)"/><path d="M76 -19V-7M69 -13H83M28 -9h2"/><circle cx="31" cy="-35" r="5" fill="var(--surf)"/><path d="M30 -39v8m-4 -4h9"/>
      </g>
      <g id="meadow-plane" fill="none" stroke="var(--pen)" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><path d="M0 12L52 0L31 33L20 23L12 29L13 19Z" fill="var(--cloud)"/><path d="M13 19L52 0L17 21L12 29ZM20 23L17 21" fill="var(--surf)"/></g>
      <g id="meadow-gulls" fill="none" stroke="var(--pen)" stroke-width="1.7" stroke-linecap="round"><path d="M0 5Q7 3 11 10Q13 5 20 4M30 -3Q36 -5 38 1Q41 -5 47 -5M30 19Q34 17 37 22Q39 17 45 18"/></g>
    </defs>
    <rect width="1040" height="270" fill="url(#meadow-sky)"/>
    <circle cx="755" cy="128" r="41" fill="var(--sun)"/>
    <path d="M685 123l-13 -1m30 -35l-11 -8m121 28l14 -6m-17 41l14 4" stroke="var(--sun)" stroke-width="3.2" stroke-linecap="round"/>
    <g v-if="decor" opacity=".9"><use href="#meadow-cloud" transform="translate(31 78) scale(1.15)"/><use href="#meadow-cloud" transform="translate(765 110) scale(.83)"/><use href="#meadow-cloud" transform="translate(940 55) scale(1.3)"/><use href="#meadow-cloud" transform="translate(317 82) scale(.54)"/></g>
    <g fill="none" stroke="var(--pen)" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.35">
     <path d="M-8 184Q43 113 105 143Q122 148 137 157Q196 103 280 171Q327 147 395 191Q465 217 541 203Q621 199 694 170Q760 141 812 159Q868 128 904 133Q971 82 1045 131V272H-8Z" fill="var(--ridge)" stroke="var(--far)"/>
     <path d="M-5 191Q59 145 120 166T220 188Q248 163 288 170T399 204L542 219Q635 208 711 167Q747 150 798 172Q852 194 890 166Q955 122 1043 151L1046 270H-5Z" fill="var(--hill)" stroke="var(--far)"/>
     <path d="M-7 214Q168 144 343 207Q522 261 706 194Q803 165 914 193Q1000 178 1050 170V280H-7Z" fill="var(--grass)"/>
     <path d="M290 203Q372 212 409 222Q441 233 424 243Q393 254 378 271H478Q498 236 461 230Q405 214 290 203" fill="var(--cream)" stroke="none"/>
     <path v-if="decor" class="flight" d="M188 132C217 112 240 150 214 152C189 152 221 109 276 107" stroke-dasharray="4 6"/>
     <path d="M111 122q-10 -7 2 -13t-1 -12" stroke="var(--cloud)" stroke-width="4"/>
    </g>
    <use v-if="decor" class="flight" href="#meadow-plane" transform="translate(272 99) rotate(-12) scale(.83)"/>
    <use href="#meadow-house" transform="translate(56 187) scale(.78)"/>
    <use v-if="decor" href="#meadow-gulls" transform="translate(653 91) scale(.67)"/>
    <use href="#meadow-tree" transform="translate(159 189) scale(.94)" color="var(--leaf)"/>
    <use href="#meadow-tree" transform="translate(179 193) scale(.6)" color="var(--grass)"/>
    <use href="#meadow-fir" transform="translate(26 205) scale(1.7)" color="var(--leaf)"/>
    <use href="#meadow-fir" transform="translate(54 210)" color="var(--pine)"/>
    <use href="#meadow-tree" transform="translate(997 193) scale(1.5)" color="var(--leaf)"/>
    <use href="#meadow-fir" transform="translate(1034 192) scale(1.7)" color="var(--pine)"/>
    <use href="#meadow-tree" transform="translate(966 190) scale(.8)" color="var(--grass)"/>
    <path d="M-10 229Q111 183 192 203T363 252L368 280H-10ZM743 251Q816 215 901 223T1060 188V284H736Z" fill="var(--field)" stroke="var(--pen)" stroke-width="1.45"/>
    <path d="M-10 236Q88 197 214 217L333 256H-10ZM756 252Q863 210 1050 219V267H756Z" fill="url(#meadow-dots)"/>
    <g stroke="var(--pen)" stroke-width="1.4" stroke-linejoin="round" fill="var(--wheat)">
     <path d="M195 208L285 222V228L195 214ZM201 220L199 201L205 199L208 221ZM234 224L233 207L239 206L241 227ZM266 233L269 213L275 214L273 234Z"/>
    </g>
    <g color="var(--cream)"><use href="#meadow-bloom" x="65" y="212"/><use href="#meadow-bloom" x="120" y="222"/><use href="#meadow-bloom" x="89" y="228"/><use href="#meadow-bloom" x="955" y="215"/><use href="#meadow-bloom" x="728" y="224"/></g>
    <g color="var(--coral)"><use href="#meadow-bloom" x="100" y="211"/><use href="#meadow-bloom" x="982" y="206"/><use href="#meadow-bloom" x="311" y="221"/></g>
    <use href="#meadow-sprout" x="344" y="212"/><use href="#meadow-sprout" x="611" y="230"/><use href="#meadow-sprout" x="194" y="236"/><use href="#meadow-sprout" x="758" y="204"/><use href="#meadow-sprout" x="691" y="216"/><use href="#meadow-sprout" x="930" y="221"/>
  </svg>
</template>

<style scoped>
.landscape {
  --pen: var(--text);
  --sky: oklch(88% .047 calc(var(--hue) + 15));
  --mist: oklch(97% .021 var(--hue));
  --sun: #ffe29b;
  --cloud: #fffdf2;
  --cream: #fff5d8;
  --ridge: oklch(88% .035 var(--hue));
  --far: oklch(69% .058 var(--hue));
  --hill: oklch(82% .062 calc(var(--hue) - 12));
  --grass: color-mix(in oklch, #cfe6ab 65%, var(--primary-line));
  --field: color-mix(in oklch, #a9d6a0 62%, var(--primary-line));
  --leaf: #7cbc92;
  --pine: #559e82;
  --coral: #f39676;
  --wheat: #f1d29d;
  --surf: #95cdd7;
  position: absolute;
  inset: auto 0 0;
  width: 100%;
  height: 100%;
}
html[data-theme="dark"] .landscape {
  --pen: #18282e;
  --sky: oklch(32% .053 var(--hue));
  --mist: oklch(44% .042 var(--hue));
  --sun: #f9edc5;
  --cloud: #8c9fa6;
  --cream: #ffde99;
  --ridge: oklch(41% .044 var(--hue));
  --far: oklch(28% .035 var(--hue));
  --hill: oklch(36% .05 var(--hue));
  --grass: #486f61;
  --field: #355e53;
  --leaf: #35665a;
  --pine: #295047;
  --coral: #b96b63;
  --wheat: #c28e62;
  --surf: #72adb9;
}
@media(max-width: 640px) {
  .landscape { width: 166%; left: -6%; }
  .flight { display: none; }
}
</style>
