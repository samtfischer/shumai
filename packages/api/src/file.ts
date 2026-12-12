import { prisma } from '@shumai/db'
import { zValidator } from '@hono/zod-validator'
import { assetService } from '@shumai/core/src/asset/asset'
import { projectService } from '@shumai/core/src/project/project'
import { authzService, Permission, ResourceType } from '@shumai/core/src/authz/authz'
import { commentService } from '@shumai/core/src/comment/comment'
import { commentFrameService } from '@shumai/core/src/comment/comment-frame'
import { s3Service } from '@shumai/core/src/s3/s3'
import { getAvatarUrl } from '@shumai/core/src/user/avatar'
import { streamFilesAsZipResponse } from './zip-download'
import type { Prisma } from '@shumai/db'
import { auditLogService } from '@shumai/core/src/auditLog/auditLog'
import {
  archiveAssetsOp,
  renameAssetOp,
  resolveCommentOp,
  restoreArchivedAssetsOp,
  runOperation,
  updateAssetMetadataOp,
} from '@shumai/core/src/operations'
import {
  archiveAssetsRequestSchema,
  createCommentRequestSchema,
  updateCommentRequestSchema,
  deleteFilesRequestSchema,
  batchGetFilesRequestSchema,
  listAssetCommentsQuerySchema,
  restoreArchivedAssetsRequestSchema,
  restoreFilesRequestSchema,
  updateAssetMetadataRequestSchema,
  updateAssetOrderRequestSchema,
  updateFileRequestSchema,
  uploadFileRequestSchema,
  getDownloadLinksRequestSchema,
  getStoragePathsRequestSchema,
  completeCommentRequestSchema,
  commentFrameQuerySchema,
  exportCommentsRequestSchema,
  addCommentReactionRequestSchema,
  removeCommentReactionRequestSchema,
  hlsPlaylistQuerySchema,
  AuditAction,
} from '@shumai/dtos'
import { transcodeService, buildContentDisposition } from '@shumai/core'
import fs from 'fs'
import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import os from 'os'
import path from 'path'
import { ulid } from 'ulid'
import { z } from 'zod'

type User = Prisma.UserGetPayload<Record<string, never>>

