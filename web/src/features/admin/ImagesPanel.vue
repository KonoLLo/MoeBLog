<script setup lang="ts">
import { confirmDialog } from '@/lib/confirm'
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { Check, ChevronDown, Copy, Images, Loader2, Save, Trash2, Upload, X } from 'lucide-vue-next'
import { api, del, post, put } from '@/lib/api'
import { toast } from '@/lib/toast'
import { RequestScope } from '@/lib/abort'
import { originalOnPreviewError } from '@/features/gallery/imageThumbnail'
import { publicImageUrl } from '@shared/image/imageVariants'
import { GALLERY_ALBUM_BATCH_LIMIT, updateAlbumSelection } from '@shared/image/galleryAlbumBatch'
import { GALLERY_BATCH_LIMIT, uploadGalleryBatch, type GalleryUploadResult } from '@/features/gallery/galleryUpload'
import SelectMenu from '@/components/SelectMenu.vue'
import ImageLightbox from '@/components/ImageLightbox.vue'

interface ImgConfig {
  configured: boolean
  backend: string | null
  available: string[]
  configuredBackends: string[]
  config: {
    backend: string
    webdavUrl: string
    webdavUser: string
    publicBase: string
    tgChat: string
    /** 密码和 token 不回传，只说有没有配过 */
    webdavPass: boolean
    tgToken: boolean
  }
}
interface ImgRow {
  id: number
  name: string
  backend: string
  url: string
  thumb_url?:string|null
  size?:number|null
  created_at?:number|null
}

const emit = defineEmits<{ unauthorized: [] }>()

const cfg = ref<ImgConfig | null>(null)
const images = ref<ImgRow[]>([])
const imagePreviewIndex = ref(-1)
const previewImages = computed(() => images.value.filter(im => !!publicImageUrl(im.url)))
function openImagePreview(im: ImgRow) {
  imagePreviewIndex.value = previewImages.value.findIndex(row => row.id === im.id)
}
const loading = ref(true)
const err = ref('')
const uploading = ref(false)
const upMsg = ref('')
const uploadResults=ref<GalleryUploadResult[]>([])

const form = reactive({
  backend: 'webdav',
  webdavUrl: '',
  webdavUser: '',
  webdavPass: '',
  publicBase: '',
  tgToken: '',
  tgChat: '',
})
const saving = ref(false)

const BACKENDS = [
  { value: 'webdav', label: 'WebDAV' },
  { value: 'telegram', label: 'Telegram' },
  { value: 'r2', label: 'R2' },
]

const uploadTarget=ref('')
const uploadBackend=computed(()=>uploadTarget.value||cfg.value?.backend)
const telegramThumb=ref(false)
const uploadOptions=computed(()=>[
  {value:'',label:'默认后端'+(cfg.value?.backend?' · '+backendLabel(cfg.value.backend):'（未配置）')},
  ...BACKENDS.filter(b=>cfg.value?.configuredBackends.includes(b.value))
])
const canUpload=computed(()=>uploadTarget.value?!!cfg.value?.configuredBackends.includes(uploadTarget.value):!!cfg.value?.configured)
const backendLabel=(name:string)=>BACKENDS.find(b=>b.value===name)?.label??name

