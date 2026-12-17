import { cn } from 'cn'
import { formatDuration } from '#/lib/format'
import type { BuilderLesson } from './builder-data'
import type { LessonUploadState } from './uploads'

export function LessonStatus({
  lesson,
  upload,
}: {
  lesson: Pick<BuilderLesson, 'videoStatus' | 'encodeProgress' | 'durationSeconds'>
  upload?: LessonUploadState
}) {
  if (upload && (upload.status === 'starting' || upload.status === 'uploading')) {
    return <Bar tone="accent" value={upload.progress} label={`Uploading ${upload.progress}%`} />
  }
  if (upload?.status === 'error') {
    return <span className="text-[13px] font-medium text-danger">Upload failed</span>
  }
  switch (lesson.videoStatus) {
    case 'ready':
      return (
        <span className="text-[13px] font-medium whitespace-nowrap text-success">
          {lesson.durationSeconds ? `Ready · ${formatDuration(lesson.durationSeconds)}` : 'Ready'}
        </span>
      )
    case 'processing':
      return <Bar tone="warning" value={lesson.encodeProgress} label={`Encoding ${lesson.encodeProgress}%`} />
    case 'uploading':
      return upload?.status === 'done' ? (
        <Bar tone="warning" value={0} label="Encoding 0%" />
      ) : (
        <span className="text-[13px] whitespace-nowrap text-muted-foreground">Upload not finished</span>
      )
    case 'failed':
      return <span className="text-[13px] font-medium whitespace-nowrap text-danger">Encoding failed</span>
    default:
      return <span className="text-[13px] whitespace-nowrap text-muted-foreground">No video yet</span>
  }
}

function Bar({ tone, value, label }: { tone: 'accent' | 'warning'; value: number; label: string }) {
  const pct = Math.max(0, Math.min(100, Math.round(value)))

  return (
    <span
      className={cn(
        'flex items-center gap-2 text-[13px] font-medium whitespace-nowrap',
        tone === 'accent' ? 'text-accent-foreground' : 'text-warning',
      )}
    >
      <span
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className={cn(
          'block h-1.5 w-[72px] overflow-hidden rounded-[3px]',
          tone === 'accent' ? 'bg-line' : 'bg-warning-line',
        )}
      >
        <span
          className={cn('block h-1.5 transition-[width]', tone === 'accent' ? 'bg-accent-strong' : 'bg-[#C98A00]')}
          style={{ width: `${pct}%` }}
        />
      </span>
      <span aria-hidden="true">{label}</span>
    </span>
  )
}

export function FreePreviewPill() {
  return (
    <span className="rounded-[6px] bg-accent px-2 py-[3px] text-xs leading-none font-semibold whitespace-nowrap text-accent-foreground">
      Free preview
    </span>
  )
}
