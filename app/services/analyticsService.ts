import {
  and,
  asc,
  count,
  countDistinct,
  eq,
  gte,
  max,
  sql,
  sum,
  type AnyColumn,
  type SQL,
} from "drizzle-orm";
import { db } from "~/db";
import {
  courseRatings,
  courses,
  enrollments,
  lessonProgress,
  LessonProgressStatus,
  lessons,
  modules,
  purchases,
  quizAttempts,
  quizzes,
} from "~/db/schema";
import {
  ANALYTICS_RANGE_DAYS,
  type AnalyticsRange,
} from "~/lib/analytics-range";

// ─── Analytics Service ───
// Instructor analytics: headline metrics per course and totalled across courses,
// and per-course detail (the same headline metrics, lesson drop-off and quiz
// stats).
// Queries are grouped — one query per metric, never one per course, lesson or
// student.
// Each metric is its own query because joining several fact tables in one
// query would multiply rows.
// `now` is injected so range boundaries are deterministic in tests.
// Uses positional parameters (project convention).

const DAY_MS = 24 * 60 * 60 * 1000;

/** ISO start of the range, or null when unbounded. Timestamps are ISO text, so string comparison is chronological. */
function getRangeStart(range: AnalyticsRange, now: Date): string | null {
  const days = ANALYTICS_RANGE_DAYS[range];
  return days === null ? null : new Date(now.getTime() - days * DAY_MS).toISOString();
}

/** Share of `whole` that is `part`, 0–1; null when `whole` is empty. */
function ratio(part: number, whole: number): number | null {
  return whole === 0 ? null : part / whole;
}

/** Null when there is nothing to average. */
function average(total: number, n: number): number | null {
  return n === 0 ? null : total / n;
}

/** Keeps rows whose ISO timestamp column falls in range; no filter when unbounded. */
function inRange(column: AnyColumn, rangeStart: string | null): SQL | undefined {
  return rangeStart === null ? undefined : gte(column, rangeStart);
}

/** Restricts a query joined to `courses` to one instructor; null means everyone. */
function instructorFilter(instructorId: number | null): SQL | undefined {
  return instructorId === null ? undefined : eq(courses.instructorId, instructorId);
}

/** `instructorId` null means every instructor's courses (admin view). */
export function getInstructorOverview(
  instructorId: number | null,
  range: AnalyticsRange,
  now: Date
) {
  return getHeadlineMetrics(instructorFilter(instructorId), range, now);
}

/**
 * One course's headline metrics (the same definitions as the overview),
 * lesson drop-off — per lesson, in module-then-lesson order, how many of the
 * in-range cohort completed it — and per-quiz stats.
 */
export function getCourseAnalytics(
  courseId: number,
  range: AnalyticsRange,
  now: Date
) {
  // Scoped to one course, the totals are that course's metrics.
  const { totals: metrics } = getHeadlineMetrics(
    eq(courses.id, courseId),
    range,
    now
  );

  const lessonRows = db
    .select({ lessonId: lessons.id, title: lessons.title })
    .from(lessons)
    .innerJoin(modules, eq(modules.id, lessons.moduleId))
    .where(eq(modules.courseId, courseId))
    .orderBy(asc(modules.position), asc(lessons.position))
    .all();

  // Completions by the cohort — the same in-range enrollments as completion
  // rate. Distinct so duplicate progress rows can't count a student twice.
  const completionRows = db
    .select({
      lessonId: lessonProgress.lessonId,
      completedCount: countDistinct(lessonProgress.userId),
    })
    .from(lessonProgress)
    .innerJoin(lessons, eq(lessons.id, lessonProgress.lessonId))
    .innerJoin(modules, eq(modules.id, lessons.moduleId))
    .innerJoin(
      enrollments,
      and(
        eq(enrollments.userId, lessonProgress.userId),
        eq(enrollments.courseId, modules.courseId)
      )
    )
    .where(
      and(
        eq(modules.courseId, courseId),
        eq(lessonProgress.status, LessonProgressStatus.Completed),
        inRange(enrollments.enrolledAt, getRangeStart(range, now))
      )
    )
    .groupBy(lessonProgress.lessonId)
    .all();

  const completedByLesson = new Map(
    completionRows.map((r) => [r.lessonId, r.completedCount])
  );

  const dropOff = lessonRows.map((lesson) => {
    const completedCount = completedByLesson.get(lesson.lessonId) ?? 0;
    return {
      ...lesson,
      completedCount,
      // 0–1 like completionRate; null when the cohort is empty.
      completionRate: ratio(completedCount, metrics.newEnrollments),
    };
  });

  return { metrics, dropOff, quizzes: getQuizStats(courseId, range, now) };
}

/**
 * Per quiz, in lesson order: from attempts made in range, each student's best
 * attempt. Students attempted counts them; pass rate is the share whose best
 * attempt passed; average best score is the mean of those best scores.
 */
