import { Link, data, isRouteErrorResponse } from "react-router";
import type { Route } from "./+types/instructor.$courseId.analytics";
import { z } from "zod";
import { AlertTriangle, ArrowLeft, BookOpen, ClipboardList } from "lucide-react";
import { requireStaff } from "~/lib/access.server";
import { parseParams } from "~/lib/validation";
import {
  ANALYTICS_RANGE_LABELS,
  parseAnalyticsRange,
} from "~/lib/analytics-range";
import {
  getCourseAnalytics,
  type LessonDropOff,
  type QuizStats,
} from "~/services/analyticsService";
import { getCourseById } from "~/services/courseService";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { Button } from "~/components/ui/button";
import {
  MetricTiles,
  RangePicker,
  formatPercent,
} from "~/components/analytics-metrics";

export function meta({ loaderData }: Route.MetaArgs) {
  const title = loaderData?.course?.title ?? "Course";
  return [
    { title: `Analytics: ${title} — Cadence` },
    { name: "description", content: `How ${title} is performing` },
  ];
}

const paramsSchema = z.object({
  courseId: z.coerce.number().int(),
});

export async function loader({ params, request }: Route.LoaderArgs) {
  const { courseId } = parseParams(params, paramsSchema);

  // Owning instructor or any admin; students and other instructors get 403.
  await requireStaff(request, courseId);

  const course = getCourseById(courseId);
  if (!course) {
    throw data("Course not found.", { status: 404 });
  }

  const range = parseAnalyticsRange(
    new URL(request.url).searchParams.get("range")
  );

  const analytics = getCourseAnalytics(courseId, range, new Date());

  return {
    course: { id: course.id, title: course.title },
    range,
    analytics,
  };
}

function LessonDropOff({ lessons }: { lessons: LessonDropOff[] }) {
  if (lessons.length === 0) {
    return (
      <div className="py-8 text-center">
        <BookOpen className="mx-auto mb-3 size-8 text-muted-foreground/50" />
        <p className="text-muted-foreground">This course has no lessons yet.</p>
      </div>
    );
  }

  return (
    <ol className="space-y-3">
      {lessons.map((lesson, index) => {
        const percentage = (lesson.completionRate ?? 0) * 100;
        return (
          <li
            key={lesson.lessonId}
            className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] sm:items-center"
          >
            {/* Titles wrap rather than truncate so long ones stay readable. */}
            <p className="text-sm break-words">
              <span className="mr-2 tabular-nums text-muted-foreground">
                {index + 1}.
              </span>
              {lesson.title}
            </p>
            <div
              className="h-3 rounded-full bg-muted"
              role="meter"
              aria-label={`${lesson.title} completion`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(percentage)}
            >
              <div
                className="h-3 rounded-full bg-primary"
                style={{ width: `${percentage}%` }}
              />
            </div>
            <p className="text-sm tabular-nums sm:w-28 sm:text-right">
              <span className="font-medium">
                {formatPercent(lesson.completionRate)}
              </span>
              <span className="ml-1 text-xs text-muted-foreground">
                ({lesson.completedCount})
              </span>
            </p>
          </li>
        );
      })}
    </ol>
  );
}

const headerCell =
  "px-4 py-3 text-xs font-medium uppercase tracking-wider text-muted-foreground";
const numberCell = "px-4 py-3 text-right text-sm tabular-nums";

