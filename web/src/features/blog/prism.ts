import Prism from 'prismjs'
// 依赖顺序不能乱：typescript 依赖 javascript，jsx 依赖 markup + javascript，tsx 依赖 jsx + typescript
import 'prismjs/components/prism-markup'
import 'prismjs/components/prism-css'
import 'prismjs/components/prism-javascript'
import 'prismjs/components/prism-typescript'
import 'prismjs/components/prism-jsx'
import 'prismjs/components/prism-tsx'
import 'prismjs/components/prism-json'
import 'prismjs/components/prism-bash'
import 'prismjs/components/prism-python'
import 'prismjs/components/prism-sql'
import 'prismjs/components/prism-yaml'
import 'prismjs/components/prism-go'
import 'prismjs/components/prism-java'
import 'prismjs/components/prism-c'
import 'prismjs/components/prism-rust'

// 只由阅读器处理当前文章，跳过 Prism 默认的整页自动扫描。
Prism.manual = true

/** 给正文里的代码块上色。语言没登记的块会原样保留，不报错 */
export function highlight(root: ParentNode) {
  Prism.highlightAllUnder(root as HTMLElement)
}
