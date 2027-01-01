/** 播放入口和附件下载只针对同一组音视频扩展名，实际解码能力由浏览器决定。 */
export function driveMediaKind(name: string) {
  if (/\.(mp4|mkv|webm|avi|mov|flv|m4v|ts|rmvb|wmv|ogv|mpeg|mpg|3gp)$/i.test(name)) return 'vid'
  if (/\.(mp3|flac|wav|m4a|ogg|aac|wma|opus|oga|weba|m4b|aiff)$/i.test(name)) return 'aud'
  return null
}
