import { useNavigate } from '@tanstack/react-router'
import { useState, type FormEvent } from 'react'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Field,
  Input,
} from '#/components/ui'
import { createCourseFn } from '#/server/courses/functions'

export function NewCourseDialog({ variant = 'primary' }: { variant?: 'primary' | 'secondary' }) {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const r = await createCourseFn({ data: { title } })
      if (!r.ok) {
        setError(r.error)
        return
      }
      setOpen(false)
      await navigate({ to: '/admin/courses/$courseId', params: { courseId: r.course.id } })
    } catch {
      setError('Could not create the course. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (o) {
          setTitle('')
          setError(null)
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant={variant}>New course</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New course</DialogTitle>
          <DialogDescription>Give it a working title. You can change it later.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
          <Field label="Title" error={error ?? undefined}>
            <Input
              name="title"
              value={title}
              maxLength={120}
              autoFocus
              placeholder="Video with Bunny Stream"
              onChange={(e) => setTitle(e.target.value)}
            />
          </Field>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Create course
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
