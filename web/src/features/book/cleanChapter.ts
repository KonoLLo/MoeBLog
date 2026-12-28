import { applies, type CleanupOptions, type CleanupRule, type ScriptMode, type ruleKeys } from './cleanupRules'

type Converter = (text: string) => string
const converters = new Map<ScriptMode, Converter>()
export async function loadConversion(mode: ScriptMode) {
  if (mode==='keep' || converters.has(mode)) return
  const converter = mode==='simple'
    ? (await import('opencc-js/t2cn')).Converter({from:'tw',to:'cn'})
    : (await import('opencc-js/cn2t')).Converter({from:'cn',to:'tw'})
  converters.set(mode,converter)
}

export interface ChapterContext {
  keys: ReturnType<typeof ruleKeys>
  titles: string[]
}

function punctuation(s: string) {
  const marks: Record<string,string> = {',':'，','.':'。','?':'？','!':'！',':':'：',';':'；'}
  // Only touch punctuation next to Chinese prose. Leave decimals, URLs and
  // Latin passages alone, including punctuation inside an address.
  return s.replace(/(?:https?:\/\/|www\.)[^\s<>]+|([\p{Script=Han}」』”）])(\.{3,6}|[,!?:;]|\.(?![.\w]))/gu,
    (whole,left,mark)=>left ? left+(marks[mark] || '……') : whole)
}

