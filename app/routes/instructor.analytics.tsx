import { Link, isRouteErrorResponse, useNavigate } from "react-router";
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
import { getUsersByRole } from "~/services/userService";
import { UserRole } from "~/db/schema";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { Button } from "~/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { CourseStatusBadge } from "~/components/course-status-badge";

export function meta() {
  return [
    { title: "Analytics — Cadence" },
    { name: "description", content: "How your courses are performing" },
  ];
}

/** A positive integer id, or null (admin "All instructors") for anything else. */
function parseInstructorId(value: string | null): number | null {
  const id = Number(value);
  return value && Number.isInteger(id) && id > 0 ? id : null;
}

export async function loader({ request }: Route.LoaderArgs) {
  const { userId, isAdmin } = await requireInstructorOrAdmin(request);

  const url = new URL(request.url);
  const range = parseAnalyticsRange(url.searchParams.get("range"));

  // Non-admins always see their own courses: ?instructorId= is ignored so it
  // can't be used to read another instructor's numbers.
  const instructorId = isAdmin
    ? parseInstructorId(url.searchParams.get("instructorId"))
    : userId;

  const overview = getInstructorOverview(instructorId, range, new Date());

  const instructors = isAdmin
    ? getUsersByRole(UserRole.Instructor).map(({ id, name }) => ({ id, name }))
    : [];

  return { range, overview, isAdmin, instructorId, instructors };
}

/** Query string for the overview, keeping the admin's instructor selection. */
function overviewSearch(range: AnalyticsRange, instructorId: number | null) {
  const params = new URLSearchParams({ range });
  if (instructorId !== null) params.set("instructorId", String(instructorId));
  return `?${params}`;
}

const usdFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

function formatRevenue(cents: number) {
  return usdFormatter.format(cents / 100);
}

function formatCompletionRate(rate: number | null) {
  return rate === null ? "—" : `${Math.round(rate * 100)}%`;
}

function formatRating(rating: number | null) {
  return rating === null ? "—" : rating.toFixed(1);
}

function pluralizeRatings(count: number) {
  return `${count} ${count === 1 ? "rating" : "ratings"}`;
}

const ALL_INSTRUCTORS = "all";

function InstructorPicker({
  instructors,
  current,
  range,
}: {
  instructors: { id: number; name: string }[];
  current: number | null;
  range: AnalyticsRange;
}) {
  const navigate = useNavigate();

  return (
    <Select
      value={current === null ? ALL_INSTRUCTORS : String(current)}
      onValueChange={(value) =>
        navigate(
          overviewSearch(range, value === ALL_INSTRUCTORS ? null : Number(value)),
          { preventScrollReset: true }
        )
      }
    >
      <SelectTrigger className="w-56" aria-label="Instructor">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL_INSTRUCTORS}>All instructors</SelectItem>
        {instructors.map((instructor) => (
          <SelectItem key={instructor.id} value={String(instructor.id)}>
            {instructor.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function RangePicker({
  current,
  instructorId,
}: {
  current: AnalyticsRange;
  instructorId: number | null;
}) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Time range">
      {ANALYTICS_RANGES.map((range) => (
        <Link
          key={range}
          to={overviewSearch(range, instructorId)}
          preventScrollReset
        >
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

function MetricTile({
  title,
  value,
  caption,
}: {
  title: string;
  value: string;
  caption: string;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm font-medium text-muted-foreground">
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <p className="text-3xl font-bold tabular-nums">{value}</p>
        <p className="mt-1 text-xs text-muted-foreground">{caption}</p>
      </CardContent>
    </Card>
  );
}

const headerCell =
  "px-4 py-3 text-xs font-medium uppercase tracking-wider text-muted-foreground";
const numberCell = "px-4 py-3 text-right text-sm tabular-nums";

export default function InstructorAnalytics({
  loaderData,
}: Route.ComponentProps) {
  const { range, overview, isAdmin, instructorId, instructors } = loaderData;
  const rangeLabel = ANALYTICS_RANGE_LABELS[range];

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
            {isAdmin
              ? "How courses across the platform are performing"
              : "How your courses are performing"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {isAdmin && (
            <InstructorPicker
              instructors={instructors}
              current={instructorId}
              range={range}
            />
          )}
          <RangePicker current={range} instructorId={instructorId} />
        </div>
      </div>

      <div className="mb-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MetricTile
          title="New enrollments"
          value={String(overview.totals.newEnrollments)}
          caption={rangeLabel}
        />
        <MetricTile
          title="Revenue"
          value={formatRevenue(overview.totals.revenue)}
          caption={rangeLabel}
        />
        <MetricTile
          title="Completion rate"
          value={formatCompletionRate(overview.totals.completionRate)}
          caption={`Of students enrolled · ${rangeLabel}`}
        />
        <MetricTile
          title="Average rating"
          value={formatRating(overview.totals.averageRating)}
          caption={`${pluralizeRatings(overview.totals.ratingCount)} · all time`}
        />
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
                    <th className={`${headerCell} text-left`}>Course</th>
                    <th className={`${headerCell} text-left`}>Status</th>
                    <th className={`${headerCell} text-right`}>
                      New enrollments
                    </th>
                    <th className={`${headerCell} text-right`}>Revenue</th>
                    <th className={`${headerCell} text-right`}>
                      Completion rate
                    </th>
                    <th className={`${headerCell} text-right`}>
                      Rating (all time)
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
                      <td className={numberCell}>{course.newEnrollments}</td>
                      <td className={numberCell}>
                        {formatRevenue(course.revenue)}
                      </td>
                      <td className={numberCell}>
                        {formatCompletionRate(course.completionRate)}
                      </td>
                      <td className={numberCell}>
                        {formatRating(course.averageRating)}
                        <span className="ml-1 text-xs text-muted-foreground">
                          ({course.ratingCount})
                        </span>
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