const imageCursors=ref<number[]>([0])
const imageNext=ref<number|null>(null)
const imageTotal=ref(0)
const imageBusy=ref(false)
const imageErr=ref('')
const imageScope=new RequestScope()
// Keep the query size aligned with the grid's sm / 2xl breakpoints.
const mediumImages=window.matchMedia('(min-width: 40rem)')
const wideImages=window.matchMedia('(min-width: 96rem)')
const currentImageLimit=()=>wideImages.matches?8:mediumImages.matches?6:4
const imageLimit=ref(currentImageLimit())
let imageCountDirty=true
function onImageBreakpoint(){
  const next=currentImageLimit()
  if(next===imageLimit.value)return
  imageLimit.value=next
  imagePreviewIndex.value=-1
  images.value=[]
  imageCursors.value=[0]
  imageNext.value=null
  void loadImages([0])
}
async function loadImages(cursors=[0],count=false){
  if(count)imageCountDirty=true
  const signal=imageScope.next()
  imageBusy.value=true
  imageErr.value=''
  try{
    const q=new URLSearchParams({limit:String(imageLimit.value)})
    const before=cursors.at(-1)??0
    if(before)q.set('before',String(before))
    if(imageCountDirty)q.set('count','1')
    const l=await api<{images:ImgRow[];next:number|null;total?:number}>('/api/img/list?'+q,{signal})
    if(signal.aborted)return
    imagePreviewIndex.value=-1
    images.value=l.images
    imageNext.value=l.next
    imageCursors.value=cursors
    if(typeof l.total==='number'){imageTotal.value=l.total;imageCountDirty=false}
    }catch(e:any){
    if(signal.aborted)return
    if(e?.status===401)return emit('unauthorized')
    imageErr.value=e instanceof Error?e.message:'加载图片失败'
  }finally{if(!signal.aborted)imageBusy.value=false}
}
async function imagePage(next:boolean){
  if(imageBusy.value)return
  if(next&&imageNext.value!==null)await loadImages([...imageCursors.value,imageNext.value])
  if(!next&&imageCursors.value.length>1)await loadImages(imageCursors.value.slice(0,-1))
}
async function loadConfig(){
    const c=await api<ImgConfig>('/api/img/config')
    cfg.value=c
    form.backend=c.config.backend||'webdav'
    form.webdavUrl=c.config.webdavUrl
    form.webdavUser=c.config.webdavUser
    form.publicBase=c.config.publicBase
    form.tgChat=c.config.tgChat
    if(uploadTarget.value&&!c.configuredBackends.includes(uploadTarget.value))uploadTarget.value=''
}
async function load(){
  loading.value=true;err.value=''
  try{await Promise.all([loadConfig(),loadImages([0],true)])}
  catch(e:any){if(e?.status===401)return emit('unauthorized');err.value=e instanceof Error?e.message:'加载失败'}
  finally{loading.value=false}
}

async function saveConfig() {
  saving.value = true
  try {
    await put('/api/img/config', { ...form })
    toast('图床配置已保存', 'ok')
    // 密码和 token 存的是脱敏值，保存后清空输入框
    form.webdavPass = ''
    form.tgToken = ''
    await loadConfig()
  } catch (e) {
    toast(e instanceof Error ? e.message : '保存失败', 'err')
  } finally {
    saving.value = false
  }
}

async function upload(files: FileList | null | undefined) {
  if (!files?.length || uploading.value || !canUpload.value) return
  if(files.length>GALLERY_BATCH_LIMIT){toast(`一次最多选择 ${GALLERY_BATCH_LIMIT} 张图片`,'err');return}
  const target=uploadBackend.value
  if(!target)return
  const telegramPreview=telegramThumb.value
  const batch=Array.from(files)
  uploading.value=true
  uploadResults.value=[]
  try {
    uploadResults.value=await uploadGalleryBatch(batch,target,telegramPreview,(current,total,name)=>{
      upMsg.value=`正在处理 ${current}/${total}：${name}`
    })
    const success=uploadResults.value.filter(r=>r.ok).length
    const warnings=uploadResults.value.filter(r=>r.warning).length
    const skipped=uploadResults.value.filter(r=>r.skipped).length
    const failed=batch.length-success-skipped
    upMsg.value=`上传完成：成功 ${success} 张${warnings?`（含 ${warnings} 张缩略图警告）`:''}${failed?`，失败 ${failed} 张`:''}${skipped?`，未上传 ${skipped} 张`:''}`
    toast(upMsg.value,failed||skipped||warnings?'err':'ok')
    // Refresh once after the batch, including uncertain network results.
    await loadImages([0],true)
  } finally {
    uploading.value=false
  }
}

