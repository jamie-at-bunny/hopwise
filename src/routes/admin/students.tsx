import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { Users } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { PersonButton } from '#/components/payments/person-button'
import { accessBadge, studentsCsv } from '#/components/payments/student-access'
import { GrantAccessDialog } from '#/components/payments/grant-access-dialog'
import { StudentDialog } from '#/components/payments/student-dialogs'
import {
  Badge,
  Button,
  Card,
  EmptyState,
  FilterChip,
  Input,
  Notice,
  PageHeader,
  Pagination,
  ProgressBar,
  TableBody,
  TableHeader,
  Table,
  TableCell,
  TableHead,
  TableRow,
  buttonVariants,
} from '#/components/ui'
import { formatDate, formatLastActive, formatNumber } from '#/lib/format'
import type { StudentFilter, StudentRow } from '#/server/payments/students-data'
import { exportStudents, fetchStudents, type StudentsSearch } from '#/server/payments/dashboard'

const FILTER_LABELS: Record<StudentFilter, string> = {
  all: 'All',
  allAccess: 'All access',
  bought: 'Bought a course',
  freeOnly: 'Free only',
}
const FILTERS = Object.keys(FILTER_LABELS) as StudentFilter[]

/** `?q=&filter=&page=`; anything malformed is dropped. */
function parseSearch(search: Record<string, unknown>): StudentsSearch {
  const out: StudentsSearch = {}
  if (typeof search.q === 'string' && search.q.trim()) out.q = search.q.slice(0, 200)
  if (typeof search.filter === 'string' && FILTERS.includes(search.filter as StudentFilter)) {
    if (search.filter !== 'all') out.filter = search.filter as StudentFilter
  }
  const page = Number(search.page)
  if (Number.isInteger(page) && page > 1 && page <= 100_000) out.page = page

  return out
}

export const Route = createFileRoute('/admin/students')({
  head: () => ({ meta: [{ title: 'Students · Hopwise' }] }),
  validateSearch: parseSearch,
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => fetchStudents({ data: deps }),
  component: Page,
})

const SEARCH_DELAY_MS = 300

