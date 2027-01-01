<script setup lang="ts">
defineProps<{ kind: 'welcome' | 'plant' | 'landscape' | 'pencil' | 'books' }>()
</script>

<template>
  <svg v-if="kind === 'welcome'" aria-hidden="true" viewBox="0 0 272 138" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="179" cy="58" r="48" fill="var(--sketch-note)" stroke="none"/>
    <path d="M22 121Q119 118 259 122M56 126Q114 127 170 125M210 128l22-1" stroke-width="1.8" fill="none"/>
    <g transform="translate(1 50) scale(.72)">
    <path d="M13 94Q72 92 109 95M33 98h39M51 73Q46 39 24 23M56 72Q66 44 84 28M54 62Q61 34 52 15" stroke-width="1.8" fill="none"/>
    <path d="M40 44Q13 48 12 20Q40 16 40 44ZM56 37Q33 19 49 5Q68 15 56 37ZM69 49Q69 25 97 21Q93 48 69 49ZM47 60Q21 63 24 44Q39 45 47 60ZM62 62Q73 41 91 53Q83 70 62 62" stroke-width="1.8" fill="var(--sketch-grass)"/>
    <path d="M39 43L23 28M54 32L49 15M72 46L87 31M37 63L76 62L71 92Q52 96 43 92Z" stroke-width="1.8" fill="var(--sketch-peony)"/>
    <path d="M35 62L80 61L79 69L35 70Z" stroke-width="1.8" fill="var(--sketch-paper)"/>
    <path d="M49 78l.2 2M64 78v2M55 82q2 3 4 0M68 90l4-11" stroke-width="1.8" fill="none"/>
    <g transform="translate(99 66)">
    <path d="M0 -7Q1 -1 6 0Q1 1 0 7Q-1 1 -6 0Q-1 -2 0 -7Z" stroke-width="1.1" fill="var(--sketch-lemon)"/>
    </g>
    <g transform="translate(22 73)">
    <path d="M0 -7Q1 -1 6 0Q1 1 0 7Q-1 1 -6 0Q-1 -2 0 -7Z" stroke-width="1.1" fill="var(--sketch-lemon)"/>
    </g>
    </g>
    <path d="M80 101L206 98Q212 113 207 120L77 119Q70 107 80 101" stroke-width="1.8" fill="var(--sketch-grass)"/>
    <path d="M86 82L195 79Q203 87 197 101L86 102Q78 96 86 82Z" stroke-width="1.8" fill="var(--sketch-paper)"/>
    <path d="M86 89l90-2M89 96l49-1M83 102l1 17M88 102l1 17M194 102l1 16M110 111h34" stroke-width="1.8" fill="none"/>
    <path d="M173 61C190 22 231 42 213 66Q209 72 195 68Q185 64 192 58Q196 56 201 60Q209 49 197 49Q187 49 183 72" stroke-width="2" fill="var(--sketch-lav)"/>
    <path d="M106 80C102 50 146 25 174 37Q203 49 193 79Q165 88 106 80Z" stroke-width="2.1" fill="var(--sketch-lav)"/>
    <path d="M149 38l3 11M158 37l2 8M167 37l2 11M169 67Q154 57 147 81" stroke-width="2.1" fill="none"/>
    <path d="M79 61L77 37Q78 30 94 44Q106 40 114 43L131 30L130 58Q141 84 109 85Q66 87 79 61Z" stroke-width="2.1" fill="var(--sketch-paper)"/>
    <path d="M81 47L81 39L89 46M119 46L127 37L126 48" stroke-width="1.8" fill="var(--sketch-peony)"/>
    <path d="M79 60Q94 50 94 45L112 43L116 59L105 54L104 59L95 56Z" stroke-width="0" fill="var(--sketch-lav)"/>
    <path d="M87 64q5 6 10 0M111 64q5 5 10-1M100 71q3 4 5 0q3 4 5 0M71 68l9 1M72 76l9-2M128 69l10-1M128 73l10 2" stroke-width="1.8" fill="none"/>
    <circle cx="86" cy="72" r="3" fill="var(--sketch-peony)" stroke="none"/>
    <circle cx="122" cy="71" r="3" fill="var(--sketch-peony)" stroke="none"/>
    <path d="M110 83Q115 74 128 82Q134 94 119 93Q108 93 110 83ZM139 79Q132 77 131 85Q133 94 146 88" stroke-width="1.8" fill="var(--sketch-paper)"/>
    <path d="M216 93Q243 91 252 94L248 116Q233 123 221 117ZM251 97Q269 95 260 106L250 110" stroke-width="1.8" fill="var(--sketch-paper)"/>
    <path d="M225 87q-7-7 2-13t-1-12M236 84q-7-6 1-11M231 106q-8-10-10-1q0 4 10 8q9-5 7-9q-3-4-7 2" stroke-width="1.5" fill="none"/>
    <path d="M106 32l8-1-9 8 10-1M119 15l12-2-11 12 14-2" stroke-width="1.8" fill="none"/>
    <g transform="translate(63 24)">
    <path d="M0 -7Q1 -1 6 0Q1 1 0 7Q-1 1 -6 0Q-1 -2 0 -7Z" stroke-width="1.1" fill="var(--sketch-lemon)"/>
    </g>
    <g transform="translate(225 26)">
    <path d="M0 -7Q1 -1 6 0Q1 1 0 7Q-1 1 -6 0Q-1 -2 0 -7Z" stroke-width="1.1" fill="var(--sketch-lemon)"/>
    </g>
    <g transform="translate(249 51)">
    <path d="M0 -7Q1 -1 6 0Q1 1 0 7Q-1 1 -6 0Q-1 -2 0 -7Z" stroke-width="1.1" fill="var(--sketch-lemon)"/>
    </g>
  </svg>
  <svg v-else-if="kind === 'plant'" aria-hidden="true" viewBox="0 0 120 104" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
    <path d="M13 94Q72 92 109 95M33 98h39M51 73Q46 39 24 23M56 72Q66 44 84 28M54 62Q61 34 52 15" stroke-width="1.8" fill="none"/>
    <path d="M40 44Q13 48 12 20Q40 16 40 44ZM56 37Q33 19 49 5Q68 15 56 37ZM69 49Q69 25 97 21Q93 48 69 49ZM47 60Q21 63 24 44Q39 45 47 60ZM62 62Q73 41 91 53Q83 70 62 62" stroke-width="1.8" fill="var(--sketch-grass)"/>
    <path d="M39 43L23 28M54 32L49 15M72 46L87 31M37 63L76 62L71 92Q52 96 43 92Z" stroke-width="1.8" fill="var(--sketch-peony)"/>
    <path d="M35 62L80 61L79 69L35 70Z" stroke-width="1.8" fill="var(--sketch-paper)"/>
    <path d="M49 78l.2 2M64 78v2M55 82q2 3 4 0M68 90l4-11" stroke-width="1.8" fill="none"/>
    <g transform="translate(99 66)">
    <path d="M0 -7Q1 -1 6 0Q1 1 0 7Q-1 1 -6 0Q-1 -2 0 -7Z" stroke-width="1.1" fill="var(--sketch-lemon)"/>
    </g>
    <g transform="translate(22 73)">
    <path d="M0 -7Q1 -1 6 0Q1 1 0 7Q-1 1 -6 0Q-1 -2 0 -7Z" stroke-width="1.1" fill="var(--sketch-lemon)"/>
    </g>
  </svg>
  <svg v-else-if="kind === 'landscape'" aria-hidden="true" viewBox="0 0 66 45" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
    <path d="M3 4Q17 2 61 3Q65 16 63 41L4 42Q1 25 3 4Z" stroke-width="1.2" fill="var(--sketch-grass)"/>
    <circle cx="17" cy="15" r="7" fill="var(--sketch-note)" stroke="none"/>
    <path d="M4 34L22 19L31 29L44 15L63 32L63 41L4 42Z" stroke-width="1.15" fill="var(--sketch-paper)"/>
    <path d="M5 38Q30 26 62 36L63 41L4 42Z" stroke-width="1.1" fill="var(--sketch-sky)"/>
    <path d="M29 12l3 1 3-3M11 35l5-1M39 37l9 1" stroke-width="1" fill="none"/>
  </svg>
  <svg v-else-if="kind === 'pencil'" aria-hidden="true" viewBox="0 0 104 82" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
    <path d="M12 68Q43 50 88 61L85 69L20 76Z" stroke-width="1.8" fill="var(--sketch-paper)"/>
    <path d="M23 58L69 10Q74 6 82 13L86 21L38 66L16 74Z" stroke-width="2.2" fill="var(--sketch-lemon)"/>
    <path d="M24 57L32 58L38 67L16 74Z" stroke-width="1.8" fill="var(--sketch-paper)"/>
    <path d="M21 65L25 70L16 74Z" stroke-width="1.8" fill="var(--sketch-ink)"/>
    <path d="M61 19L76 31M32 57L69 22M46 70Q59 63 79 71L95 67" stroke-width="1.8" fill="none"/>
    <g transform="translate(17 26)">
    <path d="M0 -7Q1 -1 6 0Q1 1 0 7Q-1 1 -6 0Q-1 -2 0 -7Z" stroke-width="1.1" fill="var(--sketch-lemon)"/>
    </g>
    <g transform="translate(91 43)">
    <path d="M0 -7Q1 -1 6 0Q1 1 0 7Q-1 1 -6 0Q-1 -2 0 -7Z" stroke-width="1.1" fill="var(--sketch-lemon)"/>
    </g>
  </svg>
  <svg v-else-if="kind === 'books'" aria-hidden="true" viewBox="0 0 112 90" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
    <path d="M18 54L96 50Q102 59 97 74L16 78Q8 62 18 54Z" stroke-width="1.8" fill="var(--sketch-sky)"/>
    <path d="M28 30L92 33L89 55L19 53Q13 41 22 29Z" stroke-width="1.8" fill="var(--sketch-paper)"/>
    <path d="M16 11L81 7Q89 18 85 31L17 32Z" stroke-width="1.8" fill="var(--sketch-grass)"/>
    <path d="M25 12L26 31M31 12L31 31M37 22L59 20M27 38L81 41M36 46L86 47M26 56L26 76M87 55L87 75M34 66L58 65" stroke-width="1.8" fill="none"/>
    <path d="M62 42L74 42L75 65L69 59L62 65Z" stroke-width="1.8" fill="var(--sketch-peony)"/>
    <g transform="translate(99 22)">
    <path d="M0 -7Q1 -1 6 0Q1 1 0 7Q-1 1 -6 0Q-1 -2 0 -7Z" stroke-width="1.1" fill="var(--sketch-lemon)"/>
    </g>
  </svg>
</template>
