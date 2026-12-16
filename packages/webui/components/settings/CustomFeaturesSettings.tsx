import { useMemo, useState } from 'react'
import { Badge } from '@/ui/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/ui/components/ui/card'
import { Input } from '@/ui/components/ui/input'
import { APP_VERSION } from '@/ui/version'
import { ExternalLink, GitBranch, Search } from 'lucide-react'

export interface CustomFeatureEntry {
  id: string
  name: string
  category:
    | 'Dashboard'
    | 'Shares & Downloads'
    | 'File Viewer'
    | 'Media & Transcoding'
    | 'Mobile & UI'
    | 'UI & Theme'
  status: 'active' | 'wip'
  summary: string
  commitsOrSource: string[]
  areas: string[]
}

export const CUSTOM_FEATURES: CustomFeatureEntry[] = [
  {
    id: 'live-activity-dashboard',
    name: 'Live Activity Dashboard',
    category: 'Dashboard',
    status: 'wip',
    summary:
      'Real-time monitoring of active uploads, downloads, media streams, and transfer speeds on the Team Dashboard.',
    commitsOrSource: ['Uncommitted on feat/live-activity-dashboard'],
    areas: [
      'packages/core/src/live-activity/',
      'packages/dtos/src/liveActivity.ts',
      'packages/api/src/s3.ts',
      'packages/api/src/upload.ts',
      'packages/api/src/zip-download.ts',
      'packages/webui/components/dashboard/LiveActivityDashboard.tsx',
    ],
  },
  {
    id: 'recursive-folder-zip-downloads',
    name: 'Recursive Folder Downloads & ZIP Streaming',
    category: 'Shares & Downloads',
    status: 'active',
    summary:
      'Adds recursive folder downloading, streaming ZIP archive generation, and a Download All button on shares and folders.',
    commitsOrSource: ['7448f1ed', '1f8d4311'],
    areas: ['packages/api/src/zip-download.ts', 'packages/webui/'],
  },
  {
    id: 'download-modal-redesign',
    name: 'Redesigned Download Modal',
    category: 'Shares & Downloads',
    status: 'active',
    summary:
      'Replaces the old download dialog with clean option cards and removes the duplicate download button.',
    commitsOrSource: ['1f8d4311'],
    areas: ['packages/webui/'],
  },
  {
    id: 'share-reveal-and-navigation',
    name: 'Share Link Navigation & Reveal in Project',
    category: 'Shares & Downloads',
    status: 'active',
    summary:
      'Adds a "Reveal in Project" action and file viewer opening for shared assets, puts share links in the main rail, and hyperlinks share links in activity.',
    commitsOrSource: ['5dde0932', '3879751f'],
    areas: ['packages/webui/'],
  },
  {
    id: 'file-activity-timeline',
    name: 'File Activity Timeline & Event Tracking',
    category: 'File Viewer',
    status: 'active',
    summary:
      'Tracks and displays per-file activity events (views, downloads, shares, and updates) inside the file viewer sidebar.',
    commitsOrSource: ['878755b0', 'fb182086'],
    areas: [
      'packages/webui/components/file-activity-timeline.tsx',
      'packages/webui/components/file-viewer-right-sidebar.tsx',
      'packages/webui/components/file-viewer/mobile-file-bottom-sheet.tsx',
    ],
  },
  {
    id: 'file-viewer-folder-tree',
    name: 'Full Project Folder Tree in File Viewer',
    category: 'File Viewer',
    status: 'active',
    summary:
      'Replaces the basic file carousel with a resizable left sidebar containing an expandable project folder and file tree.',
    commitsOrSource: ['e37a1564'],
    areas: ['packages/webui/routes/projects/$projectId/files/$fileId.lazy.tsx'],
  },
  {
    id: 'transcode-status-autorefresh',
    name: 'Transcoding Status Indicator & Auto-Refresh',
    category: 'Media & Transcoding',
    status: 'active',
    summary:
      'Displays a transcoding-in-progress indicator and automatically refreshes when media processing completes.',
    commitsOrSource: ['8b44f3b5'],
    areas: ['packages/webui/components/viewers/video/compare-video-pane.tsx'],
  },
  {
    id: 'mac-studio-hardware-transcode',
    name: 'Mac Studio Hardware Transcode Worker & Status Scripts',
    category: 'Media & Transcoding',
    status: 'active',
    summary:
      'Adds hardware transcode worker support for Mac Studio along with worker monitoring and status scripts.',
    commitsOrSource: ['e57a96a7'],
    areas: ['packages/transcode/', 'apps/transcode/'],
  },
  {
    id: 'mobile-list-view-and-file-size',
    name: 'Mobile List View Toggle & File Size Display',
    category: 'Mobile & UI',
    status: 'active',
    summary:
      'Adds a list view toggle, mobile-friendly list layout, and populates file sizes in asset listings.',
    commitsOrSource: ['8829862f'],
    areas: ['packages/webui/'],
  },
  {
    id: 'instant-theme-toggle',
    name: 'Instant Light/Dark Mode & 1-Click Theme Toggle',
    category: 'UI & Theme',
    status: 'active',
    summary:
      'Enables live instant light/dark mode flipping, system theme reactivity, and 1-click theme toggle buttons.',
    commitsOrSource: ['d936fdb5'],
    areas: ['packages/webui/'],
  },
]

