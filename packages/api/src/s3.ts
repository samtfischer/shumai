import { basename, extname, posix } from 'node:path'
import { Hono } from 'hono'
import {
  buildContentDisposition,
  getStorageBackend,
  verifyLocalGetUrlSignature,
} from '@shumai/core/src/s3/s3'
import {
  getClientIpFromHeaders,
  liveActivityTracker,
  wrapReadableStreamWithTracker,
} from '@shumai/core/src/live-activity/live-activity-tracker'
import type { LiveActivityKind } from '@shumai/dtos'
import { serveStatic } from 'hono/bun'

// Only serve formats used by preview and media clients inline on the app origin.
const inlineFileTypes = new Map([
  ['.aac', 'audio/aac'],
  ['.avif', 'image/avif'],
  ['.bmp', 'image/bmp'],
  ['.gif', 'image/gif'],
  ['.glb', 'model/gltf-binary'],
  ['.gltf', 'model/gltf+json'],
  ['.ico', 'image/x-icon'],
  ['.jpeg', 'image/jpeg'],
  ['.jpg', 'image/jpeg'],
  ['.m3u8', 'application/vnd.apple.mpegurl'],
  ['.m4a', 'audio/mp4'],
  ['.m4s', 'video/iso.segment'],
  ['.mp3', 'audio/mpeg'],
  ['.mp4', 'video/mp4'],
  ['.ogg', 'audio/ogg'],
  ['.opus', 'audio/opus'],
  ['.pdf', 'application/pdf'],
  ['.png', 'image/png'],
  ['.ts', 'video/mp2t'],
  ['.wav', 'audio/wav'],
  ['.webm', 'video/webm'],
  ['.webp', 'image/webp'],
])

const STREAM_EXTENSION_RE = /\.(mp4|mov|webm|mkv|m4v|m3u8|ts|m4s|mp3|wav|aac|flac|ogg)$/i

function classifyLocalGetKind(
  key: string,
  isDownload: boolean,
  contentType: string | null,
  hasRange: boolean,
): LiveActivityKind {
  if (isDownload) return 'download'
  if (
    STREAM_EXTENSION_RE.test(key) ||
    key.includes('/hls/') ||
    (contentType &&
      (contentType.startsWith('video/') ||
        contentType.startsWith('audio/') ||
        contentType.includes('mpegurl'))) ||
    hasRange
  ) {
    return 'stream'
  }
  return 'transfer'
}

const route = new Hono()
  .use('*', async (c, next) => {
    if (getStorageBackend() !== 'local') {
      return c.notFound()
    }
    return next()
  })
  .get(
    '/*',
    async (c, next) => {
      const fullPath = c.req.path.replace(/^\/files\//, '').replace(/^\//, '')
      const slashIdx = fullPath.indexOf('/')
      if (slashIdx === -1) {
        return c.notFound()
      }
      const bucket = fullPath.slice(0, slashIdx)
      const key = fullPath.slice(slashIdx + 1)

      const signature = c.req.query('Signature')
      const expires = c.req.query('Expires')

      if (!verifyLocalGetUrlSignature(bucket, key, signature, expires)) {
        return c.json({ error: 'Forbidden: invalid or expired signature' }, 403)
      }

      await next()

      if (c.req.method === 'HEAD' || !c.res || c.res.status < 200 || c.res.status >= 300 || !c.res.body) {
        return
      }

      const isDownload = c.req.query('download') === '1'
      const filename = c.req.query('filename')
      const contentType = c.res.headers.get('content-type')
      const rangeHeader = c.req.header('range')
      const contentLengthHeader = c.res.headers.get('content-length')
      const totalBytes = contentLengthHeader ? Number(contentLengthHeader) : null
      const kind = classifyLocalGetKind(key, isDownload, contentType, Boolean(rangeHeader))
      const detailParts: string[] = []
      if (key.includes('/hls/') || key.endsWith('.m3u8') || key.endsWith('.ts') || key.endsWith('.m4s')) {
        detailParts.push('HLS')
      } else if (contentType) {
        detailParts.push(contentType.split(';')[0] ?? contentType)
      }
      if (rangeHeader) {
        detailParts.push(rangeHeader)
      }

      const handle = liveActivityTracker.startTransfer({
        kind,
        direction: 'outbound',
        label: filename || posix.basename(key) || key,
        detail: detailParts.length > 0 ? detailParts.join(' · ') : null,
        storageKey: key,
        clientIp: getClientIpFromHeaders(c.req.raw.headers),
        totalBytes: totalBytes && Number.isFinite(totalBytes) ? totalBytes : null,
      })

      const trackedBody = wrapReadableStreamWithTracker(c.res.body, handle)
      c.res = new Response(trackedBody, {
        status: c.res.status,
        statusText: c.res.statusText,
        headers: c.res.headers,
      })
    },
    serveStatic({
      root: './data',
      rewriteRequestPath: (path) => path.replace(/^\/files\//, ''),
      onFound: (path, c) => {
        const inlineType = inlineFileTypes.get(extname(path).toLowerCase())
        c.header('Content-Type', inlineType ?? 'application/octet-stream')
        c.header('X-Content-Type-Options', 'nosniff')

        if (!inlineType) {
          c.header('Content-Security-Policy', 'sandbox')
        }

        if (!inlineType || c.req.query('download') === '1') {
          const filename = c.req.query('filename') ?? (inlineType ? undefined : basename(path))
          c.header('Content-Disposition', buildContentDisposition(filename))
        }
      },
    }),
  )

export default route
