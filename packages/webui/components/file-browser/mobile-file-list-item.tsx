'use client'

import React, { useEffect, useRef, useState } from 'react'
import type { AssetInfo } from '@shumai/dtos'
import { Checkbox } from '@/ui/components/ui/checkbox'
import { Button } from '@/ui/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/ui/components/ui/dropdown-menu'
import { EditableText } from '@/ui/components/ui/editable-text'
import { Badge } from '@/ui/components/ui/badge'
import { cn } from '@/ui/lib/utils'
import { formatSize } from '@/ui/lib/format'
import { formatTimeAgo, getTrashDaysLeft } from '@/ui/lib/time'
import { formatTime } from '@/ui/components/viewers/video/utils'
import { handleCardClick } from '@/ui/lib/selection-utils'
import { selectFileNameWithoutExtension } from '@/ui/lib/rename-utils'
import { m } from '@/ui/paraglide/messages.js'
import { CopyDropdownMenuSub } from './copy-submenu'
import type { CopyKind } from './copy-options'
import {
  AlertCircle,
  Archive,
  Clock,
  Download,
  Edit,
  File,
  FileText,
  Folder,
  FolderOpen,
  History,
  Layers,
  Loader2,
  MoreHorizontal,
  Music,
  Trash2,
} from 'lucide-react'

export interface MobileFileListItemProps {
  item: AssetInfo
  isSelected?: boolean
  isChecked?: boolean
  isEditing?: boolean
  onSelect?: (item: AssetInfo, event: React.MouseEvent, meta?: { isCheckbox?: boolean }) => void
  onDoubleClick?: (item: AssetInfo) => void
  onRename?: (newName: string) => void
  onFinishEditing?: () => void
  onAction?: (action: string, item: AssetInfo) => void
  isRecentlyDeleted?: boolean
  isRecents?: boolean
  selectedCount?: number
  canEdit?: boolean
  archiveStorageEnabled?: boolean
  isShareView?: boolean
  isPublic?: boolean
  allowDownload?: boolean
  isTeamOwner?: boolean
  onCopy?: (kind: CopyKind, items: AssetInfo[]) => void
}

