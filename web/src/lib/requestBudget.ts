import { throwIfAborted } from './abort'

/** Explicit, isolated work. A regular reader request has no budget attached.
 * Charge the actual transport, including signing, script calls and pagination.
 * Each source serializes its requests even when many rows run scripts at once. */
export interface RequestBudget {
  used: number
  readonly limit: number
}

const scopes = new WeakMap<AbortSignal, RequestLane>()
export function requestLane(signal?: AbortSignal) {
  return signal ? scopes.get(signal) : undefined
}

export class RequestLimit extends Error {
  constructor() { super('达到请求上限') }
}

export class RequestLane {
  private tail: Promise<void> = Promise.resolve()
  private used = 0
  limited = false

  constructor(private total:RequestBudget, private limit:number) {}

  get offline() { return this.limit===0 }

  attach(signal:AbortSignal) {
    scopes.set(signal,this)
  }

  async run<T>(signal:AbortSignal, task:()=>Promise<T>):Promise<T> {
    const previous=this.tail
    let release!:()=>void
    this.tail=new Promise(resolve=>{ release=resolve })
    await previous
    try {
      throwIfAborted(signal)
      if (this.used>=this.limit || this.total.used>=this.total.limit) {
        this.limited=true
        throw new RequestLimit()
      }
      this.used++
      this.total.used++
      return await task()
    } finally {
      release()
    }
  }
}

export function budgeted<T>(signal:AbortSignal|undefined, task:()=>Promise<T>):Promise<T> {
  const lane=requestLane(signal)
  return signal && lane ? lane.run(signal,task) : task()
}
