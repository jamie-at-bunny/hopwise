import { useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useState, type FormEvent } from 'react'
import {
  Button,
  CheckboxRow,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  InlineError,
  Input,
  Notice,
  NativeSelect,
} from '#/components/ui'
import { grantAccessFn } from '#/server/payments/dashboard'

export function GrantAccessDialog({
  open,
  onOpenChange,
  courses,
  defaultEmail,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  courses: Array<{ id: string; title: string; status: string }>
  defaultEmail?: string
}) {
  const grant = useServerFn(grantAccessFn)
  const router = useRouter()
  const [email, setEmail] = useState(defaultEmail ?? '')
  const [target, setTarget] = useState('')
  const [notify, setNotify] = useState(true)
  const [pending, setPending] = useState(false)
  const [errors, setErrors] = useState<Partial<Record<'email' | 'name' | 'target' | 'form', string>>>({})
  const [done, setDone] = useState<string | null>(null)

  useEffect(() => {
    if (open) {
      setEmail(defaultEmail ?? '')
      setTarget('')
      setErrors({})
      setDone(null)
    }
  }, [open, defaultEmail])

  async function submit(event: FormEvent) {
    event.preventDefault()
    const next: typeof errors = {}
    if (!email.trim()) next.email = 'Enter the student’s email address.'
    if (!target) next.target = 'Choose a course or All access.'
    setErrors(next)
    if (next.email || next.target) return
    setPending(true)
    try {
      const result = await grant({ data: { email, target, notify } })
      if (result.ok) {
        setDone(result.message)
        await router.invalidate()
      } else setErrors(result.errors)
    } catch {
      setErrors({ form: 'We could not grant access. Try again.' })
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Grant access</DialogTitle>
          <DialogDescription>
            Give someone a course or All access for free. They sign in with this email.
          </DialogDescription>
        </DialogHeader>
        {done ? (
          <div className="flex flex-col gap-4">
            <Notice tone="success" title="Access granted">
              {done}
            </Notice>
            <DialogFooter>
              <Button variant="secondary" onClick={() => setDone(null)}>
                Grant another
              </Button>
              <Button onClick={() => onOpenChange(false)}>Done</Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={submit} noValidate className="flex flex-col gap-4">
            <Field label="Email" error={errors.email}>
              <Input
                type="email"
                name="email"
                autoComplete="off"
                placeholder="student@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </Field>
            <Field label="Access" error={errors.target}>
              <NativeSelect name="target" value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="" disabled>
                  Choose…
                </option>
                <option value="all_access">All access (every included course)</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                    {c.status === 'draft' ? ' (draft)' : ''}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <CheckboxRow
              label="Email them a link"
              hint="Sends a short note with a link to My courses"
              checked={notify}
              onCheckedChange={(checked) => setNotify(checked === true)}
            />
            {errors.form ? <InlineError>{errors.form}</InlineError> : null}
            <DialogFooter>
              <Button variant="secondary" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={pending}>
                Grant access
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
