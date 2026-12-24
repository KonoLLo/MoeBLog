const assert = require('node:assert/strict')
const { test, after } = require('node:test')
const { mkdtempSync, readFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { parseHTML } = require('linkedom')
const { parse, compileScript } = require('vue/compiler-sfc')

// Exercise the actual shared component against an isolated DOM, not user photos.
const { window, document } = parseHTML('<html><body><div id="app"></div></body></html>')
Object.assign(globalThis, {
  window, document, HTMLElement: window.HTMLElement, Element: window.Element,
  SVGElement: window.SVGElement, Node: window.Node,
  requestAnimationFrame: callback => { callback(0); return 0 },
})
window.getComputedStyle = () => ({
  transitionDelay: '0s', transitionDuration: '0s', animationDelay: '0s', animationDuration: '0s',
})
const dir = mkdtempSync(join(tmpdir(), 'moeblog-lightbox-'))
after(() => rmSync(dir, { recursive: true, force: true }))

test('original photo, navigation, wraparound, keyboard dismissal and reopening', async () => {
  const root = join(__dirname, '../web/src')
  const outfile = join(dir, 'lightbox.cjs')
  await require('esbuild').build({
    stdin: {
      contents: `
        export { default as Lightbox } from './components/ImageLightbox.vue';
        export { createApp, h, ref, nextTick } from 'vue';
      `,
      resolveDir: root,
    },
    outfile, bundle: true, platform: 'node', format: 'cjs',
    alias: { '@': root }, logLevel: 'silent',
    plugins: [{
      name: 'vue-fixture',
      setup(build) {
        build.onLoad({ filter: /\.vue$/ }, args => {
          const { descriptor } = parse(readFileSync(args.path, 'utf8'), { filename: args.path })
          return { contents: compileScript(descriptor, { id: 'gallery-fixture', inlineTemplate: true }).content, loader: 'ts' }
        })
      },
    }],
  })
  const { Lightbox, createApp, h, ref, nextTick } = require(outfile)
  const idx = ref(-1)
  const images = [{ name: 'A', url: '/fixture/a.png' }, { name: 'B', url: '/fixture/b.png' }]
  const app = createApp({ setup: () => () => h(Lightbox, {
    modelValue: idx.value, 'onUpdate:modelValue': value => { idx.value = value }, images,
  }) })
  app.mount(document.querySelector('#app'))
  const key = async value => {
    const event = new window.Event('keydown', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'key', { value })
    window.dispatchEvent(event)
    await nextTick()
  }
  const current = () => document.querySelector('[role="dialog"] img')?.getAttribute('src')
  try {
    assert.equal(current(), undefined)
    idx.value = 0
    await nextTick()
    assert.equal(current(), '/fixture/a.png')
    await key('ArrowLeft')
    assert.equal(idx.value, 1)
    assert.equal(current(), '/fixture/b.png')
    document.querySelector('[aria-label="下一张"]').click()
    await nextTick()
    assert.equal(current(), '/fixture/a.png')
    await key('Escape')
    assert.equal(idx.value, -1)
    idx.value = 1
    await nextTick()
    assert.equal(current(), '/fixture/b.png')
    const close = [...document.querySelectorAll('[role="dialog"] button')].find(b => b.textContent.includes('关闭'))
    close.click()
    await nextTick()
    assert.equal(idx.value, -1)
  } finally {
    app.unmount()
  }
})