export function MobileFileListItem({
  item,
  isSelected = false,
  isChecked = false,
  isEditing = false,
  onSelect,
  onDoubleClick,
  onRename,
  onFinishEditing,
  onAction,
  isRecentlyDeleted = false,
  isRecents = false,
  selectedCount = 0,
  canEdit = true,
  archiveStorageEnabled = false,
  isShareView = false,
  isPublic = false,
  allowDownload = true,
  isTeamOwner = false,
  onCopy,
}: MobileFileListItemProps) {
  const [name, setName] = useState(item.name || '')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setName(item.name || '')
  }, [item.name])

  useEffect(() => {
    if (isEditing) {
      const timeoutId = setTimeout(() => {
        if (inputRef.current) {
          selectFileNameWithoutExtension(inputRef.current)
        }
      }, 150)
      return () => clearTimeout(timeoutId)
    }
  }, [isEditing])

  const handleRename = () => {
    if (name !== item.name && onRename) {
      onRename(name)
    }
    onFinishEditing?.()
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      handleRename()
    }
    if (e.key === 'Escape') {
      setName(item.name || '')
      onFinishEditing?.()
    }
  }

  const handleClick = (e: React.MouseEvent) => {
    if (onSelect && onDoubleClick) {
      handleCardClick({
        item,
        event: e,
        isPublic,
        selectedCount,
        isSelected,
        isChecked,
        onSelect,
        onDoubleClick,
      })
    }
  }

  const isFolder = item.type === 'folder'
  const isVideo = item.proxyType === 'video' || item.type === 'video'
  const isAudio = item.proxyType === 'audio' || item.type === 'audio'
  const isPdf = item.proxyType === 'pdf'
  const duration = item.media?.metadata?.duration
  const isProcessing =
    item.status === 'processing' ||
    item.status === 'transcoding' ||
    item.status === 'uploading'
  const isFailed = item.status === 'failed' || item.status === 'error'

  const subtitle = isFolder
    ? `${(item.fileCount || 0) === 1 ? m.n_items_singular({ count: item.fileCount || 0 }) : m.n_items_plural({ count: item.fileCount || 0 })}${
        item.sizeByte && item.sizeByte > 0 ? ` • ${formatSize(item.sizeByte)}` : ''
      }`
    : `${item.sizeByte && item.sizeByte > 0 ? formatSize(item.sizeByte) : '—'}${
        item.createdAt ? ` • ${formatTimeAgo(item.createdAt)}` : ''
      }`

  return (
    <div
      onClick={handleClick}
      onDoubleClick={isPublic ? undefined : () => onDoubleClick?.(item)}
      className={cn(
        'group flex items-center gap-3 px-3 py-2.5 rounded-lg border border-border bg-card transition-colors select-none cursor-pointer',
        (isSelected || isChecked) && 'bg-primary/10 border-primary/40',
      )}
    >
      {/* Checkbox */}
      <div className="shrink-0" onClick={(e) => e.stopPropagation()}>
        <Checkbox
          checked={isChecked}
          onClick={(e) => {
            e.stopPropagation()
            onSelect?.(item, e, { isCheckbox: true })
          }}
          className="h-4 w-4 rounded border-border data-[state=checked]:bg-primary data-[state=checked]:border-primary"
        />
      </div>

      {/* Thumbnail / Icon */}
      <div className="relative h-11 w-11 rounded-md bg-muted overflow-hidden flex items-center justify-center shrink-0 border border-border/50">
        {isFolder ? (
          <Folder className="h-5 w-5 text-primary" />
        ) : isProcessing ? (
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        ) : isFailed ? (
          <AlertCircle className="h-5 w-5 text-destructive" />
        ) : item.preview?.thumbnailUrl ? (
          <img
            src={item.preview.thumbnailUrl}
            alt=""
            className="h-full w-full object-cover"
          />
        ) : isAudio ? (
          <Music className="h-5 w-5 text-muted-foreground" />
        ) : isPdf ? (
          <FileText className="h-5 w-5 text-muted-foreground" />
        ) : (
          <File className="h-5 w-5 text-muted-foreground" />
        )}

        {/* Video duration badge */}
        {isVideo && typeof duration === 'number' && duration > 0 && (
          <span className="absolute bottom-0.5 right-0.5 rounded bg-black/75 px-1 py-0.2 text-[9px] font-medium text-white tabular-nums">
            {formatTime(duration)}
          </span>
        )}
      </div>

      {/* Name and Subtitle */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <EditableText
            ref={inputRef}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={handleRename}
            onKeyDown={handleKeyDown}
            disabled={!isEditing}
            className="h-auto p-0 text-sm font-medium text-foreground truncate !bg-transparent min-w-0 flex-1"
          />
          {item.versionStack && (
            <Badge variant="outline" className="px-1 py-0 text-[10px] shrink-0 font-mono">
              v
              {item.versionStack.versions.find((v) => v.id === item.id)?.version ??
                item.versionStack.versions.length}
            </Badge>
          )}
          {item.agent && (
            <span className="rounded bg-black/60 px-1 py-0.2 text-[9px] font-semibold text-white shrink-0">
              AI
            </span>
          )}
        </div>
        <p className="text-xs text-muted-foreground truncate mt-0.5">{subtitle}</p>
      </div>

      {/* Action Dropdown Menu */}
      {!isRecents && (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              size="icon-sm"
              variant="ghost"
              className="h-8 w-8 text-muted-foreground hover:text-foreground shrink-0 cursor-pointer"
              onClick={(e) => e.stopPropagation()}
            >
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            {isShareView ? (
              <>
                {allowDownload && (
                  <DropdownMenuItem
                    onClick={(e) => {
                      e.stopPropagation()
                      onAction?.('download', item)
                    }}
                  >
                    <Download className="mr-2 h-4 w-4" />
                    <span>{m.download()}</span>
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  onClick={(e) => {
                    e.stopPropagation()
                    onAction?.('reveal-in-project', item)
                  }}
                >
                  <FolderOpen className="mr-2 h-4 w-4" />
                  <span>{m.reveal_in_project()}</span>
                </DropdownMenuItem>
                {canEdit && (
                  <DropdownMenuItem
                    onClick={(e) => {
                      e.stopPropagation()
                      onAction?.('remove-from-share', item)
                    }}
                    className="text-destructive"
                  >
                    <Trash2 className="mr-2 h-4 w-4" />
                    <span>{m.remove_from_share()}</span>
                  </DropdownMenuItem>
                )}
              </>
            ) : isRecentlyDeleted ? (
              <DropdownMenuItem
                onClick={(e) => {
                  e.stopPropagation()
                  onAction?.('restore', item)
                }}
              >
                <History className="mr-2 h-4 w-4" />
                <span>{m.restore()}</span>
              </DropdownMenuItem>
            ) : (
              <>
                {canEdit && (!isChecked || selectedCount <= 1) && (
                  <DropdownMenuItem
                    onClick={(e) => {
                      e.stopPropagation()
                      onAction?.('rename', item)
                    }}
                  >
                    <Edit className="mr-2 h-4 w-4" />
                    <span>{m.rename()}</span>
                  </DropdownMenuItem>
                )}
                {canEdit && item.type === 'version_stack' && (
                  <DropdownMenuItem
                    onClick={(e) => {
                      e.stopPropagation()
                      onAction?.('manage-versions', item)
                    }}
                  >
                    <Layers className="mr-2 h-4 w-4" />
                    <span>{m.manage_versions()}</span>
                  </DropdownMenuItem>
                )}
                {allowDownload && (
                  <DropdownMenuItem
                    onClick={(e) => {
                      e.stopPropagation()
                      onAction?.('download', item)
                    }}
                  >
                    <Download className="mr-2 h-4 w-4" />
                    <span>{m.download()}</span>
                  </DropdownMenuItem>
                )}
                {onCopy && !isRecentlyDeleted && !isShareView && (
                  <CopyDropdownMenuSub
                    items={[item]}
                    context={{
                      isTeamOwner,
                      allowDownload,
                    }}
                    onCopy={onCopy}
                  />
                )}
                {canEdit && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onClick={(e) => {
                        e.stopPropagation()
                        onAction?.('delete', item)
                      }}
                      className="text-destructive"
                    >
                      <Trash2 className="mr-2 h-4 w-4" />
                      <span>{m['delete']()}</span>
                    </DropdownMenuItem>
                  </>
                )}
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
}
