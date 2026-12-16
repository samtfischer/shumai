// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { LiveActivityDashboard } from './LiveActivityDashboard'
import type { LiveActivitySnapshotResponse } from '@shumai/dtos'

const mockGetLiveActivity = vi.fn()

vi.mock('@/ui/api/client', () => ({
  client: {
    api: {
      teams: {
        ':teamId': {
          'live-activity': {
            $get: () => mockGetLiveActivity(),
          },
        },
      },
    },
  },
}))

const mockSnapshot: LiveActivitySnapshotResponse = {
  timestamp: '2026-12-01T17:00:00.000Z',
  summary: {
    activeStreams: 1,
    activeUploads: 1,
    activeDownloads: 1,
    activeTranscodes: 1,
    activeTransfers: 0,
    inboundBytesPerSec: 5_000_000,
    outboundBytesPerSec: 18_000_000,
    totalActiveBytesPerSec: 23_000_000,
    systemNetRxBytesPerSec: 6_000_000,
    systemNetTxBytesPerSec: 19_000_000,
    systemNetInterface: 'eno1',
  },
  active: [
    {
      id: 'act-stream-1',
      kind: 'stream',
      status: 'active',
      direction: 'outbound',
      label: 'Feature_Film_Reel.mov',
      detail: 'HLS · 1080p',
      assetId: 'asset-1',
      projectId: 'proj-1',
      projectName: 'Feature Film',
      userId: null,
      userName: null,
      clientIp: '32.221.205.32',
      bytesTransferred: 120_000_000,
      totalBytes: 240_000_000,
      speedBytesPerSec: 12_000_000,
      progressPercent: 50,
      startedAt: '2026-12-01T16:59:50.000Z',
      updatedAt: '2026-12-01T17:00:00.000Z',
      completedAt: null,
    },
    {
      id: 'act-download-1',
      kind: 'download',
      status: 'active',
      direction: 'outbound',
      label: 'Deliverables.zip',
      detail: 'ZIP (4 files)',
      assetId: 'asset-2',
      projectId: 'proj-1',
      projectName: 'Feature Film',
      userId: 'user-1',
      userName: 'Sam',
      clientIp: '32.221.205.32',
      bytesTransferred: 50_000_000,
      totalBytes: 100_000_000,
      speedBytesPerSec: 6_000_000,
      progressPercent: 50,
      startedAt: '2026-12-01T16:59:52.000Z',
      updatedAt: '2026-12-01T17:00:00.000Z',
      completedAt: null,
    },
    {
      id: 'act-upload-1',
      kind: 'upload',
      status: 'active',
      direction: 'inbound',
      label: 'Grade_v4.mov',
      detail: 'video/quicktime',
      assetId: 'asset-3',
      projectId: 'proj-2',
      projectName: 'Commercial',
      userId: 'user-1',
      userName: 'Sam',
      clientIp: '10.242.77.46',
      bytesTransferred: 25_000_000,
      totalBytes: 100_000_000,
      speedBytesPerSec: 5_000_000,
      progressPercent: 25,
      startedAt: '2026-12-01T16:59:55.000Z',
      updatedAt: '2026-12-01T17:00:00.000Z',
      completedAt: null,
    },
    {
      id: 'act-transcode-1',
      kind: 'transcode',
      status: 'active',
      direction: 'internal',
      label: 'Raw_Clip.braw',
      detail: 'transcode_video',
      assetId: 'asset-4',
      projectId: 'proj-2',
      projectName: 'Commercial',
      userId: null,
      userName: null,
      clientIp: null,
      bytesTransferred: 0,
      totalBytes: 500_000_000,
      speedBytesPerSec: 0,
      progressPercent: 60,
      startedAt: '2026-12-01T16:59:00.000Z',
      updatedAt: '2026-12-01T17:00:00.000Z',
      completedAt: null,
    },
  ],
  recent: [
    {
      id: 'rec-transfer-1',
      kind: 'transfer',
      status: 'completed',
      direction: 'internal',
      label: 'Archive_Clip.mov',
      detail: 'archive_asset',
      assetId: 'asset-5',
      projectId: 'proj-1',
      projectName: 'Feature Film',
      userId: null,
      userName: null,
      clientIp: null,
      bytesTransferred: 300_000_000,
      totalBytes: 300_000_000,
      speedBytesPerSec: 0,
      progressPercent: 100,
      startedAt: '2026-12-01T16:55:00.000Z',
      updatedAt: '2026-12-01T16:57:00.000Z',
      completedAt: '2026-12-01T16:57:00.000Z',
    },
  ],
}

const createWrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  })
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
}

describe('LiveActivityDashboard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetLiveActivity.mockResolvedValue({
      ok: true,
      json: async () => mockSnapshot,
    })
  })

  afterEach(() => {
    cleanup()
  })

  it('renders live summary metrics, active items, and recent items', async () => {
    render(<LiveActivityDashboard teamId="team-1" />, { wrapper: createWrapper() })

    await waitFor(() => {
      expect(screen.getByText('Feature_Film_Reel.mov')).toBeTruthy()
    })

    expect(screen.getByText('Deliverables.zip')).toBeTruthy()
    expect(screen.getByText('Grade_v4.mov')).toBeTruthy()
    expect(screen.getByText('Raw_Clip.braw')).toBeTruthy()
    expect(screen.getByText('Archive_Clip.mov')).toBeTruthy()
    expect(screen.getByText(/eno1/)).toBeTruthy()
  })

  it('filters active and recent rows by activity kind', async () => {
    render(<LiveActivityDashboard teamId="team-1" />, { wrapper: createWrapper() })

    await waitFor(() => {
      expect(screen.getByText('Feature_Film_Reel.mov')).toBeTruthy()
    })

    const buttons = screen.getAllByRole('button')
    const streamsFilter = buttons.find((btn) => btn.textContent?.includes('Streams'))
    expect(streamsFilter).toBeTruthy()
    fireEvent.click(streamsFilter!)

    expect(screen.getByText('Feature_Film_Reel.mov')).toBeTruthy()
    expect(screen.queryByText('Deliverables.zip')).toBeNull()
    expect(screen.queryByText('Grade_v4.mov')).toBeNull()
    expect(screen.queryByText('Raw_Clip.braw')).toBeNull()
  })
})
