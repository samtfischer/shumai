import { prisma } from '@shumai/db'
import {
  getClientIpFromHeaders,
  liveActivityTracker,
} from '@shumai/core/src/live-activity/live-activity-tracker'
import { s3Service } from '@shumai/core/src/s3/s3'
import archiver from 'archiver'
import type { Context } from 'hono'
import { PassThrough, Readable } from 'stream'

interface ZipDownloadFile {
  id: string
  name: string
  relativePath?: string
}

/**
 * Streams a collection of resolved asset files from S3 as a ZIP archive response.
 */
export function streamFilesAsZipResponse(c: Context, files: ZipDownloadFile[], zipBaseName: string) {
  const createArchive =
    typeof archiver === 'function'
      ? archiver
      : (archiver as unknown as { default: typeof archiver }).default
  const archive = createArchive('zip', { store: true })
  const passThrough = new PassThrough()
  archive.pipe(passThrough)

  const handle = liveActivityTracker.startTransfer({
    kind: 'download',
    direction: 'outbound',
    label: `${zipBaseName}.zip`,
    detail: `ZIP (${files.length} ${files.length === 1 ? 'file' : 'files'})`,
    assetId: files[0]?.id ?? null,
    clientIp: getClientIpFromHeaders(c.req.raw.headers),
  })

  passThrough.on('data', (chunk: Buffer) => {
    handle.recordBytes(chunk.length)
  })
  passThrough.on('end', () => {
    handle.finish('completed')
  })
  passThrough.on('close', () => {
    handle.finish('completed')
  })
  passThrough.on('error', (err: Error) => {
    handle.finish('failed', err.message)
  })

  ;(async () => {
    try {
      let metadataSet = false
      let totalInputBytes = 0
      for (const file of files) {
        const asset = await prisma.asset.findUnique({
          where: { id: file.id },
          include: {
            storageKey: true,
            project: {
              select: { id: true, name: true, teamId: true },
            },
          },
        })
        if (asset) {
          if (asset.sizeByte) {
            totalInputBytes += Number(asset.sizeByte)
          }
          if (!metadataSet && asset.project) {
            metadataSet = true
            handle.setMetadata({
              projectId: asset.project.id,
              projectName: asset.project.name,
              teamId: asset.project.teamId,
            })
          }
        }
        if (asset?.storageKey?.key) {
          const { stream } = await s3Service.getObjectStream(
            process.env.S3_BUCKET || 'shumai',
            asset.storageKey.key,
          )
          const entryName = file.relativePath || file.name
          const nodeReadable =
            'pipe' in stream
              ? (stream as unknown as Readable)
              : Readable.fromWeb(stream as unknown as Parameters<typeof Readable.fromWeb>[0])
          archive.append(nodeReadable, { name: entryName })
        }
      }
      if (totalInputBytes > 0) {
        handle.setMetadata({ totalBytes: totalInputBytes })
      }
      await archive.finalize()
    } catch (streamErr) {
      console.error('Error during zip archive streaming:', streamErr)
      handle.finish('failed', streamErr instanceof Error ? streamErr.message : 'ZIP stream error')
      archive.abort()
    }
  })()

  const webStream = Readable.toWeb(passThrough)
  return c.body(webStream as unknown as ReadableStream, 200, {
    'Content-Type': 'application/zip',
    'Content-Disposition': `attachment; filename="${encodeURIComponent(zipBaseName)}.zip"`,
  })
}