const CATEGORIES = [
  'All',
  'Dashboard',
  'Shares & Downloads',
  'File Viewer',
  'Media & Transcoding',
  'Mobile & UI',
  'UI & Theme',
] as const

export function CustomFeaturesSettings() {
  const [query, setQuery] = useState('')
  const [selectedCategory, setSelectedCategory] = useState<(typeof CATEGORIES)[number]>('All')

  const filteredFeatures = useMemo(() => {
    const q = query.trim().toLowerCase()
    return CUSTOM_FEATURES.filter((feature) => {
      if (selectedCategory !== 'All' && feature.category !== selectedCategory) {
        return false
      }
      if (!q) return true
      return (
        feature.name.toLowerCase().includes(q) ||
        feature.summary.toLowerCase().includes(q) ||
        feature.category.toLowerCase().includes(q) ||
        feature.areas.some((a) => a.toLowerCase().includes(q)) ||
        feature.commitsOrSource.some((c) => c.toLowerCase().includes(q))
      )
    })
  }, [query, selectedCategory])

  return (
    <div className="h-full overflow-y-auto space-y-6 pr-1">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <CardTitle className="flex items-center gap-2">
                <GitBranch className="w-5 h-5 text-primary" />
                Fork Customizations
              </CardTitle>
              <CardDescription>
                Features added on top of upstream Shumai. Review this list after upstream updates to
                retire custom code once an official equivalent ships.
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant="secondary">Upstream Base: v{APP_VERSION}</Badge>
              <Badge variant="outline">{CUSTOM_FEATURES.length} Custom Features</Badge>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter by feature, file path, or commit..."
                className="pl-9"
              />
            </div>
            <a
              href="https://github.com/shumaiOne/shumai/releases"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
            >
              Check Upstream Releases
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {CATEGORIES.map((category) => (
              <button
                key={category}
                type="button"
                onClick={() => setSelectedCategory(category)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                  selectedCategory === category
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-muted-foreground hover:text-foreground'
                }`}
              >
                {category}
              </button>
            ))}
          </div>
        </CardContent>
      </Card>

      <div className="space-y-3">
        {filteredFeatures.length === 0 ? (
          <Card>
            <CardContent className="py-8 text-center text-sm text-muted-foreground">
              No custom features match your filter.
            </CardContent>
          </Card>
        ) : (
          filteredFeatures.map((feature) => (
            <Card key={feature.id}>
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <CardTitle className="text-base">{feature.name}</CardTitle>
                    <CardDescription>{feature.summary}</CardDescription>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Badge variant="outline">{feature.category}</Badge>
                    <Badge variant={feature.status === 'wip' ? 'secondary' : 'default'}>
                      {feature.status === 'wip' ? 'In Progress' : 'Active'}
                    </Badge>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="pt-0 space-y-2 text-xs text-muted-foreground">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium text-foreground/80">Commits / Source:</span>
                  {feature.commitsOrSource.map((item) => (
                    <code
                      key={item}
                      className="px-1.5 py-0.5 rounded bg-muted font-mono text-[11px] text-foreground"
                    >
                      {item}
                    </code>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium text-foreground/80">Key Files:</span>
                  {feature.areas.map((area) => (
                    <code key={area} className="px-1.5 py-0.5 rounded bg-muted font-mono text-[11px]">
                      {area}
                    </code>
                  ))}
                </div>
              </CardContent>
            </Card>
          ))
        )}
      </div>
    </div>
  )
}
