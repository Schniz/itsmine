import { mediaUrl } from './api'

export function downloadMedia(source: string, chatId: string, messageId: string, fileName?: string) {
  const url = mediaUrl(source, chatId, messageId)
  const a = document.createElement('a')
  a.href = url
  if (fileName) a.download = fileName
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
}

export function isImageMime(mime: string): boolean {
  return /^image\/(jpeg|png|gif|webp)$/i.test(mime)
}
export function isVideoMime(mime: string): boolean {
  return /^video\//i.test(mime)
}
export function isAudioMime(mime: string): boolean {
  return /^audio\//i.test(mime)
}
export function mimeLabel(mime: string): string {
  if (!mime) return 'Unknown'
  const [type = mime, sub] = mime.split('/')
  return sub ? `${type.toUpperCase()} · ${sub}` : mime
}