const route = new Hono<{ Variables: { user: User } }>()
  .post('/files/batch', zValidator('json', batchGetFilesRequestSchema), async (c) => {
    const user = c.get('user')
    const req = c.req.valid('json')

    if (req.ids.length === 0) {
      return c.json([])
    }

    const accessibleIds: string[] = []
    await Promise.all(
      req.ids.map(async (id) => {
        try {
          await authzService.hasPermission({
            user,
            permission: Permission.Read,
            type: ResourceType.Asset,
            id,
          })
          accessibleIds.push(id)
        } catch {
          // Permissive: silently ignore missing or unauthorized IDs
        }
      }),
    )

    if (accessibleIds.length === 0) {
      return c.json([])
    }

    const accessibleSet = new Set(accessibleIds)
    const orderedAccessibleIds = req.ids.filter((id) => accessibleSet.has(id))
    const assets = await assetService.listAssetsByIds(orderedAccessibleIds)
    return c.json(assets)
  })
  .get('/files/:fileId', async (c) => {
    const fileId = c.req.param('fileId')
    const user = c.get('user')

    await authzService.hasPermission({
      user,
      permission: Permission.Read,
      type: ResourceType.Asset,
      id: fileId,
    })

    const asset = await assetService.getAsset({ assetId: fileId })
    return c.json(asset)
  })
  .patch('/files/:fileId/order', zValidator('json', updateAssetOrderRequestSchema), async (c) => {
    const fileId = c.req.param('fileId')
    const user = c.get('user')
    const req = c.req.valid('json')

    await authzService.hasPermission({
      user,
      permission: Permission.Edit,
      type: ResourceType.Asset,
      id: fileId,
    })

    const updated = await assetService.updateAssetOrder(fileId, req)
    return c.json(updated)
  })
  .put('/files/:fileId', zValidator('json', updateFileRequestSchema), async (c) => {
    const req = c.req.valid('json')
    const file = await runOperation(
      renameAssetOp,
      { userId: c.get('user').id, via: 'api' },
      { assetId: c.req.param('fileId'), name: req.name },
    )
    return c.json(file)
  })
  .delete('/files', zValidator('json', deleteFilesRequestSchema), async (c) => {
    const user = c.get('user')
    const req = c.req.valid('json')

    for (const id of req.ids) {
      await authzService.hasPermission({
        user,
        permission: Permission.Edit,
        type: ResourceType.Asset,
        id,
      })
    }

    const contexts = await Promise.all(req.ids.map((id) => assetService.getAssetContext(id)))

    await assetService.deleteAssets(req.ids)

    for (let i = 0; i < req.ids.length; i++) {
      const ctx = contexts[i]
      await auditLogService.logAction({
        action: AuditAction.file_delete,
        teamId: ctx.teamId,
        userId: user.id,
        projectId: ctx.projectId,
        itemId: req.ids[i],
      })
    }

    return c.body(null, 204)
  })
  .patch(
    '/files/:fileId/metadata',
    zValidator('json', z.array(updateAssetMetadataRequestSchema)),
    async (c) => {
      const req = c.req.valid('json')
      if (req.length === 0) return c.json('')
      try {
        await runOperation(
          updateAssetMetadataOp,
          { userId: c.get('user').id, via: 'api' },
          {
            assetId: c.req.param('fileId'),
            values: Object.fromEntries(req.map((m) => [m.key, m.value])),
          },
        )
      } catch (err) {
        if (err instanceof HTTPException && err.status === 422) {
          return c.json({ error: err.message }, 422)
        }
        throw err
      }
      return c.json('')
    },
  )
  .post(
    '/files/:fileId/comments',
    zValidator('json', createCommentRequestSchema.omit({ assetId: true, userId: true })),
    async (c) => {
      const fileId = c.req.param('fileId')
      const user = c.get('user')
      const req = c.req.valid('json')

      await authzService.hasPermission({
        user,
        permission: Permission.Read,
        type: ResourceType.Asset,
        id: fileId,
      })

      // The web app can attach markup and files, which the create_comment Operation doesn't
      // expose; both post through the same service, so notifications are the same.
      const comment = await commentService.postComment({
        assetId: fileId,
        userId: user.id,
        replyToId: req.replyToId,
        message: req.message,
        annotations: req.annotations,
        second: req.second,
        attachmentIds: req.attachmentIds,
        isInternal: req.isInternal,
      })

      const context = await assetService.getAssetContext(fileId)
      await auditLogService.logAction({
        action: AuditAction.comment_create,
        teamId: context.teamId,
        userId: user.id,
        projectId: context.projectId,
        itemId: comment.id,
      })

      return c.json(comment, 201)
    },
  )
  .get('/files/:fileId/comments', zValidator('query', listAssetCommentsQuerySchema), async (c) => {
    const fileId = c.req.param('fileId')
    const user = c.get('user')
    const req = c.req.valid('query')

    await authzService.hasPermission({
      user,
      permission: Permission.Read,
      type: ResourceType.Asset,
      id: fileId,
    })

    const comments = await assetService.listComments(fileId, req, user.id)
    return c.json(comments)
  })
  .get('/files/:fileId/comments/timeline', async (c) => {
    const fileId = c.req.param('fileId')
    await authzService.hasPermission({
      user: c.get('user'),
      permission: Permission.Read,
      type: ResourceType.Asset,
      id: fileId,
    })
    return c.json(await assetService.listCommentTimeline(fileId))
  })
  .get('/files/:fileId/comments/threads/:threadId', async (c) => {
    const { fileId, threadId } = c.req.param()
    const user = c.get('user')
    await authzService.hasPermission({
      user,
      permission: Permission.Read,
      type: ResourceType.Asset,
      id: fileId,
    })
    return c.json(await assetService.getCommentThread(fileId, threadId, user.id))
  })
  .post(
    '/files/:fileId/comments/export',
    zValidator('json', exportCommentsRequestSchema),
    async (c) => {
      const fileId = c.req.param('fileId')
      const user = c.get('user')
      const { format, timeZone } = c.req.valid('json')

      await authzService.hasPermission({
        user,
        permission: Permission.Read,
        type: ResourceType.Asset,
        id: fileId,
      })

      const result = await assetService.exportComments(fileId, format, { timeZone })

      c.header('Content-Type', result.mimeType)
      c.header('Content-Disposition', buildContentDisposition(result.filename))
      return c.body(result.content)
    },
  )
  .get('/files/:fileId/comments/print', async (c) => {
    const fileId = c.req.param('fileId')
    const user = c.get('user')

    await authzService.hasPermission({
      user,
      permission: Permission.Read,
      type: ResourceType.Asset,
      id: fileId,
    })

    const [asset, projectName, comments] = await Promise.all([
      assetService.getAsset({ assetId: fileId }),
      assetService.getProjectNameForAsset(fileId),
      assetService.listAllComments(fileId, user.id),
    ])

    const folderNames = (asset.ancestorFolders ?? [])
      .slice()
      .reverse()
      .map((f) => f.name)
      .filter((name): name is string => Boolean(name))
    const breadcrumbs = projectName ? [projectName, ...folderNames] : folderNames

    return c.json({
      asset,
      breadcrumbs,
      comments,
    })
  })
  .get('/files/:fileId/comments/frame', zValidator('query', commentFrameQuerySchema), async (c) => {
    const fileId = c.req.param('fileId')
    const user = c.get('user')
    const { second, width } = c.req.valid('query')

    await authzService.hasPermission({
      user,
      permission: Permission.Read,
      type: ResourceType.Asset,
      id: fileId,
    })

    const result = await commentFrameService.extractFrame({
      assetId: fileId,
      second,
      width,
      signal: c.req.raw.signal,
    })

    return c.body(new Uint8Array(result.buffer), 200, {
      'Content-Type': result.mimeType,
      'Cache-Control': 'private, max-age=300',
    })
  })
  .post(
    '/comments/:commentId/reactions',
    zValidator('json', addCommentReactionRequestSchema),
    async (c) => {
      const commentId = c.req.param('commentId')
      const user = c.get('user')
      const req = c.req.valid('json')

      await authzService.hasPermission({
        user,
        permission: Permission.Read,
        type: ResourceType.Comment,
        id: commentId,
      })

      await assetService.addCommentReaction(commentId, user.id, req.code)

      return c.json({ success: true })
    },
  )
  .delete(
    '/comments/:commentId/reactions',
    zValidator('json', removeCommentReactionRequestSchema),
    async (c) => {
      const commentId = c.req.param('commentId')
      const user = c.get('user')
      const req = c.req.valid('json')

      await authzService.hasPermission({
        user,
        permission: Permission.Read,
        type: ResourceType.Comment,
        id: commentId,
      })

      await assetService.removeCommentReaction(commentId, user.id, req.code)

      return c.json({ success: true })
    },
  )
  .post(
    '/comments/:commentId/complete',
    zValidator('json', completeCommentRequestSchema),
    async (c) => {
      const commentId = c.req.param('commentId')
      const user = c.get('user')
      const req = c.req.valid('json')

      await runOperation(
        resolveCommentOp,
        { userId: user.id, via: 'api' },
        { commentId, reopen: !req.isCompleted },
      )
      // The web app shows the whole comment, so respond with it rather than the summary.
      return c.json(await assetService.getComment(commentId, user.id))
    },
  )
  .patch('/comments/:commentId', zValidator('json', updateCommentRequestSchema), async (c) => {
    const commentId = c.req.param('commentId')
    const user = c.get('user')
    const req = c.req.valid('json')

    await authzService.hasPermission({
      user,
      permission: Permission.Read,
      type: ResourceType.Comment,
      id: commentId,
    })

    const updated = await assetService.updateComment({
      commentId,
      userId: user.id,
      message: req.message,
      isInternal: req.isInternal,
      second: req.second,
      attachmentIds: req.attachmentIds,
    })

    const context = await assetService.getAssetContext(updated.assetId)
    await auditLogService.logAction({
      action: AuditAction.comment_update,
      teamId: context.teamId,
      userId: user.id,
      projectId: context.projectId,
      itemId: commentId,
    })

    return c.json(updated)
  })
  .delete('/comments/:commentId', async (c) => {
    const commentId = c.req.param('commentId')
    const user = c.get('user')

    await authzService.hasPermission({
      user,
      permission: Permission.Read,
      type: ResourceType.Comment,
      id: commentId,
    })

    const commentData = await assetService.getComment(commentId).catch(() => null)

    await assetService.deleteComment({ commentId, userId: user.id })

    if (commentData?.assetId) {
      const context = await assetService.getAssetContext(commentData.assetId)
      await auditLogService.logAction({
        action: AuditAction.comment_delete,
        teamId: context.teamId,
        userId: user.id,
        projectId: context.projectId,
        itemId: commentId,
      })
    }

    return c.json({ success: true })
  })
  .post('/files/restore', zValidator('json', restoreFilesRequestSchema), async (c) => {
    const user = c.get('user')
    const req = c.req.valid('json')

    for (const id of req.ids) {
      await authzService.hasPermission({
        user,
        permission: Permission.Edit,
        type: ResourceType.Asset,
        id,
      })
    }

    await assetService.restoreAssets(req.ids)
    return c.body(null, 204)
  })
  .post('/files/archive', zValidator('json', archiveAssetsRequestSchema), async (c) => {
    const req = c.req.valid('json')
    const result = await runOperation(
      archiveAssetsOp,
      { userId: c.get('user').id, via: 'api' },
      { assetIds: req.ids },
    )
    return c.json(result)
  })
  .post(
    '/files/restore-archive',
    zValidator('json', restoreArchivedAssetsRequestSchema),
    async (c) => {
      const req = c.req.valid('json')
      const result = await runOperation(
        restoreArchivedAssetsOp,
        { userId: c.get('user').id, via: 'api' },
        { assetIds: req.ids },
      )
      return c.json(result)
    },
  )
  .post('/teams/:teamId/files', zValidator('form', uploadFileRequestSchema), async (c) => {
    const teamId = c.req.param('teamId')
    const user = c.get('user')
    const { file } = c.req.valid('form')

    await authzService.hasPermission({
      user,
      permission: Permission.Read,
      type: ResourceType.Team,
      id: teamId,
    })

    if (file.size > 30 * 1024 * 1024) {
      return c.json('file too large, max 30MB', 400)
    }

    let key = `files/${ulid()}`
    let buffer = Buffer.from(await file.arrayBuffer())
    let contentType = file.type

    if (
      file.type.startsWith('image/') &&
      !file.type.includes('svg') &&
      !file.type.includes('gif')
    ) {
      const tmpOut = path.join(os.tmpdir(), `transcode-${ulid()}.webp`)
      try {
        await transcodeService.transcodeImage(buffer, tmpOut, -1, 80, 540)
        buffer = fs.readFileSync(tmpOut)
        contentType = 'image/webp'
        key = `${key}.webp`
      } catch (err) {
        console.error('Failed to compress image:', err)
        // Fallback to original image if transcoding fails
      } finally {
        if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut)
      }
    }

    await s3Service.putObject(
      process.env.S3_BUCKET || 'shumai',
      key,
      buffer,
      buffer.length,
      contentType,
    )

    const url = await s3Service.presign(process.env.S3_BUCKET || 'shumai', key, 'GET')
    return c.json({ key, url })
  })
  .post('/files/download-links', zValidator('json', getDownloadLinksRequestSchema), async (c) => {
    const user = c.get('user')
    const req = c.req.valid('json')

    if (req.ids.length === 0) {
      return c.json({ files: [] })
    }

    // 1. Fetch project IDs from the service layer
    const projectIds = await assetService.getProjectIds(req.ids)

    if (projectIds.length === 0) {
      return c.json({ files: [] })
    }

    // 2. Validate same-project constraint
    if (projectIds.length !== 1) {
      return c.json({ error: 'All selected items must belong to the same project' }, 400)
    }

    const projectId = projectIds[0]

    // 3. Verify user has READ permission on this project
    await authzService.hasPermission({
      user,
      permission: Permission.Read,
      type: ResourceType.Project,
      id: projectId,
    })

    // 4. Generate download links
    const { files, skippedArchivedCount } = await assetService.getDownloadLinks(req.ids)
    return c.json({
      files,
      ...(skippedArchivedCount > 0 ? { skippedArchivedCount } : {}),
    })
  })
  .get(
    '/files/download-zip',
    zValidator(
      'query',
      z.object({
        ids: z.string(),
        name: z.string().optional(),
      }),
    ),
    async (c) => {
      const user = c.get('user')
      const query = c.req.valid('query')
      const ids = query.ids
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)

      if (ids.length === 0) {
        return c.text('No ids provided', 400)
      }

      const projectIds = await assetService.getProjectIds(ids)
      if (projectIds.length === 0) {
        return c.text('No assets found', 404)
      }

      if (projectIds.length !== 1) {
        return c.text('All selected items must belong to the same project', 400)
      }

      const projectId = projectIds[0]
      await authzService.hasPermission({
        user,
        permission: Permission.Read,
        type: ResourceType.Project,
        id: projectId,
      })

      const { files } = await assetService.getDownloadLinks(ids)
      if (files.length === 0) {
        return c.text('No files found to download', 404)
      }

      try {
        const teamId = await projectService.getProjectTeam(projectId)
        if (teamId) {
          for (const file of files) {
            await auditLogService.logAction({
              action: AuditAction.file_download,
              teamId,
              userId: user.id,
              projectId,
              itemId: file.id,
            })
          }
        }
      } catch {
        // Silently ignore audit logging errors
      }

      const zipBaseName = query.name || 'download'
      return streamFilesAsZipResponse(c, files, zipBaseName)
    },
  )
  .post('/files/storage-paths', zValidator('json', getStoragePathsRequestSchema), async (c) => {
    const user = c.get('user')
    const req = c.req.valid('json')

    if (req.ids.length === 0) {
      return c.json({ paths: [] })
    }

    const projectIds = await assetService.getProjectIds(req.ids)
    if (projectIds.length === 0) {
      return c.json({ paths: [] })
    }

    if (projectIds.length !== 1) {
      return c.json({ error: 'All selected items must belong to the same project' }, 400)
    }

    const projectId = projectIds[0]
    const teamId = await projectService.getProjectTeam(projectId)

    // Verify user has Admin (owner) permission on the team
    await authzService.hasPermission({
      user,
      permission: Permission.Admin,
      type: ResourceType.Team,
      id: teamId,
    })

    const result = await assetService.getStoragePaths(req.ids)
    return c.json(result)
  })
  .post(
    '/files/download-url',
    zValidator('json', z.object({ key: z.string().min(1), assetId: z.string().min(1) })),
    async (c) => {
      const user = c.get('user')
      const req = c.req.valid('json')
      const { key, assetId } = req

      // Validate key format
      if (!key.startsWith('files/')) {
        return c.json({ error: 'Invalid key' }, 400)
      }

      // Verify user has read access to the asset
      await authzService.hasPermission({
        user,
        permission: Permission.Read,
        type: ResourceType.Asset,
        id: assetId,
      })

      // Verify key belongs to the asset and generate download URL
      const url = await assetService.getDownloadUrl(assetId, key)

      try {
        const asset = await prisma.asset.findUnique({
          where: { id: assetId },
          select: { projectId: true, project: { select: { teamId: true } } },
        })
        if (asset?.project?.teamId) {
          await auditLogService.logAction({
            action: AuditAction.file_download,
            teamId: asset.project.teamId,
            userId: user.id,
            projectId: asset.projectId || undefined,
            itemId: assetId,
          })
        }
      } catch {
        // Silently ignore audit logging errors
      }

      return c.json({ url })
    },
  )
  .get('/files/:fileId/activities', async (c) => {
    const fileId = c.req.param('fileId')
    const user = c.get('user')

    await authzService.hasPermission({
      user,
      permission: Permission.Read,
      type: ResourceType.Asset,
      id: fileId,
    })

    const asset = await prisma.asset.findUnique({
      where: { id: fileId },
      select: { id: true, parentId: true, type: true, projectId: true },
    })

    if (!asset) {
      return c.json({ activities: [] })
    }

    const relatedItemIds = new Set<string>([fileId])

    // If this asset is a version inside a version stack, include the version stack ID and sibling versions
    if (asset.parentId) {
      const parentStack = await prisma.asset.findUnique({
        where: { id: asset.parentId },
        select: { id: true, type: true },
      })
      if (parentStack?.type === 'version_stack') {
        relatedItemIds.add(parentStack.id)
        const siblings = await prisma.asset.findMany({
          where: { parentId: parentStack.id, isDeleted: false },
          select: { id: true },
        })
        for (const s of siblings) relatedItemIds.add(s.id)
      }
    }

    // If this asset IS a version stack, include its children versions
    if (asset.type === 'version_stack') {
      const versions = await prisma.asset.findMany({
        where: { parentId: fileId, isDeleted: false },
        select: { id: true },
      })
      for (const v of versions) relatedItemIds.add(v.id)
    }

    // Include symlinks pointing to this asset or its versions (shares)
    const symlinks = await prisma.asset.findMany({
      where: {
        targetId: { in: Array.from(relatedItemIds) },
        type: 'symlink',
      },
      select: { id: true, parentId: true },
    })
    for (const s of symlinks) {
      relatedItemIds.add(s.id)
      if (s.parentId) relatedItemIds.add(s.parentId)
    }

    // Include any comments on these items
    const fileComments = await prisma.assetComment.findMany({
      where: { assetId: { in: Array.from(relatedItemIds) } },
      select: { id: true },
    })
    for (const c of fileComments) {
      relatedItemIds.add(c.id)
    }

    // Include any share links whose rootFolderId is in relatedItemIds
    const shareLinks = await prisma.shareLink.findMany({
      where: { rootFolderId: { in: Array.from(relatedItemIds) } },
      select: { id: true, name: true, projectId: true, rootFolderId: true },
    })
    for (const sl of shareLinks) {
      relatedItemIds.add(sl.id)
    }

    const logs = await prisma.auditLog.findMany({
      where: {
        itemId: { in: Array.from(relatedItemIds) },
      },
      include: {
        user: {
          select: { id: true, name: true, image: true, email: true },
        },
        agent: {
          include: { user: true },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    })

    const shareLinksById = new Map<string, { id: string; name: string; projectId?: string }>()
    const shareLinksByRootFolder = new Map<string, { id: string; name: string; projectId?: string }>()
    for (const sl of shareLinks) {
      const info = { id: sl.id, name: sl.name, projectId: sl.projectId }
      shareLinksById.set(sl.id, info)
      if (sl.rootFolderId) shareLinksByRootFolder.set(sl.rootFolderId, info)
    }

    const viaIds = logs.map((l) => l.via).filter(Boolean) as string[]
    if (viaIds.length > 0) {
      const extraShares = await prisma.shareLink.findMany({
        where: { id: { in: viaIds } },
        select: { id: true, name: true, projectId: true },
      })
      for (const es of extraShares) {
        shareLinksById.set(es.id, { id: es.id, name: es.name, projectId: es.projectId })
      }
    }

    const symlinkDetails = await prisma.asset.findMany({
      where: {
        targetId: { in: Array.from(relatedItemIds) },
        type: 'symlink',
      },
      select: { id: true, parentId: true, targetId: true, createdAt: true },
    })

    const shareLinkBySymlinkId = new Map<string, { id: string; name: string; projectId?: string }>()
    const shareLinksByTargetId = new Map<
      string,
      Array<{ id: string; name: string; projectId?: string; createdAt: Date }>
    >()
    for (const s of symlinkDetails) {
      if (s.parentId && shareLinksByRootFolder.has(s.parentId)) {
        const slInfo = shareLinksByRootFolder.get(s.parentId)!
        shareLinkBySymlinkId.set(s.id, slInfo)
        if (s.targetId) {
          const list = shareLinksByTargetId.get(s.targetId) || []
          list.push({ ...slInfo, createdAt: s.createdAt })
          shareLinksByTargetId.set(s.targetId, list)
        }
      }
    }

    const activities = await Promise.all(
      logs.map(async (log) => {
        let shareLink = null as { id: string; name: string; projectId?: string } | null
        if (['share_create', 'share_update', 'file_shared'].includes(log.action)) {
          if (log.via && shareLinksById.has(log.via)) {
            shareLink = shareLinksById.get(log.via)!
          } else if (log.itemId && shareLinksById.has(log.itemId)) {
            shareLink = shareLinksById.get(log.itemId)!
          } else if (log.itemId && shareLinksByRootFolder.has(log.itemId)) {
            shareLink = shareLinksByRootFolder.get(log.itemId)!
          } else if (log.itemId && shareLinkBySymlinkId.has(log.itemId)) {
            shareLink = shareLinkBySymlinkId.get(log.itemId)!
          } else if (log.itemId && shareLinksByTargetId.has(log.itemId)) {
            const candidates = shareLinksByTargetId.get(log.itemId)!
            if (candidates.length === 1) {
              shareLink = candidates[0]
            } else if (candidates.length > 1) {
              const logTime = log.createdAt.getTime()
              candidates.sort(
                (a, b) =>
                  Math.abs(a.createdAt.getTime() - logTime) -
                  Math.abs(b.createdAt.getTime() - logTime),
              )
              shareLink = candidates[0]
            }
          } else if (shareLinks.length === 1) {
            shareLink = {
              id: shareLinks[0].id,
              name: shareLinks[0].name,
              projectId: shareLinks[0].projectId,
            }
          }
        }

        const userImage = log.user?.image ? ((await getAvatarUrl(log.user.image)) ?? null) : null

        return {
          id: log.id,
          action: log.action,
          createdAt: log.createdAt.toISOString(),
          userId: log.userId,
          user: log.user ? { ...log.user, image: userImage } : null,
          agentId: log.agentId,
          agent: log.agent ? { id: log.agent.id, name: log.agent.user.name } : null,
          details: null as string | null,
          shareLink,
        }
      }),
    )

    // Include share link activities (views, downloads, comments from share links)
    const shareActivities = await prisma.shareActivity.findMany({
      where: {
        assetId: { in: Array.from(relatedItemIds) },
      },
      include: {
        shareLink: {
          select: { id: true, name: true, projectId: true },
        },
      },
      orderBy: { id: 'desc' },
      take: 100,
    })

    if (shareActivities.length > 0) {
      const shareUserIds = Array.from(
        new Set(shareActivities.map((sa) => sa.userId).filter((id): id is string => Boolean(id))),
      )
      const shareUsers =
        shareUserIds.length > 0
          ? await prisma.user.findMany({
              where: { id: { in: shareUserIds } },
              select: { id: true, name: true, image: true, email: true },
            })
          : []
      const shareUsersById = new Map(
        await Promise.all(
          shareUsers.map(
            async (u) =>
              [
                u.id,
                {
                  id: u.id,
                  name: u.name,
                  image: u.image ? ((await getAvatarUrl(u.image)) ?? null) : null,
                  email: u.email,
                },
              ] as const,
          ),
        ),
      )

      const kindToAction = (kind: string) => {
        switch (kind) {
          case 'asset_viewed':
          case 'share_viewed':
            return 'file_view'
          case 'asset_downloaded':
            return 'file_download'
          case 'comment_created':
            return 'comment_create'
          default:
            return kind
        }
      }

      for (const sa of shareActivities) {
        activities.push({
          id: `share-${sa.id}`,
          action: kindToAction(sa.kind),
          createdAt: sa.createdAt.toISOString(),
          userId: sa.userId,
          user: sa.userId ? (shareUsersById.get(sa.userId) ?? null) : null,
          agentId: null,
          agent: null,
          details: 'share',
          shareLink: sa.shareLink
            ? {
                id: sa.shareLink.id,
                name: sa.shareLink.name,
                projectId: sa.shareLink.projectId,
              }
            : null,
        })
      }
    }

    // Also include recent file views if not already in audit log
    const recentViews = await prisma.recentFileItem.findMany({
      where: {
        assetId: { in: Array.from(relatedItemIds) },
      },
      include: {
        user: {
          select: { id: true, name: true, image: true, email: true },
        },
      },
    })

    for (const rv of recentViews) {
      const hasSimilar = activities.some(
        (a) =>
          a.action === 'file_view' &&
          !a.shareLink &&
          a.userId === rv.userId &&
          Math.abs(new Date(a.createdAt).getTime() - rv.viewedAt.getTime()) < 300000,
      )
      if (!hasSimilar) {
        const rvImage = rv.user?.image ? ((await getAvatarUrl(rv.user.image)) ?? null) : null
        activities.push({
          id: `view-${rv.id}`,
          action: 'file_view',
          createdAt: rv.viewedAt.toISOString(),
          userId: rv.userId,
          user: rv.user ? { ...rv.user, image: rvImage } : null,
          agentId: null,
          agent: null,
          details: null,
          shareLink: null,
        })
      }
    }

    activities.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())

    return c.json({ activities })
  })
  .get('/files/:fileId/m3u8', async (c) => {
    const fileId = c.req.param('fileId')
    const user = c.get('user')

    await authzService.hasPermission({
      user,
      permission: Permission.Read,
      type: ResourceType.Asset,
      id: fileId,
    })

    const playlist = await assetService.getHlsMasterPlaylist({ assetId: fileId })
    c.header('Content-Type', 'application/vnd.apple.mpegurl')
    return c.body(playlist)
  })
  .get(
    '/files/:fileId/m3u8/master.m3u8',
    zValidator('query', hlsPlaylistQuerySchema),
    async (c) => {
      const fileId = c.req.param('fileId')
      const user = c.get('user')

      await authzService.hasPermission({
        user,
        permission: Permission.Read,
        type: ResourceType.Asset,
        id: fileId,
      })

      const playlist = await assetService.getHlsMasterPlaylist({
        assetId: fileId,
        ...c.req.valid('query'),
      })
      c.header('Content-Type', 'application/vnd.apple.mpegurl')
      return c.body(playlist)
    },
  )
  .get('/files/:fileId/m3u8/:resolution', async (c) => {
    const fileId = c.req.param('fileId')
    let resolution = c.req.param('resolution')
    if (resolution.endsWith('.m3u8')) {
      resolution = resolution.replace(/\.m3u8$/, '')
    }
    const user = c.get('user')

    await authzService.hasPermission({
      user,
      permission: Permission.Read,
      type: ResourceType.Asset,
      id: fileId,
    })

    const playlist = await assetService.getHlsVariantPlaylist({ assetId: fileId, resolution })
    c.header('Content-Type', 'application/vnd.apple.mpegurl')
    return c.body(playlist)
  })
  .get(
    '/files/:fileId/m3u8/:resolution/index.m3u8',
    zValidator('query', hlsPlaylistQuerySchema.pick({ codec: true })),
    async (c) => {
      const fileId = c.req.param('fileId')
      const resolution = c.req.param('resolution')
      const user = c.get('user')

      await authzService.hasPermission({
        user,
        permission: Permission.Read,
        type: ResourceType.Asset,
        id: fileId,
      })

      const playlist = await assetService.getHlsVariantPlaylist({
        assetId: fileId,
        resolution,
        ...c.req.valid('query'),
      })
      c.header('Content-Type', 'application/vnd.apple.mpegurl')
      return c.body(playlist)
    },
  )

export default route