function proseLine(line: string) {
  return line.length>=18 && !/[“”「」『』‘’"《》]|^[-—*#]|^第.{1,9}[章卷]/u.test(line)
}

function canJoin(left: string, right: string) {
  return left!==right && proseLine(left) && proseLine(right) && /[\p{Script=Han}，、,]$/u.test(left) &&
    /^\p{Script=Han}/u.test(right) && /[，、,。；！？]/.test(left+right)
}

function splitProse(line: string) {
  if (!proseLine(line) || line.length<100) return [line]
  const parts: string[] = []
  let start = 0
  for (const end of line.matchAll(/[。！？]+/g)) {
    const at = end.index + end[0].length
    if (at-start>=64 && line.length-at>=28) {
      parts.push(line.slice(start,at))
      start = at
    }
  }
  parts.push(line.slice(start))
  return parts
}

// Structural changes only apply to plain prose, leaving links, images, verse
// in blockquotes, emphasis and other markup in place.
function plainLines(el: Element | DocumentFragment) {
  const lines = ['']
  for (const node of el.childNodes) {
    if (node.nodeName==='BR') lines.push('')
    else if (node.nodeType===Node.TEXT_NODE) lines[lines.length-1]+=node.textContent
  }
  return lines
}

function writeLines(el: Element | DocumentFragment, lines: string[]) {
  el.replaceChildren()
  lines.forEach((line,i)=>{ if (i) el.append(document.createElement('br')); el.append(line) })
}

function arrange(root: DocumentFragment, options: CleanupOptions, titles: string[]) {
  const stats = { titles:0, duplicates:0, joins:0, splits:0 }
  // Some sources return one text stream with BR separators instead of P tags.
  if ((options.title || options.join || options.split || options.duplicates) &&
      [...root.children].every(el=>el.tagName==='BR')) {
    const block = document.createElement('div')
    while (root.firstChild) block.append(root.firstChild)
    root.append(block)
  }
  if (options.title) {
    const key = (s:string)=>s.normalize('NFKC').replace(/\s+/g,'')
    const names = titles.map(key).filter(Boolean)
    for (let i=0;i<2;i++) {
      let first = root.firstElementChild
      while (first?.tagName==='DIV' && first.firstElementChild?.matches('div,p,h1,h2,h3,h4'))
        first=first.firstElementChild
      if (!first?.matches('p,div,h1,h2,h3,h4') || first.querySelector('img,a,p,div,blockquote')) break
      const before = document.createRange()
      before.setStart(root,0)
      before.setEndBefore(first)
      if (before.toString().trim()) break
      if (first.querySelector('br')) {
        if ([...first.children].some(c=>c.tagName!=='BR')) break
        const lines=plainLines(first)
        const at=lines.findIndex(s=>!!s.trim())
        if (at<0 || !names.includes(key(lines[at]))) break
        writeLines(first,lines.slice(at+1))
      } else {
        if (!names.includes(key(first.textContent || ''))) break
        first.remove()
      }
      stats.titles++
    }
  }
  if (!options.duplicates && !options.join && !options.split) return stats
  const duplicate = (a:string,b:string)=>options.duplicates && a===b && b.length>=64 &&
    proseLine(b) && /[。！？].+[。！？]$/.test(b)
  let previous: Element | undefined
  for (const el of root.querySelectorAll('p,div')) {
    if (!root.contains(el) || el.closest('blockquote,li') ||
        [...el.children].some(c=>c.tagName!=='BR')) continue
    const lines = plainLines(el)
    const plain = lines.join('\n').trim()
    const left = previous?.textContent?.trim() || ''
    let sibling = previous?.nextSibling
    while (sibling?.nodeType===Node.TEXT_NODE && !sibling.textContent?.trim()) sibling=sibling.nextSibling
    if (previous && sibling===el && lines.length===1 && !previous.childElementCount) {
      if (duplicate(left,plain) && previous.outerHTML===el.outerHTML) {
        el.remove()
        stats.duplicates++
        continue
      }
      if (options.join && canJoin(left,plain)) {
        previous.textContent=left+plain
        el.remove()
        stats.joins++
        continue
      }
    }
    previous = el
    if ((options.join || options.duplicates) && (lines.length>1 || plain.includes('\n'))) {
      const fixed: string[] = []
      const raw = lines.flatMap(s=>s.split(/\r?\n/))
      for (const line of raw) {
        const last = fixed.at(-1)
        if (last && duplicate(last,line)) {
          stats.duplicates++
        } else if (options.join && last && canJoin(last.trim(),line.trim())) {
          fixed[fixed.length-1]=last.trimEnd()+line.trimStart()
          stats.joins++
        } else fixed.push(line)
      }
      if (fixed.length!==raw.length) writeLines(el,fixed)
    }
  }
  if (options.split) {
    for (const el of root.querySelectorAll('p,div')) {
      if (el.closest('blockquote,li') || [...el.children].some(c=>c.tagName!=='BR')) continue
      const lines = plainLines(el)
      const parts = lines.flatMap(s=>s.split(/\r?\n/)).flatMap(splitProse)
      if (parts.length<2 || parts.some(p=>!proseLine(p.trim()))) continue
      const group = document.createDocumentFragment()
      for (const part of parts) {
        const p = document.createElement('p')
        p.textContent = part
        group.append(p)
      }
      el.replaceWith(group)
      stats.splits+=parts.length-1
    }
  }
  return stats
}

// Run literal replacements over adjacent inline nodes, without emitting HTML.
// A rule that expands text cannot feed an unbounded chain of later rules.
function replaceRun(nodes: Text[], rule: CleanupRule, budget: { remaining: number }) {
  const text = nodes.length===1 ? nodes[0].data : nodes.map(n=>n.data).join('')
  let from = text.indexOf(rule.find)
  if (from<0) return 0
  let offset = 0, index = 0, used = 0, count = 0
  const pieces = nodes.map(()=> '')
  function consume(end: number, keep: boolean) {
    while (offset<end) {
      const value = nodes[index].data
      const size = Math.min(value.length-used,end-offset)
      if (keep) pieces[index]+=value.slice(used,used+size)
      used+=size
      offset+=size
      if (used===value.length) { index++; used=0 }
    }
  }
  while (from>=0) {
    budget.remaining-=Math.max(0,rule.replacement.length-rule.find.length)
    if (budget.remaining<0) throw Error('替换后正文过长，请缩小规则范围')
    consume(from,true)
    pieces[index]+=rule.replacement
    consume(from+rule.find.length,false)
    count++
    from=text.indexOf(rule.find,offset)
  }
  consume(text.length,true)
  nodes.forEach((node,i)=>{ node.data=pieces[i] })
  return count
}

function transform(root: DocumentFragment, rules: CleanupRule[], convert: Converter | undefined, normalize: boolean) {
  const walker = document.createTreeWalker(root,NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  const counts = rules.map(()=>0)
  const budget = {remaining:1_000_000}
  let run: Text[] = []
  let block: Element | null = null
  function flush() {
    if (!run.length) return
    rules.forEach((r,i)=>{ counts[i]+=replaceRun(run,r,budget) })
    run=[]
  }
  for (let n=walker.nextNode();n;n=walker.nextNode()) {
    if (n.nodeType===Node.ELEMENT_NODE) {
      if (!(n as Element).matches('strong,em,span')) flush()
      continue
    }
    const node = n as Text
    const next = node.parentElement?.closest('p,div,h1,h2,h3,h4,blockquote,li,a') || null
    if (next!==block) flush()
    block = next
    if (convert) node.data=convert(node.data)
    if (normalize) node.data=punctuation(node.data)
    run.push(node)
  }
  flush()
  if (!root.textContent?.trim() && !root.querySelector('img')) throw Error('处理后正文为空，请检查规则')
  return counts
}

export function cleanChapter(html:string, options: CleanupOptions, context: ChapterContext) {
  const rules = options.rules.filter(r=>r.enabled && applies(r,context.keys))
  const convert = converters.get(options.script)
  const unchanged = { html, counts:[] as number[], stats:{titles:0,duplicates:0,joins:0,splits:0} }
  if (!html || !(options.title || options.duplicates || options.join || options.split ||
      options.punctuation || convert || rules.length)) return unchanged
  const template = document.createElement('template')
  template.innerHTML = html
  const stats = arrange(template.content,options,context.titles)
  if (!Object.values(stats).some(Boolean) && !convert && !options.punctuation && !rules.length)
    return unchanged
  const counts = transform(template.content,rules,convert,options.punctuation)
  return { html:template.innerHTML, stats, counts }
}
