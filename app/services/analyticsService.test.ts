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
import { getCourseAnalytics, getInstructorOverview } from "./analyticsService";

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

function enroll(
  courseId: number,
  enrolledAt: string,
  completedAt: string | null = null
) {
  const student = createUser();
  testDb
    .insert(schema.enrollments)
    .values({ userId: student.id, courseId, enrolledAt, completedAt })
    .run();
  return student;
}

function rate(courseId: number, rating: number, createdAt: string) {
  const student = createUser();
  testDb
    .insert(schema.courseRatings)
    .values({ userId: student.id, courseId, rating, createdAt, updatedAt: createdAt })
    .run();
}

function purchase(courseId: number, amountPaid: number, createdAt: string) {
  const buyer = createUser();
  return testDb
    .insert(schema.purchases)
    .values({ userId: buyer.id, courseId, amountPaid, createdAt })
    .returning()
    .get();
}

function addModule(courseId: number, title: string, position: number) {
  return testDb
    .insert(schema.modules)
    .values({ courseId, title, position })
    .returning()
    .get();
}

function addLesson(moduleId: number, title: string, position: number) {
  return testDb
    .insert(schema.lessons)
    .values({ moduleId, title, position })
    .returning()
    .get();
}

function completeLesson(userId: number, lessonId: number) {
  testDb
    .insert(schema.lessonProgress)
    .values({
      userId,
      lessonId,
      status: schema.LessonProgressStatus.Completed,
      completedAt: daysAgo(1),
    })
    .run();
}

const PASSING_SCORE = 0.7;

function addQuiz(lessonId: number, title: string) {
  return testDb
    .insert(schema.quizzes)
    .values({ lessonId, title, passingScore: PASSING_SCORE })
    .returning()
    .get();
}