function onDrop(e: DragEvent) {
  e.preventDefault()
  upload(e.dataTransfer?.files)
}

async function remove(im:ImgRow){
  if(imageBusy.value||albumBusy.value)return
  if(!(await confirmDialog({title:'删除图片',text:im.backend==='telegram'?'仅删除本站图床和相册索引，Telegram 上的原文件不会删除。':'确定删除这张图片和原图床文件？外链会随之失效。',okText:'删除',danger:true})))return
  try{
    const result=await del<{ok:boolean;indexOnly:boolean}>('/api/img/'+im.id)
    selectedIds.value=selectedIds.value.filter(id=>id!==im.id)
    toast(result.indexOnly?'已删除本站索引':'已删除','ok')
    const oldPage=[...imageCursors.value]
    const oldLimit=imageLimit.value
    await loadImages(oldPage,true)
    if(oldLimit===imageLimit.value&&!images.value.length&&oldPage.length>1)await loadImages(oldPage.slice(0,-1))
    await loadAlbums()
  }catch(e){toast(e instanceof Error?e.message:'删除失败','err')}
}

/* ---------- 相册：前台「相册」页读的就是这张映射表 ---------- */

interface AlbumRow {id:number;name:string;image_id:number;url:string|null;thumb_url?:string|null;backend:string|null}
interface AlbumFolder {name:string;n:number;cover:string|null;thumb_url?:string|null}
const folders=ref<AlbumFolder[]>([])
const albums=ref<AlbumRow[]>([])
const selecting=ref(false)
const selectedIds=ref<number[]>([])
const selectedSet=computed(()=>new Set(selectedIds.value))
const allPageSelected=computed(()=>images.value.length>0&&images.value.every(im=>selectedSet.value.has(im.id)))
const albumChoice=ref<string|number>(0)
const albumName=ref('')
const albumBusy=ref(false)
const albumNames=computed(()=>folders.value.map(a=>a.name))
const albumOptions=computed(()=>[{value:0,label:'选择已有相册'},...albumNames.value.map(name=>({value:name,label:name})),{value:-1,label:'＋ 新建相册'}])
const selectedAlbumName=computed(()=>albumChoice.value===-1?albumName.value.trim():typeof albumChoice.value==='string'&&albumNames.value.includes(albumChoice.value)?albumChoice.value:'')
function selectImages(ids:number[],select:boolean){
  if(albumBusy.value)return
  const next=updateAlbumSelection(selectedIds.value,ids,select)
  if(next===null){toast(`一次最多加入 ${GALLERY_ALBUM_BATCH_LIMIT} 张图片`,'err');return}
  selectedIds.value=next
}
function beginAlbumSelection(id?:number){
  if(albumBusy.value)return
  if(!selecting.value){selecting.value=true;selectedIds.value=[];albumChoice.value=albumNames.value.length?0:-1;albumName.value='';imagePreviewIndex.value=-1}
  if(id!==undefined)selectImages([id],!selectedSet.value.has(id))
}
function clearAlbumSelection(){
  if(albumBusy.value)return
  selecting.value=false;selectedIds.value=[];albumChoice.value=0;albumName.value=''
}
function toggleCurrentPage(){selectImages(images.value.map(im=>im.id),!allPageSelected.value)}
function imageClick(im:ImgRow){if(selecting.value)selectImages([im.id],!selectedSet.value.has(im.id));else openImagePreview(im)}
const albumTotal=computed(()=>folders.value.reduce((n,a)=>n+a.n,0))
const albumCount=(name:string)=>folders.value.find(f=>f.name===name)?.n??0
const activeAlbum=ref('')
const albumCursors=ref<number[]>([0])
const albumNext=ref<number|null>(null)
const albumLoading=ref(false)
const albumErr=ref('')
const albumScope=new RequestScope()
async function loadAlbumPage(name:string,cursors=[0]){
  const signal=albumScope.next()
  albumLoading.value=true
  albumErr.value=''
  try{
    const q=new URLSearchParams({name})
    const before=cursors.at(-1)??0
    if(before)q.set('before',String(before))
    const d=await api<{items:AlbumRow[];next:number|null}>('/api/extra/admin/albums?'+q,{signal})
    if(signal.aborted||activeAlbum.value!==name)return
    albums.value=d.items
    albumNext.value=d.next
    albumCursors.value=cursors
  }catch(e:any){if(!signal.aborted){if(e?.status===401)emit('unauthorized');else albumErr.value=e instanceof Error?e.message:'读取相册失败'}}
  finally{if(!signal.aborted)albumLoading.value=false}
}
function toggleAlbum(name:string){
  if(activeAlbum.value===name){albumScope.abort();activeAlbum.value='';albumLoading.value=false;albums.value=[];return}
  activeAlbum.value=name
  albums.value=[]
  albumCursors.value=[0]
  albumNext.value=null
  void loadAlbumPage(name)
}
async function albumPage(next:boolean){
  if(albumLoading.value||!activeAlbum.value)return
  if(next&&albumNext.value!==null)await loadAlbumPage(activeAlbum.value,[...albumCursors.value,albumNext.value])
  if(!next&&albumCursors.value.length>1)await loadAlbumPage(activeAlbum.value,albumCursors.value.slice(0,-1))
}
async function loadAlbums(){
  try{
    const d=await api<{folders:AlbumFolder[]}>('/api/extra/admin/albums')
    folders.value=d.folders||[]
    if(activeAlbum.value){
      if(!albumNames.value.includes(activeAlbum.value))toggleAlbum(activeAlbum.value)
      else await loadAlbumPage(activeAlbum.value)
    }
  }catch(e:any){if(e?.status===401)emit('unauthorized');else albumErr.value=e instanceof Error?e.message:'读取相册失败'}
}

