import { Link } from '@tanstack/react-router'
import { CourseStatusBadge, TableBody, TableHeader, Table, TableCell, TableHead, TableRow } from '#/components/ui'
import { formatNumber } from '#/lib/format'
import type { CourseListItem } from '#/server/courses/courses'

export function CoursesTable({ courses }: { courses: CourseListItem[] }) {
  return (
    <Table minWidth={560}>
      <TableHeader>
        <TableRow>
          <TableHead>Course</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Price</TableHead>
          <TableHead>Students</TableHead>
          <TableHead>Lessons</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {courses.map((c) => (
          <TableRow key={c.id}>
            <TableCell>
              <Link
                to="/admin/courses/$courseId"
                params={{ courseId: c.id }}
                className="font-semibold text-ink no-underline hover:text-accent-strong"
              >
                {c.title}
              </Link>
            </TableCell>
            <TableCell>
              <CourseStatusBadge status={c.status} />
            </TableCell>
            <TableCell>{c.priceLabel}</TableCell>
            <TableCell className="tabular-nums">{formatNumber(c.studentCount)}</TableCell>
            <TableCell className="tabular-nums">{formatNumber(c.lessonCount)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
