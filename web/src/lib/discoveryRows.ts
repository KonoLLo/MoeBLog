export function choose<T>(list:T[], label:(v:T)=>string, declared:(v:T)=>boolean=()=>false){
 const entries=list.map(value=>{
   const title=String(label(value) || "").trim()
   const ranked=declared(value)||/排行|最热|最熱|热榜|熱榜|榜單|榜单|畅销|暢銷|[周季年月日週总總气氣票销銷藏读讀击擊荐薦分评評赏賞]榜|\brankings?\b/i.test(title)
   return {value,title,ranked}
 })
 const rank=entries.find(x=>x.ranked)
 const rest=entries.filter(x=>!x.ranked)
 const main=rest.find(x=>/更新|上架|新着|updates/i.test(x.title))??rest.find(x=>/推荐|推薦|精选|精選|全部/.test(x.title))??rest[0]
 return main?[main,rank??rest.find(x=>x!==main)].filter(x=>!!x):entries.slice(0,2)
}