function getQuizStats(courseId: number, range: AnalyticsRange, now: Date) {
  const quizRows = db
    .select({
      quizId: quizzes.id,
      title: quizzes.title,
      lessonId: lessons.id,
      lessonTitle: lessons.title,
    })
    .from(quizzes)
    .innerJoin(lessons, eq(lessons.id, quizzes.lessonId))
    .innerJoin(modules, eq(modules.id, lessons.moduleId))
    .where(eq(modules.courseId, courseId))
    .orderBy(asc(modules.position), asc(lessons.position), asc(quizzes.id))
    .all();

  // One row per quiz per student. Uses "any in-range attempt passed" as "best
  // attempt passed": equal as long as a higher score never fails where a lower
  // one passed, which holds while the pass mark is a fixed score threshold.
  const bestAttempts = db
    .select({
      quizId: quizAttempts.quizId,
      bestScore: max(quizAttempts.score).as("best_score"),
      passed: max(quizAttempts.passed).as("passed"),
    })
    .from(quizAttempts)
    .innerJoin(quizzes, eq(quizzes.id, quizAttempts.quizId))
    .innerJoin(lessons, eq(lessons.id, quizzes.lessonId))
    .innerJoin(modules, eq(modules.id, lessons.moduleId))
    .where(
      and(
        eq(modules.courseId, courseId),
        inRange(quizAttempts.attemptedAt, getRangeStart(range, now))
      )
    )
    .groupBy(quizAttempts.quizId, quizAttempts.userId)
    .as("best_attempts");

  const statRows = db
    .select({
      quizId: bestAttempts.quizId,
      studentsAttempted: count(),
      passedCount: sql<number>`sum(${bestAttempts.passed})`.mapWith(Number),
      bestScoreSum: sql<number>`sum(${bestAttempts.bestScore})`.mapWith(Number),
    })
    .from(bestAttempts)
    .groupBy(bestAttempts.quizId)
    .all();

  const statsByQuiz = new Map(statRows.map((r) => [r.quizId, r]));

  return quizRows.map((quiz) => {
    const stats = statsByQuiz.get(quiz.quizId);
    const studentsAttempted = stats?.studentsAttempted ?? 0;
    return {
      ...quiz,
      studentsAttempted,
      // 0–1; null when nobody attempted the quiz in range.
      passRate: ratio(stats?.passedCount ?? 0, studentsAttempted),
      averageBestScore: average(stats?.bestScoreSum ?? 0, studentsAttempted),
    };
  });
}

/**
 * Headline metrics per course and totalled, for the courses `scope` selects.
 * `scope` filters queries joined to `courses`; undefined means every course.
 */
function getHeadlineMetrics(
  scope: SQL | undefined,
  range: AnalyticsRange,
  now: Date
) {
  const rangeStart = getRangeStart(range, now);

  const courseRows = db
    .select({
      courseId: courses.id,
      title: courses.title,
      status: courses.status,
    })
    .from(courses)
    .where(scope)
    .orderBy(asc(courses.title))
    .all();

  const enrollmentRows = db
    .select({
      courseId: enrollments.courseId,
      newEnrollments: count(enrollments.id),
      completed: count(enrollments.completedAt),
    })
    .from(enrollments)
    .innerJoin(courses, eq(courses.id, enrollments.courseId))
    .where(
      and(
        scope,
        inRange(enrollments.enrolledAt, rangeStart)
      )
    )
    .groupBy(enrollments.courseId)
    .all();

  // A team purchase is one row at the amount paid; coupon redemptions create
  // enrollments but no purchase, so they add nothing here.
  const revenueRows = db
    .select({
      courseId: purchases.courseId,
      revenue: sum(purchases.amountPaid).mapWith(Number),
    })
    .from(purchases)
    .innerJoin(courses, eq(courses.id, purchases.courseId))
    .where(
      and(
        scope,
        inRange(purchases.createdAt, rangeStart)
      )
    )
    .groupBy(purchases.courseId)
    .all();

  // All-time: ratings ignore the range. Summing (not averaging) per course lets
  // the total be weighted by rating count.
  const ratingRows = db
    .select({
      courseId: courseRatings.courseId,
      ratingSum: sum(courseRatings.rating).mapWith(Number),
      ratingCount: count(courseRatings.id),
    })
    .from(courseRatings)
    .innerJoin(courses, eq(courses.id, courseRatings.courseId))
    .where(scope)
    .groupBy(courseRatings.courseId)
    .all();

  const enrollmentsByCourse = new Map(enrollmentRows.map((r) => [r.courseId, r]));
  const revenueByCourse = new Map(revenueRows.map((r) => [r.courseId, r.revenue]));
  const ratingsByCourse = new Map(ratingRows.map((r) => [r.courseId, r]));

  const rows = courseRows.map((course) => {
    const cohort = enrollmentsByCourse.get(course.courseId);
    const ratings = ratingsByCourse.get(course.courseId);
    return {
      ...course,
      newEnrollments: cohort?.newEnrollments ?? 0,
      revenue: revenueByCourse.get(course.courseId) ?? 0,
      completionRate: ratio(cohort?.completed ?? 0, cohort?.newEnrollments ?? 0),
      averageRating: average(ratings?.ratingSum ?? 0, ratings?.ratingCount ?? 0),
      ratingCount: ratings?.ratingCount ?? 0,
    };
  });

  const totalCompleted = enrollmentRows.reduce((total, r) => total + r.completed, 0);
  const newEnrollments = rows.reduce((total, row) => total + row.newEnrollments, 0);
  const ratingSum = ratingRows.reduce((total, r) => total + r.ratingSum, 0);
  const ratingCount = ratingRows.reduce((total, r) => total + r.ratingCount, 0);

  const totals = {
    newEnrollments,
    revenue: rows.reduce((total, row) => total + row.revenue, 0),
    // Pooled cohort across courses, not an average of per-course rates.
    completionRate: ratio(totalCompleted, newEnrollments),
    averageRating: average(ratingSum, ratingCount),
    ratingCount,
  };

  return { totals, courses: rows };
}

export type HeadlineMetrics = ReturnType<typeof getHeadlineMetrics>["totals"];

export type LessonDropOff = ReturnType<typeof getCourseAnalytics>["dropOff"][number];

export type QuizStats = ReturnType<typeof getCourseAnalytics>["quizzes"][number];
