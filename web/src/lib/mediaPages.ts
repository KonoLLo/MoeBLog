export const PAGE_SIZE = 18
// Keep overflow from upstream batches for the next display page.
export function mediaPages<T>(key:(item:T)=>string, grouped=false){
 let items:T[]=[], seen=new Set<string>(), next=1, done=false, run=0, empty=0
 return async (page:number, signal:AbortSignal, load:(n:number)=>Promise<{items:T[],more:boolean}>)=>{
   const token=++run
   if(page===1){items=[];seen.clear();next=1;done=false;empty=0}
   const end=page*PAGE_SIZE
   while(items.length<end && !done){
     const batch=await load(next)
     if(signal.aborted||token!==run)throw new DOMException('Cancelled','AbortError')
     const count=items.length
     for(const item of batch.items){
       const id=key(item)
       if(!seen.has(id)){seen.add(id);items.push(item)}
     }
     empty=count===items.length ? empty+1 : 0
     done=!batch.more || (grouped ? empty>=5 : empty>=1 || next>=50)
     next++
   }
   return {items:items.slice(end-PAGE_SIZE,end),more:items.length>end||!done}
 }
}
