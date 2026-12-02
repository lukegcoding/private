import { and, asc, count, eq, gte } from "drizzle-orm";
import { db } from "~/db";
import { courses, enrollments } from "~/db/schema";
import {
  ANALYTICS_RANGE_DAYS,
  type AnalyticsRange,
} from "~/lib/analytics-range";

// ─── Analytics Service ───
// Instructor analytics: headline metrics per course and totalled across courses.
// Queries are grouped — one query per metric, never one per course or student.
// `now` is injected so range boundaries are deterministic in tests.
// Uses positional parameters (project convention).

const DAY_MS = 24 * 60 * 60 * 1000;

/** ISO start of the range, or null when unbounded. Timestamps are ISO text, so string comparison is chronological. */
function getRangeStart(range: AnalyticsRange, now: Date): string | null {
  const days = ANALYTICS_RANGE_DAYS[range];
  return days === null ? null : new Date(now.getTime() - days * DAY_MS).toISOString();
}

/** `instructorId` null means every instructor's courses (admin view). */
export function getInstructorOverview(
  instructorId: number | null,
  range: AnalyticsRange,
  now: Date
) {
  const rangeStart = getRangeStart(range, now);

  const rows = db
    .select({
      courseId: courses.id,
      title: courses.title,
      status: courses.status,
      newEnrollments: count(enrollments.id),
    })
    .from(courses)
    .leftJoin(
      enrollments,
      and(
        eq(enrollments.courseId, courses.id),
        rangeStart ? gte(enrollments.enrolledAt, rangeStart) : undefined
      )
    )
    .where(
      instructorId === null ? undefined : eq(courses.instructorId, instructorId)
    )
    .groupBy(courses.id)
    .orderBy(asc(courses.title))
    .all();

  const totals = {
    newEnrollments: rows.reduce((sum, row) => sum + row.newEnrollments, 0),
  };

  return { totals, courses: rows };
}
