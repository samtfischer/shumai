import * as path from 'node:path'
import { Hono } from 'hono'
import { zValidator } from '@hono/zod-validator'
import { uploadService, UploadSizeError } from '@shumai/core/src/upload/upload'
import {
  abortUploadRequestSchema,
  confirmFileUploadRequestSchema,
  createUploadTaskRequestSchema,
  localUploadQuerySchema,
  s3SignRequestSchema,
} from '@shumai/dtos'
import { paginationParamsSchema, AuditAction } from '@shumai/dtos'
import { authzService, Permission, ResourceType } from '@shumai/core/src/authz/authz'
import { notificationService } from '@shumai/core/src/notification/notification'
import { auditLogService } from '@shumai/core/src/auditLog/auditLog'
import { assetService } from '@shumai/core/src/asset/asset'
import { NotificationType } from '@shumai/db'
import { getStorageBackend, s3Service, verifyLocalUrlSignature } from '@shumai/core/src/s3/s3'
import {
  getClientIpFromHeaders,
  liveActivityTracker,
  wrapReadableStreamWithTracker,
} from '@shumai/core/src/live-activity/live-activity-tracker'
import type { Prisma } from '@shumai/db'

type User = Prisma.UserGetPayload<Record<string, never>>

export const localUploadRoute = new Hono().put(
  '/upload/local',
  zValidator('query', localUploadQuerySchema),
  async (c) => {
    if (getStorageBackend() !== 'local') {
      return c.text('Not found', 404)
    }

    const { bucket, key, Signature, Expires } = c.req.valid('query')

    if (!verifyLocalUrlSignature(bucket, key, Signature, Expires)) {
      return c.text('Invalid or expired signature', 403)
    }

    const contentType = c.req.header('Content-Type')
    let finalContentType = contentType
    const contentLength = parseInt(c.req.header('Content-Length') || '0', 10)
    const handle = liveActivityTracker.startTransfer({
      kind: 'upload',
      direction: 'inbound',
      label: path.posix.basename(key) || key,
      detail: contentType?.split(';')[0] || 'Direct upload',
      storageKey: key,
      clientIp: getClientIpFromHeaders(c.req.raw.headers),
      totalBytes: contentLength > 0 ? contentLength : null,
    })

    try {
      if (contentType?.includes('multipart/form-data')) {
        const body = await c.req.parseBody()
        const file = body['file'] as File
        if (!file) {
          handle.finish('failed', 'No file uploaded')
          return c.text('No file uploaded', 400)
        }
        finalContentType = file.type || 'application/octet-stream'
        handle.setMetadata({
          label: file.name || path.posix.basename(key) || key,
          detail: finalContentType,
          totalBytes: file.size > 0 ? file.size : null,
        })
        if (typeof file.stream === 'function') {
          const tracked = wrapReadableStreamWithTracker(
            file.stream() as unknown as ReadableStream<Uint8Array>,
            handle,
          )
          await s3Service.putObject(bucket, key, tracked, file.size, finalContentType)
        } else {
          const buf = Buffer.from(await file.arrayBuffer())
          handle.recordBytes(buf.byteLength)
          await s3Service.putObject(bucket, key, buf, file.size, finalContentType)
          handle.finish('completed')
        }
      } else if (c.req.raw.body) {
        const tracked = wrapReadableStreamWithTracker(c.req.raw.body, handle)
        await s3Service.putObject(bucket, key, tracked, contentLength, finalContentType)
      } else {
        const body = await c.req.arrayBuffer()
        handle.recordBytes(body.byteLength)
        await s3Service.putObject(bucket, key, body, contentLength, finalContentType)
        handle.finish('completed')
      }
    } catch (err) {
      handle.finish('failed', err instanceof Error ? err.message : 'Upload failed')
      throw err
    }

    return c.json({ success: true })
  },
)

const route = new Hono<{ Variables: { user: User } }>()
  .get('/teams/:teamId/upload/tasks', zValidator('query', paginationParamsSchema), async (c) => {
    const teamId = c.req.param('teamId')
    const user = c.get('user')
    const params = c.req.valid('query')

    await authzService.hasPermission({
      user,
      permission: Permission.Read,
      type: ResourceType.Team,
      id: teamId,
    })

    const tasks = await uploadService.listUploadTasks(user.id, params)
    return c.json(tasks)
  })
  .post(
    '/teams/:teamId/upload/tasks',
    zValidator('json', createUploadTaskRequestSchema),
    async (c) => {
      const user = c.get('user')
      const req = c.req.valid('json')

      await authzService.hasPermission({
        user,
        permission: Permission.Edit,
        type: ResourceType.Asset,
        id: req.parentId,
      })

      try {
        return c.json(await uploadService.createUploadTask(user.id, req), 200)
      } catch (error) {
        if (error instanceof UploadSizeError) {
          return c.json(
            { code: 'FILE_TOO_LARGE' as const, maxSize: error.maxSize, files: error.files },
            413,
          )
        }
        throw error
      }
    },
  )
  .patch(
    '/teams/:teamId/upload/tasks/:taskId',
    zValidator('json', confirmFileUploadRequestSchema),
    async (c) => {
      const teamId = c.req.param('teamId')
      const taskId = c.req.param('taskId')
      const user = c.get('user')
      const req = c.req.valid('json')

      await authzService.hasPermission({
        user,
        permission: Permission.Edit,
        type: ResourceType.Asset,
        id: req.fileId,
      })

      await uploadService.confirmFileUpload(user.id, taskId, req)

      if (!req.errorMessage) {
        const context = await assetService.getAssetContext(req.fileId)

        await notificationService.create({
          type: NotificationType.successful_file_uploaded,
          teamId: teamId,
          projectId: context.projectId,
          creatorId: user.id,
          assetId: req.fileId,
          taskId: taskId,
        })

        await auditLogService.logAction({
          action: AuditAction.file_create,
          teamId: teamId,
          userId: user.id,
          projectId: context.projectId,
          itemId: req.fileId,
        })
      }

      return c.json({ success: true })
    },
  )
  .post('/teams/:teamId/upload/sign', zValidator('json', s3SignRequestSchema), async (c) => {
    const teamId = c.req.param('teamId')
    const user = c.get('user')
    const req = c.req.valid('json')

    await authzService.hasPermission({
      user,
      permission: Permission.Edit,
      type: ResourceType.Asset,
      id: req.fileId,
    })

    const resp = await uploadService.signS3Upload(teamId, user.id, req)
    return c.json(resp)
  })
  .post(
    '/teams/:teamId/upload/tasks/:taskId/abort',
    zValidator('json', abortUploadRequestSchema),
    async (c) => {
      const teamId = c.req.param('teamId')
      const taskId = c.req.param('taskId')
      const user = c.get('user')
      const req = c.req.valid('json')

      await authzService.hasPermission({
        user,
        permission: Permission.Edit,
        type: ResourceType.Asset,
        id: req.fileId,
      })

      const resp = await uploadService.abortUpload(teamId, user.id, taskId, req)
      return c.json(resp)
    },
  )
  .post('/teams/:teamId/upload/tasks/:taskId/cancel', async (c) => {
    const teamId = c.req.param('teamId')
    const taskId = c.req.param('taskId')
    const user = c.get('user')

    await authzService.hasPermission({
      user,
      permission: Permission.Edit,
      type: ResourceType.Team,
      id: teamId,
    })

    const resp = await uploadService.cancelUploadTask(teamId, user.id, taskId)
    return c.json(resp)
  })

export default route
