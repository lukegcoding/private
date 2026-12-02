import { useEffect, useId, useRef, useState } from "react";
import { Link, useFetcher, useNavigation } from "react-router";
import { ChevronDown, ChevronRight, MessageSquare } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import { UserAvatar } from "~/components/user-avatar";
import {
  formatRelativeTime,
  MAX_COMMENT_LENGTH,
  normalizeCommentBody,
  type CommentView,
} from "~/lib/comments";
import { cn } from "~/lib/utils";

type CommentActionData = { success?: boolean; error?: string };

// Full class names so Tailwind can find them. 2 levels on mobile, 4 on desktop.
const MAX_INDENT_MOBILE = 2;
const MAX_INDENT_DESKTOP = 4;
const INDENT_CLASSES = [
  "",
  "ml-4 md:ml-8",
  "ml-8 md:ml-16",
  "ml-8 md:ml-24",
  "ml-8 md:ml-32",
];

export function CourseComments({
  comments,
  totalCount,
  hasMore,
  canWrite,
  nextPage,
}: {
  comments: CommentView[];
  totalCount: number;
  hasMore: boolean;
  canWrite: boolean;
  nextPage: number;
}) {
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const [replyingTo, setReplyingTo] = useState<number | null>(null);
  const replyDraft = useRef("");
  const navigation = useNavigation();
  const isLoadingMore = new URLSearchParams(navigation.location?.search).has(
    "commentsPage"
  );

  function toggleCollapsed(id: number) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  function openReply(id: number) {
    if (id === replyingTo) return;
    if (
      replyingTo !== null &&
      replyDraft.current.trim() !== "" &&
      !window.confirm("Discard the reply you're writing?")
    ) {
      return;
    }
    replyDraft.current = "";
    setReplyingTo(id);
  }

  function closeReply() {
    replyDraft.current = "";
    setReplyingTo(null);
  }

  // The list is depth-first, so a parent's visibility is known before its
  // children's. Hidden comments stay mounted to keep any drafts inside them.
  const hiddenIds = new Set<number>();
  for (const { id, parentId } of comments) {
    if (
      parentId !== null &&
      (collapsed.has(parentId) || hiddenIds.has(parentId))
    ) {
      hiddenIds.add(id);
    }
  }

  return (
    <section className="mb-8 border-t pt-6" aria-label="Comments">
      <h2 className="mb-4 flex items-center gap-2 text-xl font-semibold">
        <MessageSquare className="size-5 text-primary" />
        Comments ({totalCount})
      </h2>

      {canWrite ? (
        <div className="mb-6">
          <CommentForm
            intent="create-comment"
            label="Add a comment"
            submitLabel="Post comment"
          />
        </div>
      ) : (
        <p className="mb-6 text-sm text-muted-foreground">
          This course is archived, so comments are read-only.
        </p>
      )}

      {comments.length === 0 && (
        <p className="text-sm text-muted-foreground">No comments yet.</p>
      )}

      <ul>
        {comments.map((comment) => (
          <li
            key={comment.id}
            hidden={hiddenIds.has(comment.id)}
            className={cn(
              "mb-5",
              INDENT_CLASSES[Math.min(comment.depth, MAX_INDENT_DESKTOP)]
            )}
          >
            <CommentItem
              comment={comment}
              isCollapsed={collapsed.has(comment.id)}
              onToggleCollapsed={() => toggleCollapsed(comment.id)}
              isReplying={replyingTo === comment.id}
              onReply={() => openReply(comment.id)}
              onCloseReply={closeReply}
              onReplyDraftChange={(value) => {
                replyDraft.current = value;
              }}
            />
          </li>
        ))}
      </ul>

      {hasMore && (
        <Button variant="outline" size="sm" asChild>
          <Link
            to={`?commentsPage=${nextPage}`}
            replace
            preventScrollReset
            aria-disabled={isLoadingMore}
          >
            {isLoadingMore ? "Loading..." : "Load more"}
          </Link>
        </Button>
      )}
    </section>
  );
}

