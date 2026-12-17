import { CircleAlert, CircleCheck, Info, Mail, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { Alert, AlertAction, AlertBody, AlertDescription, AlertTitle, type AlertTone } from './alert'

const icons: Record<AlertTone, typeof Info> = {
  info: Info,
  mail: Mail,
  success: CircleCheck,
  warning: CircleAlert,
  danger: TriangleAlert,
}

/** An Alert with the tone's icon. `urgent` makes it `role="alert"`, for errors that block the user. */
function Notice({
  tone = 'info',
  title,
  children,
  action,
  urgent,
  className,
}: {
  tone?: AlertTone
  title?: ReactNode
  children?: ReactNode
  action?: ReactNode
  urgent?: boolean
  className?: string
}) {
  const Icon = icons[tone]

  return (
    <Alert tone={tone} role={urgent ? 'alert' : 'status'} className={className}>
      <div className="flex min-w-0 flex-1 items-start gap-3.5">
        <Icon data-slot="alert-icon" className="mt-px size-[22px] shrink-0" aria-hidden="true" />
        <AlertBody>
          {title ? <AlertTitle>{title}</AlertTitle> : null}
          {children ? <AlertDescription>{children}</AlertDescription> : null}
        </AlertBody>
      </div>
      {action ? <AlertAction>{action}</AlertAction> : null}
    </Alert>
  )
}

export { Notice }
