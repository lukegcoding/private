import { describe, it, expect, beforeEach, vi } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";

let testDb: ReturnType<typeof createTestDb>;
let base: ReturnType<typeof seedBaseData>;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

// Import after mock so the module picks up our test db
import { getInstructorOverview } from "./analyticsService";

const NOW = new Date("2026-06-30T12:00:00.000Z");

function daysAgo(days: number, extraMs = 0) {
  return new Date(
    NOW.getTime() - days * 24 * 60 * 60 * 1000 + extraMs
  ).toISOString();
}

let userCounter = 0;
function createUser(role: schema.UserRole = schema.UserRole.Student) {
  userCounter++;
  return testDb
    .insert(schema.users)
    .values({
      name: `User ${userCounter}`,
      email: `user${userCounter}@example.com`,
      role,
    })
    .returning()
    .get();
}

function createCourse(
  title: string,
  instructorId: number,
  status: schema.CourseStatus = schema.CourseStatus.Published
) {
  return testDb
    .insert(schema.courses)
    .values({
      title,
      slug: title.toLowerCase().replace(/\s+/g, "-"),
      description: title,
      salesCopy: title,
      instructorId,
      categoryId: base.category.id,
      status,
    })
    .returning()
    .get();
}

function enroll(courseId: number, enrolledAt: string) {
  const student = createUser();
  testDb
    .insert(schema.enrollments)
    .values({ userId: student.id, courseId, enrolledAt })
    .run();
}

describe("analyticsService", () => {
  beforeEach(() => {
    testDb = createTestDb();
    base = seedBaseData(testDb);
  });

  describe("getInstructorOverview", () => {
    it("counts new enrollments in range for the instructor's course", () => {
      enroll(base.course.id, daysAgo(1));
      enroll(base.course.id, daysAgo(10));

      const overview = getInstructorOverview(base.instructor.id, "30d", NOW);

      expect(overview.totals.newEnrollments).toBe(2);
      expect(overview.courses).toEqual([
        {
          courseId: base.course.id,
          title: "Test Course",
          status: schema.CourseStatus.Published,
          newEnrollments: 2,
        },
      ]);
    });

    it("excludes enrollments just outside the range and keeps those just inside", () => {
      enroll(base.course.id, daysAgo(30, 1)); // 1ms inside the 30-day window
      enroll(base.course.id, daysAgo(30, -1)); // 1ms before the window opens
      enroll(base.course.id, daysAgo(200));

      const overview = getInstructorOverview(base.instructor.id, "30d", NOW);

      expect(overview.totals.newEnrollments).toBe(1);
    });

    it("counts every enrollment for the all-time range", () => {
      enroll(base.course.id, daysAgo(1));
      enroll(base.course.id, daysAgo(200));
      enroll(base.course.id, daysAgo(2000));

      const overview = getInstructorOverview(base.instructor.id, "all", NOW);

      expect(overview.totals.newEnrollments).toBe(3);
    });

    it("excludes another instructor's courses", () => {
      const otherInstructor = createUser(schema.UserRole.Instructor);
      const otherCourse = createCourse("Other Course", otherInstructor.id);
      enroll(otherCourse.id, daysAgo(1));
      enroll(base.course.id, daysAgo(1));

      const overview = getInstructorOverview(base.instructor.id, "30d", NOW);

      expect(overview.courses.map((c) => c.courseId)).toEqual([base.course.id]);
      expect(overview.totals.newEnrollments).toBe(1);
    });

    it("includes draft and archived courses with zero enrollments", () => {
      const draft = createCourse(
        "Draft Course",
        base.instructor.id,
        schema.CourseStatus.Draft
      );
      const archived = createCourse(
        "Archived Course",
        base.instructor.id,
        schema.CourseStatus.Archived
      );

      const overview = getInstructorOverview(base.instructor.id, "30d", NOW);

      expect(overview.courses).toEqual(
        expect.arrayContaining([
          {
            courseId: draft.id,
            title: "Draft Course",
            status: schema.CourseStatus.Draft,
            newEnrollments: 0,
          },
          {
            courseId: archived.id,
            title: "Archived Course",
            status: schema.CourseStatus.Archived,
            newEnrollments: 0,
          },
        ])
      );
      expect(overview.courses).toHaveLength(3);
      expect(overview.totals.newEnrollments).toBe(0);
    });
  });
});
