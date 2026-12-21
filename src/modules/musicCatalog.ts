// onemusic 1.2.0 · https://moro.cn.mt/plugins/index.json
export const listeningCharts = [
  { id: 'top_13_27', title: '热播榜' },
  { id: 'top_14_28', title: '口碑榜' },
  { id: 'top_1_30', title: '有声小说' },
]

export const catalog = [
  {
    id: 'kw',
    name: '酷我',
    hash: '9a45186f4bd768c228a22e5a460361d3e5b74fea4275762462cae40bc8850a9b',
  },
  {
    id: 'qq',
    name: 'QQ 音乐',
    hash: '18fb2dfa2d6058ea1c79525b386994e83e30d37f8b630de0edc46d45d7be0dc6',
  },
  {
    id: 'kg',
    name: '酷狗',
    hash: 'cdd72f4038f8505548769b2df68a1dfe03a89b78511fdc536320352f9e310fa2',
  },
  {
    id: 'wy',
    name: '网易云',
    hash: 'b13d527c6f3766f13d74bf33fb891b15ff3366bf2509233e80e95f1daeb9b8a0',
  },
  {
    id: 'mg',
    name: '咪咕',
    hash: '0d09b54a4a797fbcb754123152d61cba3a82682949a34f66ca26168322033322',
  },
  {
    id: 'qs',
    name: '汽水',
    hash: 'ebe54592fad575aac5401268106eb0dfdc25702d8653d5d934473ca0bc786c2f',
  },
  {
    id: 'kwting',
    name: '酷我听书',
    hash: '2029346f1ce908e9ee07dccfc222906e24afe156e8f25a378794047580d8ecdb',
  },
]

export type Plugin = {id:string;name:string;hash:string;custom?:boolean;authHost?:string}
export function musicCatalog(raw?:string, order?:string):Plugin[]{
  const map = new Map<string,Plugin>(catalog.map(p=>[p.id,p]))
  try{
    for(const row of JSON.parse(raw||'[]')){
      if(/^[a-z0-9_-]{1,48}$/.test(row.id)&&/^[a-f0-9]{64}$/.test(row.hash))
        map.set(row.id,{...row})
    }
  }catch{}
  const list=[...map.values()]
  if(!order)return list
  const ids=order.split(',')
  const pos=(p:Plugin)=>ids.includes(p.id)?ids.indexOf(p.id):ids.length
  return list.sort((a,b)=>pos(a)-pos(b))
}