async function addToAlbum() {
  const name=selectedAlbumName.value.trim()
  if(!name||!selectedIds.value.length||albumBusy.value)return
  const imageIds=[...selectedIds.value]
  albumBusy.value=true
  try{
    const result=await post<{ok:boolean;added:number;existing:number;missing:number}>('/api/extra/admin/albums',{name,imageIds})
    toast(`「${name}」新增 ${result.added} 张${result.existing?`，已有 ${result.existing} 张`:''}${result.missing?`，${result.missing} 张已不存在`:''}`,result.missing?'err':'ok')
    selecting.value=false;selectedIds.value=[];albumChoice.value=0;albumName.value=''
    await loadAlbums()
  }catch(e:any){
    if(e?.status===401)emit('unauthorized')
    else toast(e instanceof Error?e.message:'归类失败，请重试','err')
  }finally{albumBusy.value=false}
}

async function dropAlbum(name: string) {
  const n = albumCount(name)
  if (!(await confirmDialog({ title: '删除相册', text: `「${name}」里的 ${n} 条归类会一起删掉，图片本身还在图床里。`, okText: '删除相册', danger: true }))) return
  try {
    await del('/api/extra/admin/albums?name=' + encodeURIComponent(name))
    toast('相册已删除', 'ok')
    await loadAlbums()
  } catch (e) {
    toast(e instanceof Error ? e.message : '删除失败', 'err')
  }
}

async function removeFromAlbum(row: AlbumRow) {
  if (
    !(await confirmDialog({
      title: '移出相册',
      text: `把这张图从「${row.name}」移出？图片本身还在图床里。`,
      okText: '移出',
      danger: true,
    }))
  )
    return
  try {
    await del('/api/extra/admin/albums/' + row.id)
    toast('已移出', 'ok')
    await loadAlbums()
  } catch (e) {
    toast(e instanceof Error ? e.message : '移除失败', 'err')
  }
}