function downloadCsv(rows: StudentRow[]) {
  const blob = new Blob([studentsCsv(rows)], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `students-${new Date().toISOString().slice(0, 10)}.csv`
  a.click()
  URL.revokeObjectURL(url)
}

function firstName(name: string) {
  return name.split(/\s+/)[0] || name
}

function Page() {
  const data = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const runExport = useServerFn(exportStudents)
  const filter = search.filter ?? 'all'
  const [query, setQuery] = useState(search.q ?? '')
  const [grantOpen, setGrantOpen] = useState(false)
  const [openStudent, setOpenStudent] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const typed = useRef(false)

  // The box follows the URL (back and forward), and typing updates the URL after a pause.
  useEffect(() => {
    if (!typed.current) setQuery(search.q ?? '')
  }, [search.q])
  useEffect(() => {
    if (!typed.current) return
    const timer = setTimeout(() => {
      typed.current = false
      const q = query.trim()
      void navigate({
        search: (prev) => ({ ...prev, q: q || undefined, page: undefined }),
        replace: true,
      })
    }, SEARCH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [query, navigate])

  async function onExport() {
    setExporting(true)
    setExportError(null)
    try {
      const result = await runExport({ data: { q: search.q, filter: search.filter } })
      downloadCsv(result.rows)
      if (result.truncated) {
        setExportError(
          `The export stops at ${formatNumber(result.rows.length)} students. Search or filter to export the rest.`,
        )
      }
    } catch {
      setExportError('We could not export just now. Try again in a moment.')
    } finally {
      setExporting(false)
    }
  }

  const hasStudents = data.counts.all > 0 || Boolean(data.search)

  return (
    <div className="flex flex-col gap-7">
      <PageHeader
        title="Students"
        actions={
          <>
            <Button variant="secondary" disabled={data.total === 0} loading={exporting} onClick={() => void onExport()}>
              Export CSV
            </Button>
            <Button onClick={() => setGrantOpen(true)}>Grant access</Button>
          </>
        }
      />
      {exportError ? <Notice tone="warning">{exportError}</Notice> : null}

      {!hasStudents ? (
        <EmptyState
          icon={<Users className="size-5" />}
          title="No students yet"
          description="People who buy, subscribe or enrol for free will appear here. You can also grant access by email."
          action={<Button onClick={() => setGrantOpen(true)}>Grant access</Button>}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <label className="min-w-[240px] flex-[1_1_320px]">
              <span className="sr-only">Search students</span>
              <Input
                type="search"
                placeholder="Search by name or email"
                value={query}
                onChange={(e) => {
                  typed.current = true
                  setQuery(e.target.value)
                }}
              />
            </label>
            <div role="group" aria-label="Filter students" className="flex flex-wrap gap-2">
              {FILTERS.map((key) => (
                <FilterChip
                  key={key}
                  selected={filter === key}
                  onClick={() =>
                    void navigate({
                      search: (prev) => ({ ...prev, filter: key === 'all' ? undefined : key, page: undefined }),
                      replace: true,
                    })
                  }
                >
                  {FILTER_LABELS[key]} · {formatNumber(data.counts[key])}
                </FilterChip>
              ))}
            </div>
          </div>

          <Card aria-label="Students">
            <Table minWidth={820}>
              <TableHeader>
                <TableRow>
                  <TableHead>Student</TableHead>
                  <TableHead>Access</TableHead>
                  <TableHead>Courses</TableHead>
                  <TableHead className="w-[200px]">Progress</TableHead>
                  <TableHead>Last active</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.students.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
                      No students match.
                    </TableCell>
                  </TableRow>
                ) : (
                  data.students.map((s) => {
                    const badge = accessBadge(s)

                    return (
                      <TableRow key={s.id}>
                        <TableCell className="py-2.5">
                          <PersonButton name={s.name} email={s.email} onClick={() => setOpenStudent(s.id)} />
                        </TableCell>
                        <TableCell>
                          <Badge tone={badge.tone}>{badge.label}</Badge>
                        </TableCell>
                        <TableCell>{s.coursesLabel}</TableCell>
                        <TableCell>
                          <ProgressBar
                            value={s.progressPct}
                            label={`${s.name || s.email} progress`}
                            showValue
                            className="max-w-[160px]"
                          />
                        </TableCell>
                        <TableCell>{formatLastActive(s.lastActive)}</TableCell>
                      </TableRow>
                    )
                  })
                )}
              </TableBody>
            </Table>
            {data.total > 0 ? (
              <Pagination label="Student pages" page={data.page} pageSize={data.pageSize} total={data.total} />
            ) : null}
          </Card>

          {data.failing.map((s) => (
            <Card key={s.id} className="flex flex-wrap items-center justify-between gap-4 px-5 py-[18px]">
              <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-1">
                <span className="font-semibold">{firstName(s.name || s.email)}&apos;s card payment is failing</span>
                <span className="text-sm text-muted-foreground">
                  Stripe retries it automatically.{' '}
                  {s.graceEndsAt
                    ? `Their access stays on until the ${data.gracePeriodDays}-day grace period ends on ${formatDate(s.graceEndsAt)}.`
                    : 'Their access stays on during the grace period.'}
                </span>
              </div>
              <div className="flex flex-wrap gap-2.5">
                <a href={`mailto:${s.email}`} className={buttonVariants({ variant: 'secondary' })}>
                  Email {firstName(s.name || s.email)}
                </a>
                <Button variant="secondary" onClick={() => setOpenStudent(s.id)}>
                  View subscription
                </Button>
              </div>
            </Card>
          ))}
        </>
      )}

      <GrantAccessDialog open={grantOpen} onOpenChange={setGrantOpen} courses={data.courses} />
      <StudentDialog userId={openStudent} onOpenChange={(o) => !o && setOpenStudent(null)} />
    </div>
  )
}
