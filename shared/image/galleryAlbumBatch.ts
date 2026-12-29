/** Keep a batch below D1's bound-parameter limit, including album name/time. */
export const GALLERY_ALBUM_BATCH_LIMIT = 80
export function albumImageIds(value:unknown):number[]|null {
  if(!Array.isArray(value)||!value.length||value.length>GALLERY_ALBUM_BATCH_LIMIT||value.some(id=>typeof id!=='number'||!Number.isSafeInteger(id)||id<=0))return null
  return [...new Set(value)]
}
/** Selection is ID-based, so changing pages, layout or ordering preserves it. */
export function updateAlbumSelection(current:readonly number[],ids:readonly number[],select:boolean):number[]|null {
  const next=new Set(current)
  for(const id of ids){if(!Number.isSafeInteger(id)||id<=0)return null;if(select)next.add(id);else next.delete(id)}
  return next.size<=GALLERY_ALBUM_BATCH_LIMIT?[...next]:null
}