/** 库里存的是站内相对路径，复制出去当外链必须补上域名，否则贴到别处就是废的 */
async function copy(url: string) {
  const abs = /^https?:\/\//i.test(url) ? url : new URL(url, location.origin).href
  try {
    await navigator.clipboard.writeText(abs)
    toast('外链已复制', 'ok')
  } catch {
    toast('复制失败，浏览器没给剪贴板权限', 'err')
  }
}

onMounted(() => {
  mediumImages.addEventListener('change',onImageBreakpoint)
  wideImages.addEventListener('change',onImageBreakpoint)
  imageLimit.value=currentImageLimit()
  load();loadAlbums()
})
onBeforeUnmount(()=>{
  mediumImages.removeEventListener('change',onImageBreakpoint)
  wideImages.removeEventListener('change',onImageBreakpoint)
  imageScope.abort();albumScope.abort()
})
</script>

<template>
  <div>
    <div class="adm-head">
      <div>
        <p>文件存在外部后端，这里只管元数据</p>
      </div>
    </div>

    <div v-if="loading" class="card flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />加载中…
    </div>
    <div v-else-if="err" class="card empty">{{ err }}</div>

    <template v-else-if="cfg">
      <!-- 后端配置：存数据库，不用改环境变量 -->
      <section class="card mb-4 p-5">
        <div class="mb-4 flex flex-wrap items-center gap-3">
          <h3 class="h-sec">存储配置</h3>
          <span class="chip" :class="cfg.configured ? 'text-ok' : 'text-warn'">
            {{ cfg.configured ? '默认：' + cfg.backend : '还没配好' }}
          </span>
          <button class="btn btn-sm ml-auto" :disabled="saving" @click="saveConfig">
            <Loader2 v-if="saving" class="size-4 animate-spin" />
            <Save v-else class="size-4" />
            保存
          </button>
        </div>

        <div class="field">
          <label>默认上传后端</label>
          <SelectMenu v-model="form.backend" block :options="BACKENDS" />
        </div>

        <div v-if="form.backend === 'webdav'" class="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div class="field !mb-0">
            <label>WebDAV 地址</label>
            <input v-model="form.webdavUrl" class="inp" placeholder="https://dav.example.com/图床" />
          </div>
          <div class="field !mb-0">
            <label>对外访问地址（可空，默认同上）</label>
            <input v-model="form.publicBase" class="inp" placeholder="https://img.example.com" />
          </div>
          <div class="field !mb-0">
            <label>用户名</label>
            <input v-model="form.webdavUser" class="inp" autocomplete="off" />
          </div>
          <div class="field !mb-0">
            <label>密码{{ cfg.config.webdavPass ? '（已配过，留空不改）' : '' }}</label>
            <input v-model="form.webdavPass" class="inp" type="password" autocomplete="new-password" />
          </div>
        </div>

        <div v-else-if="form.backend === 'telegram'" class="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div class="field !mb-0">
            <label>Bot Token{{ cfg.config.tgToken ? '（已配过，留空不改）' : '' }}</label>
            <input
              v-model="form.tgToken"
              class="inp"
              type="password"
              autocomplete="new-password"
              placeholder="123456:ABC-DEF..."
            />
          </div>
          <div class="field !mb-0">
            <label>频道或群组 ID</label>
            <input v-model="form.tgChat" class="inp" placeholder="-1001234567890" />
          </div>
        </div>

        <p v-else class="text-[12.5px] leading-relaxed text-faint">
          R2 使用站点已有绑定，切换默认后端不会迁移旧图片。
        </p>

        <p class="mt-3 border-t border-line pt-3 text-[12px] leading-relaxed text-faint">
          已配置：{{ cfg.configuredBackends.map(backendLabel).join('、') || '无' }}。R2 请注意免费额度。
          首页轮播和随机图请在「站点设置 → 页面布局」中配置。
        </p>
      </section>

      <div class="mb-4 grid grid-cols-1 gap-4 xl:grid-cols-2 xl:items-stretch">
        <section class="card flex min-w-0 flex-col p-5">
          <h3 class="h-sec mb-4">上传</h3>
          <div class="field"><label>本次上传到</label><SelectMenu v-model="uploadTarget" block :options="uploadOptions" /></div>
          <label v-if="uploadBackend==='telegram'" class="mb-3 flex items-center gap-2 text-[12px] text-faint"><input v-model="telegramThumb" type="checkbox" />生成独立缩略图（Telegram 多上传一个文件，无法远程删除）</label>
          <label
            class="drop xl:flex-1"
            @dragover.prevent
            @drop="onDrop"
          >
            <input
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp,image/gif"
              class="hidden"
              :disabled="uploading || !canUpload"
              @change="(e) => { const input=e.target as HTMLInputElement; upload(input.files); input.value='' }"
            />
            <Upload class="mb-2 size-6 text-primary" />
            <div class="text-[14.5px] font-semibold">点击选择多张图片，或拖到这里</div>
            <div class="mt-1 text-[12px] text-faint">JPG / PNG / WebP / GIF，单张不超过 10 MB，每批最多 {{ GALLERY_BATCH_LIMIT }} 张</div>
          </label>
          <p v-if="upMsg || uploading" role="status" class="mt-3 break-words text-[12.5px] text-faint">{{ upMsg }}</p>
          <ul v-if="uploadResults.some(r=>!r.ok||r.warning)" class="mt-2 max-h-40 space-y-1 overflow-auto text-[12px] text-faint">
            <template v-for="(result,i) in uploadResults" :key="i">
              <li v-if="!result.ok||result.warning" class="break-words">{{ result.name }}：{{result.ok?'原图上传成功，'+result.warning:result.message}}</li>
            </template>
          </ul>
        </section>

      <section class="card flex min-w-0 flex-col p-5">
        <div class="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h3 class="h-sec">图片库</h3>
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-[12.5px] text-faint">共 {{ imageTotal }} 张</span>
            <button v-if="!selecting" type="button" class="btn btn-soft btn-sm" :disabled="imageBusy || !images.length" @click="beginAlbumSelection()"><Images class="size-4"/>批量加入相册</button>
          </div>
        </div>

        <div v-if="selecting" class="mb-3 rounded-[var(--r-s)] bg-primary-soft p-3">
          <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span class="text-[12.5px] font-semibold text-primary-deep" aria-live="polite">已选 {{ selectedIds.length }} 张（可跨页选择，最多 {{ GALLERY_ALBUM_BATCH_LIMIT }} 张）</span>
            <button type="button" class="btn btn-ghost btn-sm" :disabled="albumBusy || imageBusy || !images.length" @click="toggleCurrentPage">{{ allPageSelected?'取消本页全选':'全选本页' }}</button>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <div class="min-w-40 flex-1 sm:max-w-[220px]"><SelectMenu v-model="albumChoice" block sr-label="相册" :disabled="albumBusy" :options="albumOptions"/></div>
            <input v-if="albumChoice===-1" v-model="albumName" class="inp min-w-0 flex-1 sm:max-w-52" maxlength="24" placeholder="输入新相册名称" aria-label="新相册名称" :disabled="albumBusy" @keyup.enter="addToAlbum"/>
            <button type="button" class="btn btn-sm" :disabled="albumBusy || !selectedAlbumName || !selectedIds.length" @click="addToAlbum"><Loader2 v-if="albumBusy" class="size-3.5 animate-spin"/>{{ albumBusy?'加入中…':'加入相册' }}</button>
            <button type="button" class="btn btn-ghost btn-sm" :disabled="albumBusy" @click="clearAlbumSelection"><X class="size-3.5"/>取消</button>
          </div>
        </div>

        <p v-if="imageErr" class="text-err" role="alert">{{ imageErr }}</p>
        <div v-if="imageBusy && !images.length" class="empty">加载中…</div>
        <div v-else-if="!images.length" class="empty">还没有图片</div>
        <div v-else class="grid grid-cols-2 gap-3 sm:grid-cols-3 2xl:grid-cols-4">
          <div
            v-for="im in images"
            :key="im.id"
            class="group relative overflow-hidden rounded-md border border-line bg-surface-2" :class="{'ring-2 ring-primary':selecting&&selectedSet.has(im.id)}"
          >
            <button type="button" :disabled="albumBusy || (!selecting && !publicImageUrl(im.url))" :aria-label="(selecting?'选择图片：':'查看原图：')+im.name" :aria-pressed="selecting?selectedSet.has(im.id):undefined" :title="selecting?'选择图片':'查看原图'" class="block w-full" @click="imageClick(im)">
              <img :src="im.thumb_url || im.url" @error="originalOnPreviewError($event,im.url)" :alt="im.name" loading="lazy" decoding="async" referrerpolicy="no-referrer" class="aspect-square w-full object-cover" />
            </button>
            <span class="absolute left-1 top-1 rounded bg-black/65 px-1.5 py-0.5 text-[11px] text-white">{{ backendLabel(im.backend) }}</span>
            <button v-if="selecting" type="button" class="absolute right-1.5 top-1.5 grid size-7 place-items-center rounded-md border border-white bg-black/45 text-white" :class="{'!border-primary !bg-primary':selectedSet.has(im.id)}" :aria-label="'选择图片：'+im.name" :aria-pressed="selectedSet.has(im.id)" :disabled="albumBusy" @click="selectImages([im.id],!selectedSet.has(im.id))"><Check v-if="selectedSet.has(im.id)" class="size-4"/></button>
            <div class="ops absolute inset-x-0 bottom-0 flex gap-1 bg-gradient-to-t from-black/70 to-transparent p-2">
              <button class="flex-1 rounded-[var(--r-s)] bg-white/20 py-1 text-[11.5px] font-semibold text-white backdrop-blur-sm hover:bg-white/30" title="复制外链" @click="copy(im.url)">
                <Copy class="mx-auto size-3.5" />
              </button>
              <button class="flex-1 rounded-[var(--r-s)] bg-white/20 py-1 text-[11.5px] font-semibold text-white backdrop-blur-sm hover:bg-white/30" title="选择加入相册" :disabled="albumBusy" @click="beginAlbumSelection(im.id)">
                <Images class="mx-auto size-3.5" />
              </button>
              <button class="flex-1 rounded-[var(--r-s)] bg-err py-1 text-[11.5px] font-semibold text-[var(--on-status)] hover:bg-err" :disabled="albumBusy" @click="remove(im)">
                <Trash2 class="mx-auto size-3.5" />
              </button>
            </div>
          </div>
        </div>
        <ImageLightbox v-model="imagePreviewIndex" :images="previewImages" />
        <div class="mt-4 flex items-center justify-center gap-3"><button class="btn btn-soft btn-sm" :disabled="imageBusy || albumBusy || imageCursors.length<=1" @click="imagePage(false)">上一页</button><span class="text-sm text-dim">第 {{ imageCursors.length }} 页</span><button class="btn btn-soft btn-sm" :disabled="imageBusy || albumBusy || imageNext===null" @click="imagePage(true)">下一页</button></div>
      </section>
      </div>
      <section class="card mt-4 p-5">
        <div class="mb-4 flex items-center justify-between">
          <h3 class="h-sec">相册</h3>
          <span class="text-[12.5px] text-faint">{{ albumNames.length }} 个 · {{ albumTotal }} 张</span>
        </div>

        <p v-if="albumErr" class="text-err" role="alert">{{ albumErr }}</p>
        <div v-if="!folders.length" class="empty !py-8">
          还没有相册。在图片库点击「批量加入相册」，选择一张或多张图片，再新建相册即可。
        </div>

        <div v-else class="space-y-4">
          <div v-for="f in folders" :key="f.name" class="border-b border-line pb-3">
            <div class="mb-2 flex items-center gap-2">
              <button class="flex min-h-11 min-w-0 items-center gap-2 text-left" :aria-expanded="activeAlbum===f.name" @click="toggleAlbum(f.name)">
                <img v-if="f.cover" :src="f.thumb_url || f.cover" @error="originalOnPreviewError($event,f.cover)" loading="lazy" decoding="async" referrerpolicy="no-referrer" alt="" class="size-12 rounded object-cover" />
                <span class="truncate text-[13.5px] font-bold">{{ f.name }}</span>
                <span class="shrink-0 text-[12px] text-faint">{{ f.n }} 张</span>
                <ChevronDown class="size-4 shrink-0" :class="{ 'rotate-180': activeAlbum===f.name }" aria-hidden="true" />
              </button>
              <button class="btn btn-ghost btn-sm ml-auto text-err" @click="dropAlbum(f.name)">
                <Trash2 class="size-3.5" />删除相册
              </button>
            </div>
            <template v-if="activeAlbum===f.name">
            <p v-if="albumLoading && !albums.length" class="text-faint">加载中…</p>
            <div class="grid grid-cols-3 gap-2 sm:grid-cols-6 lg:grid-cols-8">
              <div
                v-for="a in albums"
                :key="a.id"
                class="group relative aspect-square overflow-hidden rounded-md border border-line bg-surface-2"
              >
                <a v-if="a.url" :href="publicImageUrl(a.url)||undefined" target="_blank" rel="noopener noreferrer" :aria-label="'查看原图：'+f.name" title="查看原图" class="block h-full w-full">
                <img
                  :src="a.thumb_url || a.url" @error="originalOnPreviewError($event,a.url)"
                  :alt="f.name"
                  loading="lazy"
                  decoding="async"
                  referrerpolicy="no-referrer"
                  class="h-full w-full object-cover"
                />
                </a>
                <div v-else class="grid h-full place-items-center text-[11px] text-faint">图已删</div>
                <span v-if="a.backend" class="absolute left-1 top-1 rounded bg-black/65 px-1 text-[10px] text-white">{{ backendLabel(a.backend) }}</span>
                <button
                  class="ops absolute inset-x-0 bottom-0 bg-err py-1 text-[11.5px] font-semibold text-[var(--on-status)]"
                  @click="removeFromAlbum(a)"
                >
                  移出
                </button>
              </div>
            </div>
            <div class="mt-3 flex items-center justify-center gap-3"><button class="btn btn-soft btn-sm" :disabled="albumLoading || albumCursors.length<=1" @click="albumPage(false)">上一页</button><span class="text-sm text-dim">第 {{ albumCursors.length }} 页</span><button class="btn btn-soft btn-sm" :disabled="albumLoading || albumNext===null" @click="albumPage(true)">下一页</button></div>
            </template>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.drop {
  display: grid;
  place-items: center;
  padding: 34px 20px;
  border: 1.5px dashed var(--line-2);
  border-radius: var(--r);
  background: var(--surface-2);
  text-align: center;
  cursor: pointer;
  transition: border-color 0.2s ease, background 0.2s ease;
}
.drop:hover {
  border-color: var(--primary);
  background: var(--primary-soft);
}

/* 操作条平时藏着、鼠标移上去才出来；触屏没有 hover，必须常显，否则等于没有入口 */
.ops {
  opacity: 0;
  transition: opacity var(--dur-fast) var(--ease-out);
}
.group:hover .ops, .group:focus-within .ops {
  opacity: 1;
}
@media (hover: none) {
  .ops {
    opacity: 1;
  }
}
</style>
