<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { BookmarkPlus, Search, X } from 'lucide-vue-next'
import type { BookAnnotations } from './useBookAnnotations'

const props=defineProps<{model:BookAnnotations;title:string}>()
const {records,tab,draft,note,deleting,issue,loading,search,supported,
  close,create,edit,save,remove,jump}=props.model
const {scope,query,results,busy,status,start,reset}=search
const dialog=ref<HTMLDialogElement>()
const time=(at:number)=>new Date(at).toLocaleString('zh-CN',{dateStyle:'short',timeStyle:'short'})
function leave(){
  if (draft.value && note.value!==draft.value.note && !confirm('放弃尚未保存的备注？')) return
  close()
}
onMounted(()=>dialog.value?.showModal())
onBeforeUnmount(()=>dialog.value?.close())
</script>

<template>
  <dialog ref="dialog" aria-labelledby="annotation-title" class="notebook" @cancel.prevent="leave">
    <header>
      <div><h2 id="annotation-title">{{draft?(draft.kind==='bookmark'?'书签备注':'划线笔记'):'书签与笔记'}}</h2>
        <small>{{title}} · 仅保存在此浏览器</small></div>
      <button aria-label="关闭书签与笔记" @click="leave"><X :size="19"/></button>
    </header>
    <p v-if="issue" class="notice" role="alert">{{issue}}</p>
    <form v-if="draft" class="editor" @submit.prevent="save">
      <strong>{{draft.chapter}}</strong>
      <blockquote>{{draft.anchor.quote}}</blockquote>
      <label>备注<textarea v-model="note" rows="5" maxlength="4000" placeholder="写下此刻的想法（可选）"/></label>
      <footer><small>{{note.length}} / 4000</small><button type="button" @click="leave">取消</button>
        <button class="primary" type="submit">保存{{draft.kind==='bookmark'?'书签':'笔记'}}</button></footer>
    </form>
    <template v-else>
      <nav>
        <button :aria-pressed="tab==='marks'" @click="tab='marks';reset();issue=''">全部记录 · {{records.length}}</button>
        <button :aria-pressed="tab==='search'" @click="tab='search';issue=''"><Search :size="15"/>正文搜索</button>
      </nav>
      <div v-if="tab==='marks'" class="body">
        <button class="primary" :disabled="loading" @click="create('bookmark')"><BookmarkPlus :size="17"/>添加当前位置书签</button>
        <p v-if="!supported" class="notice">浏览器不支持常驻划线，仍可保存摘录并跳转选中。</p>
        <p v-if="!records.length" class="hint">还没有记录。选中正文可以划线或写笔记。</p>
        <article v-for="{mark,problem} of records" :key="mark.id">
          <button class="entry" :disabled="loading" @click="jump(mark)">
            <small>{{mark.kind==='bookmark'?'书签':mark.note?'笔记':'划线'}} · {{time(mark.created)}} · {{mark.source}}</small>
            <strong>{{[mark.volume,mark.chapter].filter(Boolean).join(' · ')}}</strong>
            <blockquote>{{mark.anchor.quote}}</blockquote>
            <p v-if="mark.note" class="memo">{{mark.note}}</p>
          </button>
          <footer>
            <small>{{problem || '点击摘录定位'}}</small>
            <button :disabled="loading" @click="edit(mark)">编辑备注</button>
            <button v-if="deleting===mark.id" @click="deleting=''">取消</button>
            <button :disabled="loading" @click="remove(mark)">{{deleting===mark.id?'确认删除':'删除'}}</button>
          </footer>
        </article>
      </div>
      <div v-else class="body">
        <form @submit.prevent="start">
          <fieldset>
            <legend>查找范围</legend>
            <label><input type="radio" v-model="scope" value="chapter">当前章</label>
            <label><input type="radio" v-model="scope" value="local">本书本机已有正文</label>
          </fieldset>
          <p class="hint">{{scope==='chapter'?'只查找当前显示的章节。':'包含当前章、已载入、已保存和缓存仍有效的章节。不会下载缺失章节。'}}</p>
          <div class="line">
            <input type="search" v-model="query" maxlength="160" aria-label="正文关键词" placeholder="输入要查找的文字">
            <button v-if="busy" type="button" @click="reset">停止</button>
            <button v-else type="submit" class="primary" :disabled="!query.trim()||loading">查找</button>
          </div>
        </form>
        <p role="status" class="hint">{{status}}</p>
        <article v-for="(hit,index) in results" :key="index">
          <button class="entry" :disabled="loading" @click="jump(hit)">
            <strong>{{hit.chapter.name}}</strong>
            <span>{{hit.anchor.before}}<mark>{{hit.anchor.quote}}</mark>{{hit.anchor.after}}</span>
          </button>
        </article>
      </div>
    </template>
  </dialog>
</template>

<style scoped>
.notebook{width:min(94vw,560px);max-height:86dvh;max-width:none;margin:auto;padding:0;border:1px solid var(--b-line);
  border-radius:18px;background:var(--b-panel);color:var(--b-ink);font-size:15px;overflow:hidden;box-shadow:0 18px 60px #0003}
.notebook[open]{display:flex;flex-direction:column}
.notebook::backdrop{background:#1b152461}
header,nav,footer,.line,fieldset,label,button{display:flex;align-items:center;gap:10px}
header,nav,.body,.editor,.notice{padding:16px 22px}
header{justify-content:space-between}
h2{font-size:19px;font-weight:650}
small,.hint,legend{font-size:13px;color:var(--b-muted)}
small,.memo,blockquote,.entry{overflow-wrap:anywhere}
small{margin-right:auto}
button{min-height:40px;justify-content:center;color:var(--b-accent);font-weight:550}
button:disabled{opacity:.55}
header button{width:40px;flex:none}
nav{border-block:1px solid var(--b-line);padding-block:4px}
nav button{flex:1;border-radius:9px;font-size:14px}
nav button[aria-pressed=true],mark,.notice{background:var(--rd-active-bg);color:var(--b-accent)}
.primary{background:var(--b-accent);color:var(--b-panel);border-radius:10px;padding:8px 15px}
.body,.editor{overflow:auto;overscroll-behavior:contain;min-height:0}
article{border-top:1px solid var(--b-line);margin-top:16px;padding-top:12px}
.entry{align-items:stretch;width:100%;text-align:left;flex-direction:column;gap:6px;color:inherit;font-weight:400}
.entry:hover strong{color:var(--b-accent)}
blockquote,.memo{white-space:pre-wrap}
blockquote{border-left:3px solid var(--b-accent);padding-left:12px;color:var(--b-muted);font-size:14px}
.editor blockquote{margin:12px 0;max-height:22dvh;overflow:auto}
.editor label{flex-direction:column;align-items:stretch}
footer{margin-top:8px;font-size:14px;flex-wrap:wrap}
.hint{margin-block:12px}
fieldset{border:0;padding:0;gap:18px;flex-wrap:wrap}
fieldset label{gap:6px;min-height:38px;font-size:14px}
input{accent-color:var(--b-accent)}
input[type=search],textarea{font:inherit;font-size:16px;min-width:0;flex:1 1 auto;background:var(--rd-input-bg);border:1px solid var(--b-line);border-radius:10px;padding:10px}
textarea{resize:vertical}
mark{font-weight:700}
@media(max-width:480px){header,nav,.body,.editor,.notice{padding-inline:15px}footer{gap:8px}}
</style>
