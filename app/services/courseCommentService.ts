import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { db } from "~/db";
import {
  courses,
  CourseStatus,
  courseComments,
  UserRole,
  users,
} from "~/db/schema";
import {
  COMMENTS_PAGE_SIZE,
  MAX_COMMENT_LENGTH,
  normalizeCommentBody,
  type CommentView,
} from "~/lib/comments";
import { checkPppAccess } from "~/lib/ppp";
import { isUserEnrolled } from "~/services/enrollmentService";
import { findPurchase } from "~/services/purchaseService";

// ─── Course Comment Service ───
// Threaded plain-text comments on courses. Every function that reads or writes
// on behalf of a user enforces access itself.
// Uses positional parameters (project convention).

export class CommentError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export type CommentAccess = {
  canRead: boolean;
  // Posting, replying and editing. Off for archived courses.
  canWrite: boolean;
  // May delete anyone's comments
  canModerate: boolean;
};

const NO_ACCESS: CommentAccess = {
  canRead: false,
  canWrite: false,
  canModerate: false,
};

function findCourse(courseId: number) {
  return db
    .select({
      id: courses.id,
      instructorId: courses.instructorId,
      status: courses.status,
      price: courses.price,
      pppEnabled: courses.pppEnabled,
    })
    .from(courses)
    .where(eq(courses.id, courseId))
    .get();
}

/**
 * Enrolled users, the course owner and admins have access. Anyone enrolled but
 * PPP-blocked can't see the lessons, so they can't see the comments either.
 */
export function getCommentAccess(
  userId: number | null,
  courseId: number,
  currentCountry: string | null
): CommentAccess {
  if (userId === null) return NO_ACCESS;

  const course = findCourse(courseId);
  const user = db.select().from(users).where(eq(users.id, userId)).get();
  if (!course || !user) return NO_ACCESS;

  const canModerate =
    course.instructorId === userId || user.role === UserRole.Admin;
  const enrolled = isUserEnrolled(userId, course.id);

  if (!canModerate && !enrolled) return NO_ACCESS;

  if (enrolled) {
    const { blocked } = checkPppAccess(
      course.price,
      course.pppEnabled,
      findPurchase(userId, course.id)?.country ?? null,
      currentCountry
    );
    if (blocked) return NO_ACCESS;
  }

  return {
    canRead: true,
    canWrite: course.status !== CourseStatus.Archived,
    canModerate,
  };
}

export function getCommentById(id: number) {
  return db
    .select()
    .from(courseComments)
    .where(eq(courseComments.id, id))
    .get();
}

/**
 * The first `limit` top-level comments with all of their replies, as a flat
 * depth-first list (so arbitrarily deep threads can't overflow the stack when
 * serialized or rendered). Returns null if the user can't read the comments.
 */
export function getCommentsForCourse(
  userId: number | null,
  courseId: number,
  currentCountry: string | null,
  limit: number = COMMENTS_PAGE_SIZE
) {
  const access = getCommentAccess(userId, courseId, currentCountry);
  if (!access.canRead) return null;

  const course = findCourse(courseId)!;

  const selection = {
    id: courseComments.id,
    parentId: courseComments.parentId,
    userId: courseComments.userId,
    body: courseComments.body,
    createdAt: courseComments.createdAt,
    editedAt: courseComments.editedAt,
    deletedAt: courseComments.deletedAt,
    authorName: users.name,
    authorAvatarUrl: users.avatarUrl,
    authorRole: users.role,
  };

  // One extra row tells us whether there's another page
  const topLevel = db
    .select(selection)
    .from(courseComments)
    .innerJoin(users, eq(courseComments.userId, users.id))
    .where(
      and(eq(courseComments.courseId, courseId), isNull(courseComments.parentId))
    )
    .orderBy(desc(courseComments.createdAt), desc(courseComments.id))
    .limit(limit + 1)
    .all();
  const hasMore = topLevel.length > limit;
  const roots = topLevel.slice(0, limit);

  const replies = db
    .select(selection)
    .from(courseComments)
    .innerJoin(users, eq(courseComments.userId, users.id))
    .where(
      and(
        eq(courseComments.courseId, courseId),
        isNotNull(courseComments.parentId)
      )
    )
    .orderBy(courseComments.createdAt, courseComments.id)
    .all();

  type Row = (typeof roots)[number];
  const childrenByParent = new Map<number, Row[]>();
  for (const reply of replies) {
    const siblings = childrenByParent.get(reply.parentId!);
    if (siblings) siblings.push(reply);
    else childrenByParent.set(reply.parentId!, [reply]);
  }

  const comments: CommentView[] = [];
  const viewById = new Map<number, CommentView>();
  // Reversed because the stack pops from the end
  const stack = [...roots].reverse().map((row) => ({ row, depth: 0 }));

  while (stack.length > 0) {
    const { row, depth } = stack.pop()!;
    const deleted = row.deletedAt !== null;
    const children = childrenByParent.get(row.id) ?? [];

    const view: CommentView = {
      id: row.id,
      parentId: row.parentId,
      depth,
      author: deleted
        ? null
        : {
            name: row.authorName,
            avatarUrl: row.authorAvatarUrl,
            badge:
              row.userId === course.instructorId
                ? "instructor"
                : row.authorRole === UserRole.Admin
                  ? "admin"
                  : null,
          },
      parentAuthorName:
        row.parentId === null
          ? null
          : (viewById.get(row.parentId)?.author?.name ?? null),
      body: deleted ? "" : row.body,
      createdAt: row.createdAt,
      edited: !deleted && row.editedAt !== null,
      deleted,
      replyCount: 0,
      hasReplies: children.length > 0,
      canReply: !deleted && access.canWrite,
      canEdit: !deleted && access.canWrite && row.userId === userId,
      canDelete: !deleted && (access.canModerate || row.userId === userId),
    };
    comments.push(view);
    viewById.set(view.id, view);

    for (let i = children.length - 1; i >= 0; i--) {
      stack.push({ row: children[i], depth: depth + 1 });
    }
  }

  // Children always follow their parent, so walking backwards sums subtrees
  for (let i = comments.length - 1; i >= 0; i--) {
    const { parentId, replyCount, deleted } = comments[i];
    const parent = parentId === null ? undefined : viewById.get(parentId);
    if (parent) parent.replyCount += replyCount + (deleted ? 0 : 1);
  }

  const totalCount = db
    .select({ count: sql<number>`count(*)` })
    .from(courseComments)
    .where(
      and(
        eq(courseComments.courseId, courseId),
        isNull(courseComments.deletedAt)
      )
    )
    .get()!.count;

  return { comments, totalCount, hasMore, canWrite: access.canWrite };
}

