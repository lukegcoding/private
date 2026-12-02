import { Link } from "react-router";
import {
  ANALYTICS_RANGES,
  ANALYTICS_RANGE_LABELS,
  type AnalyticsRange,
} from "~/lib/analytics-range";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { Button } from "~/components/ui/button";
import type { HeadlineMetrics } from "~/services/analyticsService";

// ─── Analytics Display ───
// Shared by the analytics overview and the course analytics page so both
// render ranges and headline metrics the same way.

const usdFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

/** Amounts are stored in cents. */
export function formatRevenue(cents: number) {
  return usdFormatter.format(cents / 100);
}

/** `rate` is a 0–1 ratio; null (empty cohort) shows as a dash. */
export function formatCompletionRate(rate: number | null) {
  return rate === null ? "—" : `${Math.round(rate * 100)}%`;
}

export function formatRating(rating: number | null) {
  return rating === null ? "—" : rating.toFixed(1);
}

function pluralizeRatings(count: number) {
  return `${count} ${count === 1 ? "rating" : "ratings"}`;
}

/** `searchFor` builds the query string a range link navigates to. */
export function RangePicker({
  current,
  searchFor,
}: {
  current: AnalyticsRange;
  searchFor: (range: AnalyticsRange) => string;
}) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Time range">
      {ANALYTICS_RANGES.map((range) => (
        <Link key={range} to={searchFor(range)} preventScrollReset>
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

/** New enrollments, revenue, completion rate and all-time rating. */
export function MetricTiles({
  metrics,
  range,
}: {
  metrics: HeadlineMetrics;
  range: AnalyticsRange;
}) {
  const rangeLabel = ANALYTICS_RANGE_LABELS[range];

  return (
    <div className="mb-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <MetricTile
        title="New enrollments"
        value={String(metrics.newEnrollments)}
        caption={rangeLabel}
      />
      <MetricTile
        title="Revenue"
        value={formatRevenue(metrics.revenue)}
        caption={rangeLabel}
      />
      <MetricTile
        title="Completion rate"
        value={formatCompletionRate(metrics.completionRate)}
        caption={`Of students enrolled · ${rangeLabel}`}
      />
      <MetricTile
        title="Average rating"
        value={formatRating(metrics.averageRating)}
        caption={`${pluralizeRatings(metrics.ratingCount)} · all time`}
      />
    </div>
  );
}
