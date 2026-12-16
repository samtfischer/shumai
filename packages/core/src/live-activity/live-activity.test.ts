import { beforeEach, describe, expect, it } from 'vitest'
import { prisma, TaskStatus, WorkflowTaskStatus, WorkflowTaskType } from '@shumai/db'
import { setupTestDbHooks } from '@shumai/db/test'
import { liveActivityService } from './live-activity'
import { liveActivityTracker } from './live-activity-tracker'

describe('LiveActivityService', () => {
  setupTestDbHooks()

  beforeEach(() => {
    liveActivityTracker.reset()
  })

  it('aggregates team-scoped streams, uploads, downloads, transcodes, and transfers', async () => {
    const user = await prisma.user.create({
      data: { name: 'Sam', email: 'sam-live@example.com' },
    })
    const team1 = await prisma.team.create({ data: { name: 'Team 1' } })
    const team2 = await prisma.team.create({ data: { name: 'Team 2' } })
    const project1 = await prisma.project.create({ data: { name: 'Proj 1', teamId: team1.id } })
    const project2 = await prisma.project.create({ data: { name: 'Proj 2', teamId: team2.id } })

    const asset1 = await prisma.asset.create({
      data: {
        name: 'hero_reel.mp4',
        type: 'file',
        sizeByte: 5000,
        status: 'uploaded',
        project: { connect: { id: project1.id } },
        storageKey: { create: { key: 'files/key-team1/hero_reel.mp4' } },
      },
    })

    const asset2 = await prisma.asset.create({
      data: {
        name: 'other_team.mp4',
        type: 'file',
        sizeByte: 3000,
        status: 'uploaded',
        project: { connect: { id: project2.id } },
        storageKey: { create: { key: 'files/key-team2/other_team.mp4' } },
      },
    })

    // Upload task in team 1
    await prisma.task.create({
      data: {
        type: 'upload',
        status: TaskStatus.uploading,
        name: '2 Items',
        total: 2,
        uploaded: 1,
        creatorId: user.id,
        assets: { connect: [{ id: asset1.id }] },
      },
    })

    // Transcode workflow task in team 1
    await prisma.workflowTask.create({
      data: {
        assetId: asset1.id,
        teamId: team1.id,
        projectId: project1.id,
        type: WorkflowTaskType.transcode_video,
        status: WorkflowTaskStatus.processing,
      },
    })

    // Archive transfer workflow task in team 1
    await prisma.workflowTask.create({
      data: {
        assetId: asset1.id,
        teamId: team1.id,
        projectId: project1.id,
        type: WorkflowTaskType.archive_asset,
        status: WorkflowTaskStatus.pending,
      },
    })

    // Transcode in team 2 (must be excluded)
    await prisma.workflowTask.create({
      data: {
        assetId: asset2.id,
        teamId: team2.id,
        projectId: project2.id,
        type: WorkflowTaskType.transcode_video,
        status: WorkflowTaskStatus.processing,
      },
    })

    // Live in-memory stream for team 1 (resolved via storageKey)
    const streamHandle = liveActivityTracker.startTransfer({
      kind: 'stream',
      direction: 'outbound',
      label: 'fallback.mp4',
      storageKey: 'files/key-team1/hero_reel.mp4',
      clientIp: '32.221.205.32',
      totalBytes: 5000,
    })
    streamHandle.recordBytes(2000)

    // Live in-memory stream for team 2 (must be excluded)
    const otherStream = liveActivityTracker.startTransfer({
      kind: 'stream',
      direction: 'outbound',
      label: 'other.mp4',
      storageKey: 'files/key-team2/other_team.mp4',
    })
    otherStream.recordBytes(1000)

    const snapshot = await liveActivityService.getSnapshot(team1.id)

    expect(snapshot.summary.activeStreams).toBe(1)
    expect(snapshot.summary.activeUploads).toBe(1)
    expect(snapshot.summary.activeTranscodes).toBe(1)
    expect(snapshot.summary.activeTransfers).toBe(1)
    expect(snapshot.summary.outboundBytesPerSec).toBeGreaterThan(0)

    const labels = snapshot.active.map((a) => a.label)
    expect(labels).toContain('hero_reel.mp4')
    expect(labels).toContain('2 Items')
    expect(labels).not.toContain('other_team.mp4')
  })
})
