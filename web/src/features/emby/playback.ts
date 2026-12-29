import type { EmbyClient } from './client'

export interface MediaStream {
  Type: string
  Index: number
  DisplayTitle?: string
  DisplayLanguage?: string
  Title?: string
  Language?: string
  Codec?: string
  IsDefault?: boolean
  IsForced?: boolean
  IsExternal?: boolean
  IsTextSubtitleStream?: boolean
  Width?: number
  Height?: number
  Channels?: number
  BitDepth?: number
  BitRate?: number
  VideoRange?: string
}

export interface MediaSource {
  Id: string
  Name?: string
  Container?: string
  Bitrate?: number
  Size?: number
  RunTimeTicks?: number
  SupportsDirectStream?: boolean
  SupportsTranscoding?: boolean
  DefaultAudioStreamIndex?: number
  DefaultSubtitleStreamIndex?: number
  MediaStreams: MediaStream[]
}

export interface PlaybackChoice {
  sourceId?: string
  audio?: number
  subtitle?: number
  compatible?: boolean
}

export interface PlaybackPlan {
  url: string
  method: 'DirectStream' | 'Transcode'
  sessionId: string
  source: MediaSource
  sources: MediaSource[]
  audio?: number
  subtitle?: number
  subtitleUrl?: string
}

interface PlaybackInfo {
  MediaSources?: MediaSource[]
  PlaySessionId?: string
  ErrorCode?: string
}

const containers: Record<string, string> = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska',
}
const codecs: Record<string, string> = {
  h264: 'avc1.640028', hevc: 'hvc1.1.6.L120.B0', vp8: 'vp8', vp9: 'vp09.00.40.08', av1: 'av01.0.08M.08',
  aac: 'mp4a.40.2', mp3: 'mp3', opus: 'opus', vorbis: 'vorbis', flac: 'flac', ac3: 'ac-3', eac3: 'ec-3',
}
const tenBit: Record<string, string> = { hevc: 'hvc1.2.4.L153.B0', vp9: 'vp09.02.40.10', av1: 'av01.0.08M.10' }

// 仅向播放器提供版本和轨道信息，不保留文件路径或带鉴权参数的服务器地址。
function sourceInfo(source: MediaSource): MediaSource {
  const { Id, Name, Container, Bitrate, Size, RunTimeTicks, SupportsDirectStream, SupportsTranscoding,
    DefaultAudioStreamIndex, DefaultSubtitleStreamIndex } = source
  const streams = Array.isArray(source.MediaStreams) ? source.MediaStreams : []
  const MediaStreams = streams.filter(track => Number.isSafeInteger(track?.Index) && track.Index >= 0)
    .map(({ Type, Index, DisplayTitle, DisplayLanguage, Title, Language, Codec, IsDefault, IsForced, IsExternal,
      IsTextSubtitleStream, Width, Height, Channels, BitDepth, BitRate, VideoRange }) => ({
      Type, Index, DisplayTitle, DisplayLanguage, Title, Language, Codec, IsDefault, IsForced, IsExternal,
      IsTextSubtitleStream, Width, Height, Channels, BitDepth, BitRate, VideoRange,
    }))
  return { Id, Name, Container, Bitrate, Size, RunTimeTicks, SupportsDirectStream, SupportsTranscoding,
    DefaultAudioStreamIndex, DefaultSubtitleStreamIndex, MediaStreams }
}

function canStream(container: string, video?: MediaStream, audio?: MediaStream) {
  const mime = containers[container]
  const videoCodec = ((video?.BitDepth || 8) > 8 ? tenBit : codecs)[video?.Codec?.toLowerCase() || '']
  const audioCodec = codecs[audio?.Codec?.toLowerCase() || '']
  if (typeof mime !== 'string' || typeof videoCodec !== 'string' || (audio && typeof audioCodec !== 'string')) return false
  const format = [videoCodec, audioCodec].filter(Boolean).join(', ')
  return !!document.createElement('video').canPlayType(`${mime}; codecs="${format}"`)
}

function textSubtitle(track: MediaStream) {
  return track.IsTextSubtitleStream ?? /^(srt|subrip|ass|ssa|vtt|webvtt|mov_text|ttml)$/i.test(track.Codec || '')
}

function candidate(source: MediaSource, choice: PlaybackChoice) {
  const video = source.MediaStreams.find(track => track.Type === 'Video')
  const audios = source.MediaStreams.filter(track => track.Type === 'Audio')
  const subtitles = source.MediaStreams.filter(track => track.Type === 'Subtitle')
  const nativeAudio = audios.find(track => track.IsDefault && !track.IsExternal) || audios.find(track => !track.IsExternal)
  const requestedAudio = choice.audio ?? source.DefaultAudioStreamIndex
  const audio = audios.find(track => track.Index === requestedAudio) || nativeAudio || audios[0]
  const requestedSubtitle = choice.subtitle ?? source.DefaultSubtitleStreamIndex ?? subtitles.find(track => track.IsDefault)?.Index
  const track = subtitles.find(entry => entry.Index === requestedSubtitle)
  const subtitle = track && (choice.subtitle != null || textSubtitle(track)) ? track : undefined
  const burn = !!subtitle && !textSubtitle(subtitle)
  const container = source.Container?.split(',')[0].trim().toLowerCase() || ''
  // Static=true 返回完整文件，无法通过 AudioStreamIndex 更换其中的音轨。
  const direct = !choice.compatible && !burn && source.SupportsDirectStream !== false
    && nativeAudio === audio && canStream(container, video, audio)
  return { source, video, audio, subtitle, burn, direct, container }
}

