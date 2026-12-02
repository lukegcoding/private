import { Link, isRouteErrorResponse } from "react-router";
import type { Route } from "./+types/instructor.analytics";
import { AlertTriangle, BarChart3 } from "lucide-react";
import { requireInstructorOrAdmin } from "~/lib/access.server";
import {
  ANALYTICS_RANGES,
  ANALYTICS_RANGE_LABELS,
  parseAnalyticsRange,
  type AnalyticsRange,
} from "~/lib/analytics-range";
import { getInstructorOverview } from "~/services/analyticsService";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { Button } from "~/components/ui/button";
import { CourseStatusBadge } from "~/components/course-status-badge";

export function meta() {
  return [
    { title: "Analytics — Cadence" },
    { name: "description", content: "How your courses are performing" },
  ];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { userId } = await requireInstructorOrAdmin(request);

  const url = new URL(request.url);
  const range = parseAnalyticsRange(url.searchParams.get("range"));

  // Always the signed-in user's own courses for now; the admin "all
  // instructors" view and instructor picker arrive in a later change.
  const overview = getInstructorOverview(userId, range, new Date());

  return { range, overview };
}

function RangePicker({ current }: { current: AnalyticsRange }) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Time range">
      {ANALYTICS_RANGES.map((range) => (
        <Link key={range} to={`?range=${range}`} preventScrollReset>
          <Button
            size="sm"
            variant={range === current ? "default" : "outline"}
            aria-pressed={range === current}
          >
            {ANALYTICS_RANGE_LABELS[range]}
          </Button>
        </Link>
      ))}
    </div>
  );
}

export default function InstructorAnalytics({
  loaderData,
}: Route.ComponentProps) {
  const { range, overview } = loaderData;

  return (
    <div className="mx-auto max-w-7xl p-6 lg:p-8">
      <nav className="mb-6 text-sm text-muted-foreground">
        <Link to="/instructor" className="hover:text-foreground">
          My Courses
        </Link>
        <span className="mx-2">/</span>
        <span className="text-foreground">Analytics</span>
      </nav>

      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">Analytics</h1>
          <p className="mt-1 text-muted-foreground">
            How your courses are performing
          </p>
        </div>
        <RangePicker current={range} />
      </div>

      <div className="mb-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">
              New enrollments
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-3xl font-bold">
              {overview.totals.newEnrollments}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {ANALYTICS_RANGE_LABELS[range]}
            </p>
          </CardContent>
        </Card>
      </div>

      {overview.courses.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <BarChart3 className="mx-auto mb-3 size-10 text-muted-foreground/50" />
            <p className="text-muted-foreground">No courses yet.</p>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-border bg-muted/50">
                    <th className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-muted-foreground">
                      Course
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-muted-foreground">
                      Status
                    </th>
                    <th className="px-4 py-3 text-right text-xs font-medium uppercase tracking-wider text-muted-foreground">
                      New enrollments
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {overview.courses.map((course) => (
                    <tr
                      key={course.courseId}
                      className="border-b border-border last:border-0 hover:bg-muted/30"
                    >
                      <td className="px-4 py-3">
                        <Link
                          to={`/instructor/${course.courseId}/analytics?range=${range}`}
                          className="text-sm font-medium hover:text-primary hover:underline"
                        >
                          {course.title}
                        </Link>
                      </td>
                      <td className="px-4 py-3">
                        <CourseStatusBadge status={course.status} />
                      </td>
                      <td className="px-4 py-3 text-right text-sm tabular-nums">
                        {course.newEnrollments}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let title = "Something went wrong";
  let message = "An unexpected error occurred while loading analytics.";

  if (isRouteErrorResponse(error)) {
    if (error.status === 401) {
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
          : "You don't have permission to access this page.";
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
        <Link to="/">
          <Button>Go Home</Button>
        </Link>
      </div>
    </div>
  );
}
