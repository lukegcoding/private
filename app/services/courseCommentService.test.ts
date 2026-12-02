import { describe, it, expect, beforeEach, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";

let testDb: ReturnType<typeof createTestDb>;
let base: ReturnType<typeof seedBaseData>;
let courseId: number;
let adminId: number;
let otherStudentId: number;
let outsiderId: number;
let otherInstructorId: number;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

// Import after mock so the module picks up our test db
import {
  CommentError,
  createComment,
  deleteComment,
  editComment,
  getCommentAccess,
  getCommentById,
  getCommentsForCourse,
} from "./courseCommentService";
import { deleteCourse } from "./courseService";
import { unenrollUser } from "./enrollmentService";
import { formatRelativeTime } from "~/lib/comments";

function createUser(name: string, role: schema.UserRole) {
  return testDb
    .insert(schema.users)
    .values({ name, email: `${name}@example.com`, role })
    .returning()
    .get().id;
}

function enroll(userId: number) {
  testDb
    .insert(schema.enrollments)
    .values({ userId, courseId: base.course.id })
    .run();
}

function createOtherCourse() {
  return testDb
    .insert(schema.courses)
    .values({
      title: "Other",
      slug: "other",
      description: "Another course",
      salesCopy: "Test sales copy",
      instructorId: base.instructor.id,
      categoryId: base.category.id,
      status: schema.CourseStatus.Published,
    })
    .returning()
    .get().id;
}

function setCourse(values: Partial<typeof schema.courses.$inferInsert>) {
  testDb
    .update(schema.courses)
    .set(values)
    .where(eq(schema.courses.id, base.course.id))
    .run();
}

function post(userId: number, body = "Hello", parentId: number | null = null) {
  return createComment(userId, courseId, parentId, body, null);
}

function list(userId: number | null = base.user.id, limit?: number) {
  return getCommentsForCourse(userId, courseId, null, limit);
}

function remove(userId: number, commentId: number) {
  deleteComment(userId, courseId, commentId, null);
}

function expectStatus(fn: () => unknown, status: number) {
  let error: unknown;
  try {
    fn();
  } catch (e) {
    error = e;
  }
  expect(error).toBeInstanceOf(CommentError);
  expect((error as CommentError).status).toBe(status);
}

describe("courseCommentService", () => {
  beforeEach(() => {
    testDb = createTestDb();
    base = seedBaseData(testDb);
    courseId = base.course.id;
    adminId = createUser("admin", schema.UserRole.Admin);
    otherStudentId = createUser("other", schema.UserRole.Student);
    outsiderId = createUser("outsider", schema.UserRole.Student);
    otherInstructorId = createUser("teacher", schema.UserRole.Instructor);
    enroll(base.user.id);
    enroll(otherStudentId);
  });

  describe("access", () => {
    it("allows enrolled students without moderation rights", () => {
      expect(getCommentAccess(base.user.id, courseId, null)).toEqual({
        canRead: true,
        canWrite: true,
        canModerate: false,
      });
    });

    it("allows the course owner and admins to moderate without enrolling", () => {
      for (const id of [base.instructor.id, adminId]) {
        expect(getCommentAccess(id, courseId, null)).toEqual({
          canRead: true,
          canWrite: true,
          canModerate: true,
        });
      }
    });

    it("denies anonymous, unenrolled and non-owning instructors", () => {
      for (const id of [null, outsiderId, otherInstructorId]) {
        expect(list(id)).toBeNull();
      }
      expectStatus(() => post(outsiderId), 403);
      expectStatus(() => post(otherInstructorId), 403);
    });

    it("denies PPP-blocked students, but not from their own country", () => {
      setCourse({ price: 1000, pppEnabled: true });
      testDb
        .insert(schema.purchases)
        .values({
          userId: base.user.id,
          courseId: base.course.id,
          amountPaid: 500,
          country: "IN",
        })
        .run();

      expect(getCommentsForCourse(base.user.id, courseId, "US")).toBeNull();
      expectStatus(
        () => createComment(base.user.id, courseId, null, "Hi", "US"),
        403
      );
      expect(getCommentsForCourse(base.user.id, courseId, "IN")).not.toBeNull();
    });

    it("keeps comments after unenrolling but removes the author's access", () => {
      const comment = post(base.user.id);
      unenrollUser(base.user.id, base.course.id);

      expect(list(otherStudentId)!.comments).toHaveLength(1);
      expect(list(base.user.id)).toBeNull();
      expectStatus(
        () => editComment(base.user.id, courseId, comment.id, "x", null),
        403
      );
      expectStatus(() => remove(base.user.id, comment.id), 403);
    });

    it("allows full use of draft courses", () => {
      setCourse({ status: schema.CourseStatus.Draft });
      post(base.user.id);
      expect(list()!.totalCount).toBe(1);
    });

    it("allows only reading and deleting on archived courses", () => {
      const comment = post(base.user.id);
      setCourse({ status: schema.CourseStatus.Archived });

      expectStatus(() => post(base.user.id), 403);
      expectStatus(() => post(adminId, "reply", comment.id), 403);
      expectStatus(
        () => editComment(base.user.id, courseId, comment.id, "x", null),
        403
      );
      expect(list()!.comments[0]).toMatchObject({
        canReply: false,
        canEdit: false,
        canDelete: true,
      });
      remove(base.user.id, comment.id);
      expect(list()!.comments).toEqual([]);
    });
  });

  describe("creating", () => {
    it("trims and normalizes line endings", () => {
      expect(post(base.user.id, "  a\r\nb  ").body).toBe("a\nb");
    });

    it("rejects blank and overlong bodies", () => {
      expectStatus(() => post(base.user.id, " \n "), 400);
      expectStatus(() => post(base.user.id, "a".repeat(2001)), 400);
      expect(post(base.user.id, "a".repeat(2000)).body).toHaveLength(2000);
    });

    it("rejects replies to missing, deleted or other courses' comments", () => {
      expectStatus(() => post(base.user.id, "x", 999), 404);

      const parent = post(base.user.id);
      post(base.user.id, "reply", parent.id);
      remove(base.user.id, parent.id);
      expectStatus(() => post(base.user.id, "x", parent.id), 404);

      const elsewhere = createComment(
        base.instructor.id,
        createOtherCourse(),
        null,
        "x",
        null
      );
      expectStatus(() => post(base.user.id, "x", elsewhere.id), 404);
    });
  });

  describe("editing", () => {
    it("lets the author edit and marks it", () => {
      const comment = post(base.user.id);
      editComment(base.user.id, courseId, comment.id, "Changed", null);
      expect(list()!.comments[0]).toMatchObject({
        body: "Changed",
        edited: true,
      });
    });

    it("doesn't mark unchanged saves as edited", () => {
      const comment = post(base.user.id);
      editComment(base.user.id, courseId, comment.id, "Hello", null);
      expect(list()!.comments[0].edited).toBe(false);
    });

    it("stops everyone else, including moderators", () => {
      const comment = post(base.user.id);
      for (const id of [otherStudentId, base.instructor.id, adminId]) {
        expectStatus(
          () => editComment(id, courseId, comment.id, "x", null),
          403
        );
      }
    });
  });

  describe("deleting", () => {
    it("lets the author, course owner and admins delete", () => {
      for (const id of [base.user.id, base.instructor.id, adminId]) {
        const comment = post(base.user.id);
        remove(id, comment.id);
        expect(getCommentById(comment.id)).toBeUndefined();
      }
    });

    it("stops other students", () => {
      const comment = post(base.user.id);
      expectStatus(() => remove(otherStudentId, comment.id), 403);
    });

    it("won't delete via a different course", () => {
      const comment = post(base.user.id);
      expectStatus(
        () => deleteComment(adminId, createOtherCourse(), comment.id, null),
        404
      );
    });

    it("leaves an empty placeholder when there are replies", () => {
      const parent = post(base.user.id, "Secret");
      const reply = post(otherStudentId, "Reply", parent.id);
      remove(base.user.id, parent.id);

      expect(getCommentById(parent.id)!.body).toBe("");
      const { comments, totalCount } = list()!;
      expect(comments[0]).toMatchObject({
        deleted: true,
        author: null,
        body: "",
        canReply: false,
        canEdit: false,
        canDelete: false,
      });
      expect(comments[1]).toMatchObject({
        id: reply.id,
        parentAuthorName: null,
      });
      expect(totalCount).toBe(1);

      // Existing replies can still be edited
      editComment(otherStudentId, courseId, reply.id, "Edited", null);
      expect(getCommentById(reply.id)!.body).toBe("Edited");
    });

    it("cleans up empty placeholders up the chain", () => {
      const root = post(base.user.id);
      const a = post(base.user.id, "a", root.id);
      const b = post(base.user.id, "b", a.id);
      const c = post(base.user.id, "c", b.id);
      remove(base.user.id, a.id);
      remove(base.user.id, b.id);
      remove(base.user.id, c.id);
      expect(list()!.comments.map((x) => x.id)).toEqual([root.id]);
    });

    it("stops cleanup at a placeholder that still has replies", () => {
      const root = post(base.user.id);
      const a = post(base.user.id, "a", root.id);
      const b = post(base.user.id, "b", root.id);
      remove(base.user.id, root.id);
      remove(base.user.id, a.id);
      expect(list()!.comments.map((x) => x.id)).toEqual([root.id, b.id]);
    });

    it("cascades when the course is deleted", () => {
      const root = post(base.instructor.id);
      post(base.instructor.id, "reply", root.id);
      unenrollUser(base.user.id, courseId);
      unenrollUser(otherStudentId, courseId);
      deleteCourse(courseId);
      expect(testDb.select().from(schema.courseComments).all()).toEqual([]);
    });
  });

  describe("listing", () => {
    it("orders roots newest first and replies oldest first, depth-first", () => {
      const r1 = post(base.user.id);
      const r2 = post(base.user.id);
      const a = post(base.user.id, "a", r1.id);
      const b = post(base.user.id, "b", r1.id);
      const a1 = post(otherStudentId, "a1", a.id);

      const { comments, totalCount } = list()!;
      expect(comments.map((c) => [c.id, c.depth])).toEqual([
        [r2.id, 0],
        [r1.id, 0],
        [a.id, 1],
        [a1.id, 2],
        [b.id, 1],
      ]);
      expect(comments[1].replyCount).toBe(3);
      expect(comments[3].parentAuthorName).toBe("Test User");
      expect(totalCount).toBe(5);
    });

    it("pages by top-level comment, with all replies included", () => {
      for (let i = 0; i < 21; i++) {
        const root = post(base.user.id);
        post(base.user.id, "reply", root.id);
      }
      const first = list()!;
      expect(first.comments).toHaveLength(40);
      expect(first.hasMore).toBe(true);
      expect(first.totalCount).toBe(42);

      const all = list(base.user.id, 40)!;
      expect(all.comments).toHaveLength(42);
      expect(all.hasMore).toBe(false);
    });

    it("handles very deep threads", () => {
      const root = post(base.user.id);
      let parentId = root.id;
      for (let i = 0; i < 300; i++) {
        parentId = testDb
          .insert(schema.courseComments)
          .values({ userId: base.user.id, courseId, parentId, body: "x" })
          .returning()
          .get().id;
      }
      expect(list()!.comments[0].replyCount).toBe(300);
    });

    it("badges the owner and admins, preferring instructor", () => {
      post(base.user.id);
      post(adminId);
      post(base.instructor.id);
      const badgeOf = (name: string) =>
        list()!.comments.find((c) => c.author!.name === name)!.author!.badge;

      expect(badgeOf("Test User")).toBeNull();
      expect(badgeOf("admin")).toBe("admin");
      expect(badgeOf("Test Instructor")).toBe("instructor");

      setCourse({ instructorId: adminId });
      expect(badgeOf("admin")).toBe("instructor");
    });

    it("gives an enrolled non-owner instructor no badge", () => {
      enroll(otherInstructorId);
      post(otherInstructorId);
      expect(list()!.comments[0].author!.badge).toBeNull();
    });

    it("never exposes emails", () => {
      post(base.user.id);
      expect(JSON.stringify(list())).not.toContain("@example.com");
    });
  });
});

describe("formatRelativeTime", () => {
  it("formats seconds, minutes and days", () => {
    const now = Date.parse("2026-01-10T00:00:00Z");
    expect(formatRelativeTime("2026-01-09T23:59:30Z", now)).toBe("just now");
    expect(formatRelativeTime("2026-01-09T23:58:00Z", now)).toBe(
      "2 minutes ago"
    );
    expect(formatRelativeTime("2026-01-07T00:00:00Z", now)).toBe("3 days ago");
  });
});