function CommentItem({
  comment,
  isCollapsed,
  onToggleCollapsed,
  isReplying,
  onReply,
  onCloseReply,
  onReplyDraftChange,
}: {
  comment: CommentView;
  isCollapsed: boolean;
  onToggleCollapsed: () => void;
  isReplying: boolean;
  onReply: () => void;
  onCloseReply: () => void;
  onReplyDraftChange: (value: string) => void;
}) {
  const [isEditing, setIsEditing] = useState(false);
  const deleteFetcher = useFetcher<CommentActionData>();
  const isDeleting = deleteFetcher.state !== "idle";
  const { author } = comment;
  const CollapseIcon = isCollapsed ? ChevronRight : ChevronDown;

  function handleDelete() {
    if (!window.confirm("Delete this comment?")) return;
    deleteFetcher.submit(
      { intent: "delete-comment", commentId: comment.id },
      { method: "post" }
    );
  }

  return (
    <article>
      {comment.depth > MAX_INDENT_MOBILE && (
        <p
          className={cn(
            "mb-1 text-xs text-muted-foreground",
            comment.depth <= MAX_INDENT_DESKTOP && "md:hidden"
          )}
        >
          Replying to {comment.parentAuthorName ?? "a deleted comment"}
        </p>
      )}

      {author ? (
        <div className="flex gap-3">
          <UserAvatar
            name={author.name}
            avatarUrl={author.avatarUrl}
            className="shrink-0"
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 text-sm">
              <span className="font-medium">{author.name}</span>
              {author.badge && (
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-xs font-medium",
                    author.badge === "instructor"
                      ? "bg-primary/10 text-primary"
                      : "bg-muted text-muted-foreground"
                  )}
                >
                  {author.badge === "instructor" ? "Instructor" : "Admin"}
                </span>
              )}
              {/* Relative time can tick over between server and client render */}
              <time
                dateTime={comment.createdAt}
                className="text-xs text-muted-foreground"
                suppressHydrationWarning
              >
                {formatRelativeTime(comment.createdAt)}
              </time>
              {comment.edited && (
                <span className="text-xs text-muted-foreground">(edited)</span>
              )}
            </div>

            {isEditing && comment.canEdit ? (
              <div className="mt-2">
                <CommentForm
                  intent="edit-comment"
                  commentId={comment.id}
                  initialBody={comment.body}
                  label="Edit comment"
                  submitLabel="Save"
                  autoFocus
                  onDone={() => setIsEditing(false)}
                  onCancel={() => setIsEditing(false)}
                />
              </div>
            ) : (
              <p className="mt-1 whitespace-pre-wrap break-words text-sm">
                {comment.body}
              </p>
            )}
          </div>
        </div>
      ) : (
        <p className="text-sm italic text-muted-foreground">Comment deleted</p>
      )}

      <div
        className={cn(
          "mt-1 flex flex-wrap items-center gap-3 text-xs text-muted-foreground",
          author && "ml-11"
        )}
      >
        {comment.canReply && (
          <button
            type="button"
            className="hover:text-foreground"
            onClick={onReply}
          >
            Reply
          </button>
        )}
        {comment.canEdit && !isEditing && (
          <button
            type="button"
            className="hover:text-foreground"
            onClick={() => setIsEditing(true)}
          >
            Edit
          </button>
        )}
        {comment.canDelete && (
          <button
            type="button"
            className="hover:text-destructive disabled:opacity-50"
            disabled={isDeleting}
            onClick={handleDelete}
          >
            {isDeleting ? "Deleting..." : "Delete"}
          </button>
        )}
        {comment.hasReplies && (
          <button
            type="button"
            className="flex items-center gap-1 hover:text-foreground"
            aria-expanded={!isCollapsed}
            onClick={onToggleCollapsed}
          >
            <CollapseIcon className="size-3.5" />
            {isCollapsed
              ? `Show ${comment.replyCount} ${
                  comment.replyCount === 1 ? "reply" : "replies"
                }`
              : "Hide replies"}
          </button>
        )}
      </div>

      {deleteFetcher.data?.error && !isDeleting && (
        <p role="alert" className="mt-1 text-sm text-destructive">
          {deleteFetcher.data.error}
        </p>
      )}

      {isReplying && comment.canReply && (
        <div className="mt-3 ml-11">
          <CommentForm
            intent="create-comment"
            parentId={comment.id}
            label={`Reply to ${author?.name ?? "comment"}`}
            submitLabel="Post reply"
            autoFocus
            onBodyChange={onReplyDraftChange}
            onDone={onCloseReply}
            onCancel={onCloseReply}
          />
        </div>
      )}
    </article>
  );
}

function CommentForm({
  intent,
  parentId,
  commentId,
  initialBody = "",
  label,
  submitLabel,
  autoFocus,
  onBodyChange,
  onDone,
  onCancel,
}: {
  intent: "create-comment" | "edit-comment";
  parentId?: number;
  commentId?: number;
  initialBody?: string;
  label: string;
  submitLabel: string;
  autoFocus?: boolean;
  onBodyChange?: (value: string) => void;
  onDone?: () => void;
  onCancel?: () => void;
}) {
  const fetcher = useFetcher<CommentActionData>();
  const [body, setBody] = useState(initialBody);
  const errorId = useId();
  const isSaving = fetcher.state !== "idle";
  const length = normalizeCommentBody(body).length;
  const error = isSaving ? undefined : fetcher.data?.error;

  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  });

  // Wait for idle so the refreshed list is showing before the form clears
  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.success) {
      setBody("");
      onDoneRef.current?.();
    }
  }, [fetcher.state, fetcher.data]);

  return (
    <fetcher.Form method="post" className="space-y-2">
      <input type="hidden" name="intent" value={intent} />
      {parentId !== undefined && (
        <input type="hidden" name="parentId" value={parentId} />
      )}
      {commentId !== undefined && (
        <input type="hidden" name="commentId" value={commentId} />
      )}
      <Textarea
        name="body"
        value={body}
        onChange={(e) => {
          setBody(e.target.value);
          onBodyChange?.(e.target.value);
        }}
        placeholder={label}
        aria-label={label}
        aria-invalid={!!error}
        aria-describedby={error ? errorId : undefined}
        maxLength={MAX_COMMENT_LENGTH}
        readOnly={isSaving}
        autoFocus={autoFocus}
        required
      />
      {error && (
        <p id={errorId} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" disabled={isSaving || length === 0}>
          {isSaving ? "Saving..." : submitLabel}
        </Button>
        {onCancel && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={isSaving}
            onClick={onCancel}
          >
            Cancel
          </Button>
        )}
        <span className="ml-auto text-xs text-muted-foreground">
          {length}/{MAX_COMMENT_LENGTH}
        </span>
      </div>
    </fetcher.Form>
  );
}