function validateBody(body: string) {
  const normalized = normalizeCommentBody(body);
  if (normalized.length === 0) {
    throw new CommentError("Comment can't be empty.", 400);
  }
  if (normalized.length > MAX_COMMENT_LENGTH) {
    throw new CommentError(
      `Comment must be ${MAX_COMMENT_LENGTH} characters or fewer.`,
      400
    );
  }
  return normalized;
}

function requireAccess(
  userId: number,
  courseId: number,
  currentCountry: string | null
) {
  const access = getCommentAccess(userId, courseId, currentCountry);
  if (!access.canRead) {
    throw new CommentError("You don't have access to these comments.", 403);
  }
  return access;
}

function requireWriteAccess(
  userId: number,
  courseId: number,
  currentCountry: string | null
) {
  const access = requireAccess(userId, courseId, currentCountry);
  if (!access.canWrite) {
    throw new CommentError("Comments are read-only on archived courses.", 403);
  }
}

function requireLiveComment(commentId: number, courseId: number) {
  const comment = getCommentById(commentId);
  if (
    !comment ||
    comment.courseId !== courseId ||
    comment.deletedAt !== null
  ) {
    throw new CommentError("This comment no longer exists.", 404);
  }
  return comment;
}

export function createComment(
  userId: number,
  courseId: number,
  parentId: number | null,
  body: string,
  currentCountry: string | null
) {
  requireWriteAccess(userId, courseId, currentCountry);
  const validBody = validateBody(body);
  if (parentId !== null) requireLiveComment(parentId, courseId);

  return db
    .insert(courseComments)
    .values({ userId, courseId, parentId, body: validBody })
    .returning()
    .get();
}

export function editComment(
  userId: number,
  courseId: number,
  commentId: number,
  body: string,
  currentCountry: string | null
) {
  requireWriteAccess(userId, courseId, currentCountry);
  const comment = requireLiveComment(commentId, courseId);
  if (comment.userId !== userId) {
    throw new CommentError("You can only edit your own comments.", 403);
  }

  const validBody = validateBody(body);
  if (validBody === comment.body) return comment;

  return db
    .update(courseComments)
    .set({ body: validBody, editedAt: new Date().toISOString() })
    .where(eq(courseComments.id, commentId))
    .returning()
    .get();
}

function hasReplies(commentId: number) {
  return (
    db
      .select({ id: courseComments.id })
      .from(courseComments)
      .where(eq(courseComments.parentId, commentId))
      .limit(1)
      .get() !== undefined
  );
}

/**
 * A comment with replies becomes an empty placeholder. Otherwise its row is
 * removed, along with any ancestor placeholders left without replies.
 */
export function deleteComment(
  userId: number,
  courseId: number,
  commentId: number,
  currentCountry: string | null
) {
  const access = requireAccess(userId, courseId, currentCountry);
  const comment = requireLiveComment(commentId, courseId);
  if (comment.userId !== userId && !access.canModerate) {
    throw new CommentError("You can only delete your own comments.", 403);
  }

  if (hasReplies(commentId)) {
    db.update(courseComments)
      .set({ body: "", deletedAt: new Date().toISOString() })
      .where(eq(courseComments.id, commentId))
      .run();
    return;
  }

  db.transaction((tx) => {
    tx.delete(courseComments).where(eq(courseComments.id, commentId)).run();

    let parentId = comment.parentId;
    while (parentId !== null) {
      const parent = getCommentById(parentId);
      if (!parent || parent.deletedAt === null || hasReplies(parent.id)) break;
      tx.delete(courseComments).where(eq(courseComments.id, parent.id)).run();
      parentId = parent.parentId;
    }
  });
}