function QuizTable({
  quizzes,
  rangeLabel,
}: {
  quizzes: QuizStats[];
  rangeLabel: string;
}) {
  if (quizzes.length === 0 || quizzes.every((q) => q.studentsAttempted === 0)) {
    return (
      <div className="py-8 text-center">
        <ClipboardList className="mx-auto mb-3 size-8 text-muted-foreground/50" />
        <p className="text-muted-foreground">
          {quizzes.length === 0
            ? "This course has no quizzes yet."
            : `No quiz attempts in the ${rangeLabel.toLowerCase()}.`}
        </p>
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead>
          <tr className="border-b border-border bg-muted/50">
            <th className={`${headerCell} text-left`}>Quiz</th>
            <th className={`${headerCell} text-left`}>Lesson</th>
            <th className={`${headerCell} text-right`}>Students attempted</th>
            <th className={`${headerCell} text-right`}>Pass rate</th>
            <th className={`${headerCell} text-right`}>Avg. best score</th>
          </tr>
        </thead>
        <tbody>
          {quizzes.map((quiz) => (
            <tr
              key={quiz.quizId}
              className="border-b border-border last:border-0"
            >
              <td className="px-4 py-3 text-sm font-medium">{quiz.title}</td>
              <td className="px-4 py-3 text-sm text-muted-foreground">
                {quiz.lessonTitle}
              </td>
              <td className={numberCell}>{quiz.studentsAttempted}</td>
              <td className={numberCell}>
                {formatPercent(quiz.passRate)}
              </td>
              <td className={numberCell}>
                {formatPercent(quiz.averageBestScore)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function CourseAnalytics({ loaderData }: Route.ComponentProps) {
  const { course, range, analytics } = loaderData;

  return (
    <div className="mx-auto max-w-7xl p-6 lg:p-8">
      <nav className="mb-6 text-sm text-muted-foreground">
        <Link to="/instructor" className="hover:text-foreground">
          My Courses
        </Link>
        <span className="mx-2">/</span>
        <Link
          to={`/instructor/analytics?range=${range}`}
          className="hover:text-foreground"
        >
          Analytics
        </Link>
        <span className="mx-2">/</span>
        <span className="text-foreground">{course.title}</span>
      </nav>

      <Link
        to={`/instructor/${course.id}`}
        className="mb-4 inline-flex items-center text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="mr-1 size-4" />
        Back to Course Editor
      </Link>

      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">Course Analytics</h1>
          <p className="mt-1 text-muted-foreground">
            How {course.title} is performing
          </p>
        </div>
        <RangePicker
          current={range}
          searchFor={(nextRange) => `?range=${nextRange}`}
        />
      </div>

      <MetricTiles metrics={analytics.metrics} range={range} />

      <Card>
        <CardHeader>
          <CardTitle>Lesson drop-off</CardTitle>
          <p className="text-sm text-muted-foreground">
            Share of students who enrolled in the{" "}
            {ANALYTICS_RANGE_LABELS[range].toLowerCase()} and completed each
            lesson
          </p>
        </CardHeader>
        <CardContent>
          <LessonDropOff lessons={analytics.dropOff} />
        </CardContent>
      </Card>

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Quizzes</CardTitle>
          <p className="text-sm text-muted-foreground">
            Attempts made in the {ANALYTICS_RANGE_LABELS[range].toLowerCase()},
            counting each student's best attempt
          </p>
        </CardHeader>
        <CardContent className="p-0 pb-2">
          <QuizTable
            quizzes={analytics.quizzes}
            rangeLabel={ANALYTICS_RANGE_LABELS[range]}
          />
        </CardContent>
      </Card>
    </div>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let title = "Something went wrong";
  let message = "An unexpected error occurred while loading course analytics.";

  if (isRouteErrorResponse(error)) {
    if (error.status === 404) {
      title = "Course not found";
      message =
        "The course you're looking for doesn't exist or may have been removed.";
    } else if (error.status === 401) {
      title = "Sign in required";
      message =
        typeof error.data === "string"
          ? error.data
          : "Please select a user from the DevUI panel.";
    } else if (error.status === 403) {
      title = "Access denied";
      message =
        typeof error.data === "string"
          ? error.data
          : "You don't have permission to view these analytics.";
    } else {
      title = `Error ${error.status}`;
      message = typeof error.data === "string" ? error.data : error.statusText;
    }
  }

  return (
    <div className="flex min-h-[50vh] items-center justify-center p-6">
      <div className="text-center">
        <AlertTriangle className="mx-auto mb-4 size-12 text-muted-foreground" />
        <h1 className="mb-2 text-2xl font-bold">{title}</h1>
        <p className="mb-6 text-muted-foreground">{message}</p>
        <div className="flex items-center justify-center gap-3">
          <Link to="/instructor">
            <Button variant="outline">My Courses</Button>
          </Link>
          <Link to="/">
            <Button>Go Home</Button>
          </Link>
        </div>
      </div>
    </div>
  );
}
