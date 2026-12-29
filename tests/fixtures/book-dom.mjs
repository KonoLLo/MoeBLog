import { DOMParser } from 'linkedom'

// Linkedom needs an explicit body for fragments, unlike browser DOMParser.
globalThis.DOMParser = class extends DOMParser {
  parseFromString(text, type) {
    return super.parseFromString(type === 'text/html' && !/<html\b/i.test(text)
      ? /<body\b/i.test(text) ? '<html>' + text + '</html>' : '<html><body>' + text + '</body></html>'
      : text, type)
  }
}
