<script setup lang="ts">
import { Loader2, RefreshCw } from 'lucide-vue-next'
import { assetDisplayUrl } from '@/lib/siteConfig'
import SelectMenu from '@/components/SelectMenu.vue'
import { HERO_FIELDS } from './fields'
import type { SiteModel } from './useSiteSettings'

const props = defineProps<{ part: 'layout' | 'music'; model: SiteModel['home'] }>()
const {
  form, coverAlbum, coverAlbumOptions, syncing, coverAlbumsError, coverAlbumCount, coverText,
  coverPreview, listUrl, syncList, legacyConfigAvailable,
} = props.model
</script>

<template>
    <section v-if="part === 'layout'" class="card p-5">
      <h3 class="h-sec mb-4">首页横幅</h3>
      <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div v-for="f in HERO_FIELDS" :key="f.key" class="field !mb-0">
          <label :for="`st-${f.key}`">{{ f.label }}</label>
          <input
            :id="`st-${f.key}`"
            v-model="form[f.key]"
            class="inp"
            :placeholder="f.placeholder"
            :maxlength="f.maxlength"
          />
        </div>
      </div>
      <p class="mt-3 text-[12px] leading-relaxed text-faint">
        只在首页大横幅显示；标题、副标题、按钮文案全部留空时不渲染任何额外节点，保持原有头图效果。
        按钮必须同时填写文案和合法链接才会显示，链接支持站内路径或 http(s) 地址。
      </p>
    </section>

    <section v-if="part === 'layout'" class="card p-5">
      <h3 class="h-sec mb-4">首页轮播和随机图</h3>
      <div class="field">
        <label>图片来源</label>
        <SelectMenu v-model="coverAlbum" block sr-label="随机图来源" :options="coverAlbumOptions" :disabled="syncing"/>
        <p v-if="coverAlbumsError" class="text-[12px] text-err" role="alert">{{ coverAlbumsError }}</p>
        <p v-else-if="coverAlbum" class="text-[12px] text-faint">已关联「{{ coverAlbum }}」（{{ coverAlbumCount }} 张）。相册更新后自动读取；相册为空或已删除时回退到自定义地址。</p>
      </div>
      <div v-if="!coverAlbum" class="field">
        <label>图片地址，一行一个</label>
        <textarea
          v-model="coverText"
          class="ta !min-h-[180px]"
          placeholder="https://example.com/banner-1.jpg&#10;https://example.com/banner-2.jpg"
        ></textarea>
      </div>
      <div class="field max-w-[240px]">
        <label>轮播间隔（秒）</label>
        <input
          v-model="form.hero_carousel_seconds"
          class="inp"
          placeholder="6.5（2–60）"
          maxlength="4"
        />
      </div>
      <p class="mt-2 text-[12px] leading-relaxed text-faint">
        留空则用默认的渐变底；多于一张时轮播，间隔默认 6.5 秒，可在上方调整（范围 2–60 秒）。
        图片建议 16:9 或更宽的横图。
      </p>

      <div v-if="!coverAlbum && coverPreview.length" class="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <img
          v-for="(u, i) in coverPreview"
          :key="i"
          :src="assetDisplayUrl(u)"
          alt=""
          referrerpolicy="no-referrer"
          class="aspect-video w-full rounded-md border border-line object-cover"
        />
      </div>

      <div v-if="!coverAlbum" class="mt-5 border-t border-line pt-4">
        <div class="field">
          <label>从 GitHub 清单同步（会覆盖上面的地址）</label>
          <div class="flex flex-col gap-2 sm:flex-row">
            <input
              v-model="listUrl"
              class="inp flex-1"
              placeholder="https://raw.githubusercontent.com/…/list.json"
            />
            <button class="btn btn-sm shrink-0" type="button" :disabled="syncing" @click="syncList">
              <Loader2 v-if="syncing" class="size-4 animate-spin" />
              <RefreshCw v-else class="size-4" />
              同步清单
            </button>
          </div>
        </div>
        <p class="mt-2 text-[12px] leading-relaxed text-faint">
          清单支持纯数组、<code>{images:[...]}</code>、按分类分组三种格式。同步后首页随机图
          <code>/api/random-cover</code> 也从这份清单里挑，加图只改 GitHub 仓库、不用重新部署。
        </p>
      </div>
    </section>
    <section v-if="part === 'music' && legacyConfigAvailable" class="card p-5">
      <h3 class="h-sec mb-4">音乐播放器</h3>
      <p class="mb-3 text-sm text-dim">填写您有权使用的公开 HTTPS 接口，留空关闭。</p>
      <div class="field"><label for="st-meting-api">Meting API</label><input id="st-meting-api" v-model="form.music_api" class="inp" maxlength="1024" placeholder="https://example.com/api?server=:server&amp;type=:type&amp;id=:id"/></div>
      <div class="grid gap-3 md:grid-cols-3">
        <div class="field"><label>平台</label><SelectMenu v-model="form.music_server" block :options="[{value:'netease',label:'网易云'},{value:'tencent',label:'QQ 音乐'},{value:'kugou',label:'酷狗'},{value:'xiami',label:'虾米'}]"/></div>
        <div class="field"><label>类型</label><SelectMenu v-model="form.music_type" block :options="[{value:'playlist',label:'歌单'},{value:'song',label:'单曲'},{value:'album',label:'专辑'},{value:'artist',label:'歌手'}]"/></div>
        <div class="field"><label for="st-meting-id">ID</label><input id="st-meting-id" v-model="form.music_id" class="inp" maxlength="96"/></div>
      </div>
      <div class="grid gap-3 md:grid-cols-3">
        <div class="field"><label>播放模式</label><SelectMenu v-model="form.music_play_mode" block :options="[{value:'list',label:'列表循环'},{value:'one',label:'单曲循环'},{value:'random',label:'随机播放'}]"/></div>
        <div class="field"><label for="st-meting-volume">默认音量</label><input id="st-meting-volume" v-model="form.music_volume" class="inp" type="number" min="0" max="1" step="0.05"/></div>
        <div class="field"><label>自动播放</label><SelectMenu v-model="form.music_autoplay" block sr-label="自动播放" :options="[{value:'true',label:'开启'},{value:'false',label:'关闭'}]"/></div>
      </div>
    </section>
    <p v-else-if="part === 'music'" class="card empty">音乐配置暂时无法读取，请稍后重试。</p>
</template>