function attemptQuiz(
  userId: number,
  quizId: number,
  score: number,
  attemptedAt: string
) {
  testDb
    .insert(schema.quizAttempts)
    .values({ userId, quizId, score, passed: score >= PASSING_SCORE, attemptedAt })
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
        expect.objectContaining({
          courseId: base.course.id,
          title: "Test Course",
          status: schema.CourseStatus.Published,
          newEnrollments: 2,
        }),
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

    it("includes every instructor's courses and metrics when the instructor is null", () => {
      const otherInstructor = createUser(schema.UserRole.Instructor);
      const otherCourse = createCourse("Other Course", otherInstructor.id);
      enroll(otherCourse.id, daysAgo(1), daysAgo(1));
      enroll(base.course.id, daysAgo(1));
      purchase(otherCourse.id, 3000, daysAgo(1));
      purchase(base.course.id, 2000, daysAgo(1));
      rate(otherCourse.id, 5, daysAgo(1));
      rate(base.course.id, 3, daysAgo(1));

      const overview = getInstructorOverview(null, "30d", NOW);

      expect(overview.courses.map((c) => c.courseId).sort()).toEqual(
        [base.course.id, otherCourse.id].sort()
      );
      expect(overview.totals).toEqual({
        newEnrollments: 2,
        revenue: 5000,
        completionRate: 0.5,
        averageRating: 4,
        ratingCount: 2,
      });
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
          expect.objectContaining({
            courseId: draft.id,
            title: "Draft Course",
            status: schema.CourseStatus.Draft,
            newEnrollments: 0,
            revenue: 0,
          }),
          expect.objectContaining({
            courseId: archived.id,
            title: "Archived Course",
            status: schema.CourseStatus.Archived,
            newEnrollments: 0,
            revenue: 0,
          }),
        ])
      );
      expect(overview.courses).toHaveLength(3);
      expect(overview.totals.newEnrollments).toBe(0);
    });

    describe("revenue", () => {
      it("sums amount paid for purchases in range and excludes older ones", () => {
        purchase(base.course.id, 4999, daysAgo(1));
        purchase(base.course.id, 2500, daysAgo(29));
        purchase(base.course.id, 10000, daysAgo(31));

        const overview = getInstructorOverview(base.instructor.id, "30d", NOW);

        expect(overview.totals.revenue).toBe(7499);
        expect(overview.courses[0].revenue).toBe(7499);
      });

      it("counts a team purchase once and adds nothing for redeemed coupon seats", () => {
        const teamPurchase = purchase(base.course.id, 15000, daysAgo(5));
        const team = testDb.insert(schema.teams).values({}).returning().get();
        for (let seat = 0; seat < 3; seat++) {
          const student = enroll(base.course.id, daysAgo(4));
          testDb
            .insert(schema.coupons)
            .values({
              teamId: team.id,
              courseId: base.course.id,
              code: `SEAT-${seat}`,
              purchaseId: teamPurchase.id,
              redeemedByUserId: student.id,
              redeemedAt: daysAgo(4),
            })
            .run();
        }

        const overview = getInstructorOverview(base.instructor.id, "30d", NOW);

        expect(overview.totals.revenue).toBe(15000);
        expect(overview.totals.newEnrollments).toBe(3);
      });
    });

    describe("completion rate", () => {
      it("is completed cohort enrollments over cohort size, ignoring enrollments outside the range", () => {
        enroll(base.course.id, daysAgo(10), daysAgo(2));
        enroll(base.course.id, daysAgo(10));
        enroll(base.course.id, daysAgo(10));
        enroll(base.course.id, daysAgo(10));
        // Enrolled before the range: excluded even though completed within it.
        enroll(base.course.id, daysAgo(60), daysAgo(1));

        const overview = getInstructorOverview(base.instructor.id, "30d", NOW);

        expect(overview.courses[0].completionRate).toBe(0.25);
        expect(overview.totals.completionRate).toBe(0.25);
      });

      it("is null when nobody enrolled in the range", () => {
        enroll(base.course.id, daysAgo(60), daysAgo(50));

        const overview = getInstructorOverview(base.instructor.id, "30d", NOW);

        expect(overview.courses[0].completionRate).toBeNull();
        expect(overview.totals.completionRate).toBeNull();
      });

      it("totals across courses by pooling cohorts, not averaging course rates", () => {
        const second = createCourse("Second Course", base.instructor.id);
        enroll(base.course.id, daysAgo(5), daysAgo(1));
        enroll(second.id, daysAgo(5));
        enroll(second.id, daysAgo(5));
        enroll(second.id, daysAgo(5));

        const overview = getInstructorOverview(base.instructor.id, "30d", NOW);

        expect(overview.totals.completionRate).toBe(0.25);
      });
    });

    describe("average rating", () => {
      it("averages every rating regardless of the range and reports the count", () => {
        rate(base.course.id, 5, daysAgo(1));
        rate(base.course.id, 4, daysAgo(200));
        rate(base.course.id, 3, daysAgo(2000));

        const overview = getInstructorOverview(base.instructor.id, "7d", NOW);

        expect(overview.courses[0].averageRating).toBe(4);
        expect(overview.courses[0].ratingCount).toBe(3);
        expect(overview.totals.averageRating).toBe(4);
        expect(overview.totals.ratingCount).toBe(3);
      });

      it("is null with a zero count when a course has no ratings", () => {
        const overview = getInstructorOverview(base.instructor.id, "30d", NOW);

        expect(overview.courses[0].averageRating).toBeNull();
        expect(overview.courses[0].ratingCount).toBe(0);
        expect(overview.totals.averageRating).toBeNull();
        expect(overview.totals.ratingCount).toBe(0);
      });

      it("weights the total by rating count rather than averaging course averages", () => {
        const second = createCourse("Second Course", base.instructor.id);
        rate(base.course.id, 5, daysAgo(1));
        rate(second.id, 2, daysAgo(1));
        rate(second.id, 2, daysAgo(1));
        rate(second.id, 2, daysAgo(1));

        const overview = getInstructorOverview(base.instructor.id, "30d", NOW);

        // (5 + 2 + 2 + 2) / 4, not (5 + 2) / 2
        expect(overview.totals.averageRating).toBe(2.75);
        expect(overview.totals.ratingCount).toBe(4);
      });
    });
  });

  describe("getCourseAnalytics", () => {
    it("reports the headline metrics for one course only", () => {
      const other = createCourse("Other Course", base.instructor.id);
      enroll(base.course.id, daysAgo(3), daysAgo(1));
      enroll(base.course.id, daysAgo(3));
      enroll(base.course.id, daysAgo(60), daysAgo(1)); // outside the range
      enroll(other.id, daysAgo(3), daysAgo(1));
      purchase(base.course.id, 2000, daysAgo(2));
      purchase(base.course.id, 9999, daysAgo(45)); // outside the range
      purchase(other.id, 5000, daysAgo(2));
      rate(base.course.id, 5, daysAgo(1));
      rate(base.course.id, 2, daysAgo(400)); // ratings are all time
      rate(other.id, 1, daysAgo(1));

      const analytics = getCourseAnalytics(base.course.id, "30d", NOW);

      expect(analytics.metrics).toEqual({
        newEnrollments: 2,
        revenue: 2000,
        completionRate: 0.5,
        averageRating: 3.5,
        ratingCount: 2,
      });
    });
    it("lists every lesson ordered by module position, then lesson position", () => {
      // Inserted out of order so ids disagree with positions.
      const second = addModule(base.course.id, "Second module", 2);
      const first = addModule(base.course.id, "First module", 1);
      const s2 = addLesson(second.id, "S2", 2);
      const s1 = addLesson(second.id, "S1", 1);
      const f2 = addLesson(first.id, "F2", 2);
      const f1 = addLesson(first.id, "F1", 1);
      const otherCourse = createCourse("Other Course", base.instructor.id);
      addLesson(addModule(otherCourse.id, "Elsewhere", 1).id, "Not ours", 1);
      const student = enroll(base.course.id, daysAgo(3));
      completeLesson(student.id, f1.id);

      const { dropOff } = getCourseAnalytics(base.course.id, "30d", NOW);

      expect(dropOff).toEqual([
        { lessonId: f1.id, title: "F1", completedCount: 1, completionRate: 1 },
        { lessonId: f2.id, title: "F2", completedCount: 0, completionRate: 0 },
        { lessonId: s1.id, title: "S1", completedCount: 0, completionRate: 0 },
        { lessonId: s2.id, title: "S2", completedCount: 0, completionRate: 0 },
      ]);
    });
    it("counts lesson completions only for the cohort enrolled in range", () => {
      const lesson = addLesson(addModule(base.course.id, "Module", 1).id, "Intro", 1);
      const cohort = [
        enroll(base.course.id, daysAgo(2)),
        enroll(base.course.id, daysAgo(5)),
        enroll(base.course.id, daysAgo(20)),
        enroll(base.course.id, daysAgo(25)),
      ];
      completeLesson(cohort[0].id, lesson.id);
      // Enrolled before the range: their completion is not counted.
      const earlier = enroll(base.course.id, daysAgo(90));
      completeLesson(earlier.id, lesson.id);
      // Progress without an enrollment in this course is not counted either.
      completeLesson(createUser().id, lesson.id);

      const { dropOff } = getCourseAnalytics(base.course.id, "30d", NOW);

      expect(dropOff).toEqual([
        { lessonId: lesson.id, title: "Intro", completedCount: 1, completionRate: 0.25 },
      ]);
    });

    it("has no percentage when nobody enrolled in range", () => {
      const lesson = addLesson(addModule(base.course.id, "Module", 1).id, "Intro", 1);
      const earlier = enroll(base.course.id, daysAgo(90));
      completeLesson(earlier.id, lesson.id);

      const { dropOff } = getCourseAnalytics(base.course.id, "30d", NOW);

      expect(dropOff).toEqual([
        { lessonId: lesson.id, title: "Intro", completedCount: 0, completionRate: null },
      ]);
    });

    it("counts each student once, by their best attempt", () => {
      const lesson = addLesson(addModule(base.course.id, "Module", 1).id, "Intro", 1);
      const quiz = addQuiz(lesson.id, "Intro quiz");
      const retaker = createUser();
      attemptQuiz(retaker.id, quiz.id, 0.4, daysAgo(5));
      attemptQuiz(retaker.id, quiz.id, 0.9, daysAgo(4));
      attemptQuiz(retaker.id, quiz.id, 0.8, daysAgo(3));
      const failer = createUser();
      attemptQuiz(failer.id, quiz.id, 0.5, daysAgo(2));

      const { quizzes } = getCourseAnalytics(base.course.id, "30d", NOW);

      expect(quizzes).toEqual([
        {
          quizId: quiz.id,
          title: "Intro quiz",
          lessonId: lesson.id,
          lessonTitle: "Intro",
          studentsAttempted: 2,
          passRate: 0.5,
          averageBestScore: 0.7,
        },
      ]);
    });

    it("counts a student who passed then failed as a pass, at their best score", () => {
      const lesson = addLesson(addModule(base.course.id, "Module", 1).id, "Intro", 1);
      const quiz = addQuiz(lesson.id, "Intro quiz");
      const student = createUser();
      attemptQuiz(student.id, quiz.id, 0.8, daysAgo(5));
      attemptQuiz(student.id, quiz.id, 0.2, daysAgo(1));

      const { quizzes } = getCourseAnalytics(base.course.id, "30d", NOW);

      expect(quizzes).toEqual([
        expect.objectContaining({
          studentsAttempted: 1,
          passRate: 1,
          averageBestScore: 0.8,
        }),
      ]);
    });

    it("counts only attempts made in range", () => {
      const lesson = addLesson(addModule(base.course.id, "Module", 1).id, "Intro", 1);
      const quiz = addQuiz(lesson.id, "Intro quiz");
      const quiet = addQuiz(lesson.id, "Quiet quiz");
      const student = createUser();
      // Passed before the range; only the failing in-range attempt counts.
      attemptQuiz(student.id, quiz.id, 1, daysAgo(40));
      attemptQuiz(student.id, quiz.id, 0.3, daysAgo(10));
      attemptQuiz(createUser().id, quiet.id, 0.9, daysAgo(31));
      const otherCourse = createCourse("Other Course", base.instructor.id);
      const elsewhere = addLesson(addModule(otherCourse.id, "M", 1).id, "Not ours", 1);
      attemptQuiz(createUser().id, addQuiz(elsewhere.id, "Not ours").id, 0.9, daysAgo(1));

      const { quizzes } = getCourseAnalytics(base.course.id, "30d", NOW);

      expect(quizzes).toEqual([
        expect.objectContaining({
          quizId: quiz.id,
          studentsAttempted: 1,
          passRate: 0,
          averageBestScore: 0.3,
        }),
        expect.objectContaining({
          quizId: quiet.id,
          studentsAttempted: 0,
          passRate: null,
          averageBestScore: null,
        }),
      ]);
    });
  });
});
