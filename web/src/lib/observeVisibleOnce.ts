interface Bucket {
  observer: IntersectionObserver
  callbacks: Map<Element, () => void>
}
const buckets = new Map<string, Bucket>()

function remove(margin: string, bucket: Bucket, target: Element) {
  bucket.callbacks.delete(target)
  bucket.observer.unobserve(target)
  if (!bucket.callbacks.size) {
    bucket.observer.disconnect()
    if (buckets.get(margin) === bucket) buckets.delete(margin)
  }
}

export function observeVisibleOnce(target: Element, margin: string, onVisible: () => void): () => void {
  let bucket = buckets.get(margin)
  if (!bucket) {
    const created: Bucket = {
      callbacks: new Map(),
      observer: new IntersectionObserver(entries => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          const callback = created.callbacks.get(entry.target)
          if (!callback) continue
          remove(margin, created, entry.target)
          callback()
        }
      }, { rootMargin: margin }),
    }
    buckets.set(margin, created)
    bucket = created
  }
  const current = bucket
  current.callbacks.set(target, onVisible)
  current.observer.observe(target)
  return () => {
    if (current.callbacks.get(target) === onVisible) remove(margin, current, target)
  }
}