export async function negotiate(
  client: EmbyClient, itemId: string, choice: PlaybackChoice, signal: AbortSignal,
): Promise<PlaybackPlan> {
  signal.throwIfAborted()
  if (!/^[\w-]{1,128}$/.test(itemId)) throw new Error('无效的 Emby 条目')
  const id = encodeURIComponent(itemId)
  // 不限定 MediaSourceId，切换版本时仍可从同一响应中取得完整列表。
  const info = await client.post<PlaybackInfo>(`/Items/${id}/PlaybackInfo`, {
    UserId: client.userId, IsPlayback: true, EnableDirectPlay: false,
    EnableDirectStream: !choice.compatible, EnableTranscoding: true,
    AllowVideoStreamCopy: true, AllowAudioStreamCopy: true,
    DeviceProfile: {
      DirectPlayProfiles: [
        { Type: 'Video', Container: 'mp4,m4v,mov,mkv', VideoCodec: 'h264,hevc,av1,vp9', AudioCodec: 'aac,mp3,ac3,eac3,opus,flac' },
        { Type: 'Video', Container: 'webm', VideoCodec: 'vp8,vp9,av1', AudioCodec: 'opus,vorbis' },
      ],
      TranscodingProfiles: [{
        Type: 'Video', Context: 'Streaming', Protocol: 'hls', Container: 'ts', VideoCodec: 'h264', AudioCodec: 'aac',
      }],
      SubtitleProfiles: [{ Format: 'vtt', Method: 'External' }],
    },
  }, signal)
  signal.throwIfAborted()
  if (!info) throw new Error('Emby 未返回播放信息')
  if (info.ErrorCode === 'NotAllowed') throw new Error('此 Emby 账号没有播放权限')
  if (info.ErrorCode === 'RateLimitExceeded') throw new Error('已达到 Emby 播放限制，请稍后再试')
  if (info.ErrorCode || !Array.isArray(info.MediaSources)) throw new Error('Emby 没有可用的播放版本')
  const sources = info.MediaSources.filter(source => typeof source?.Id === 'string'
    && source.Id && !/^\.{1,2}$|[\\/]/.test(source.Id)).map(sourceInfo)
  if (!sources.length) throw new Error('Emby 没有可用的播放版本')
  const candidates = sources.filter(source => !choice.sourceId || source.Id === choice.sourceId)
    .map(source => candidate(source, choice))
    .sort((a, b) => Number(b.direct) - Number(a.direct)
      || (b.video?.Height || 0) - (a.video?.Height || 0)
      || (b.video?.Width || 0) - (a.video?.Width || 0)
      || (b.source.Bitrate || 0) - (a.source.Bitrate || 0))
  if (!candidates.length) throw new Error('所选版本已不可用，请重新选择')
  const audioMatches = candidates.filter(entry => choice.audio == null || entry.audio?.Index === choice.audio)
  if (!audioMatches.length) throw new Error('所选音轨已不可用')
  const matches = audioMatches.filter(entry => choice.subtitle == null || choice.subtitle === -1
    || entry.subtitle?.Index === choice.subtitle)
  if (!matches.length) throw new Error('所选字幕已不可用')
  const selected = matches.find(entry => entry.direct || entry.source.SupportsTranscoding !== false)
  if (!selected) {
    if (matches[0].burn) throw new Error('图形字幕需要 Emby 转码，请关闭字幕或选择文本字幕')
    throw new Error('此版本需要 Emby 换封装或转码，服务器未提供该功能')
  }
  const { source, audio, subtitle, burn, direct, container } = selected
  const sessionId = info.PlaySessionId || crypto.randomUUID().replaceAll('-', '')
  const params = { DeviceId: client.deviceId, MediaSourceId: source.Id, PlaySessionId: sessionId }
  // 仅构造绑定服务器的标准 API 路径，忽略媒体文件路径及返回的任意外部地址。
  const base = `/Videos/${id}`
  const url = direct
    ? client.media(`${base}/stream.${container}`, { ...params, Static: true })
    : client.media(`${base}/master.m3u8`, {
      ...params, Container: 'ts', VideoCodec: 'h264', AudioCodec: 'aac', MaxAudioChannels: 2, MaxVideoBitDepth: 8,
      EnableAutoStreamCopy: !burn, AudioStreamIndex: audio?.Index,
      SubtitleStreamIndex: burn ? subtitle?.Index : undefined, SubtitleMethod: burn ? 'Encode' : undefined,
    })
  const subtitleUrl = subtitle && !burn
    ? client.media(`${base}/${encodeURIComponent(source.Id)}/Subtitles/${subtitle.Index}/Stream.vtt`)
    : undefined
  return {
    url, method: direct ? 'DirectStream' : 'Transcode', sessionId, source, sources,
    audio: audio?.Index, subtitle: subtitle?.Index ?? -1, subtitleUrl,
  }
}
