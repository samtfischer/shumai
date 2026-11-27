import { prisma } from '@shumai/db'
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

  ;(async () => {
    try {
      for (const file of files) {
        const asset = await prisma.asset.findUnique({
          where: { id: file.id },
          include: { storageKey: true },
        })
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
      await archive.finalize()
    } catch (streamErr) {
      console.error('Error during zip archive streaming:', streamErr)
      archive.abort()
    }
  })()

  const webStream = Readable.toWeb(passThrough)
  return c.body(webStream as unknown as ReadableStream, 200, {
    'Content-Type': 'application/zip',
    'Content-Disposition': `attachment; filename="${encodeURIComponent(zipBaseName)}.zip"`,
  })
}
