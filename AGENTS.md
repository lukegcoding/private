# AGENTS.md

Cadence: a course platform (React Router + Drizzle/SQLite). Requests flow route → service (`app/services`) → Drizzle.

- **Routes**: config-based. A new page needs a module in `app/routes/` _and_ an entry in `app/routes.ts`.
- **Typecheck**: `npm run typecheck`. Bare `tsc` reports missing `./+types/*` imports.
- **Authorisation**: read `app/lib/access.server.ts` before writing any loader or action. Actions need their own guard.
- **Signed-out 401** ("Select a user from the DevUI panel"): pick a user in the DevUI panel (`app/components/dev-ui.tsx`).
- **Rendering markdown**: student-authored text goes through `renderComment` (`app/lib/comment-markdown.server.ts`), never `renderMarkdown`.
- **Tests**: follow the mock pattern in `app/test/setup.ts`.
- **Schema changes**: the `database-migrations` skill.
- **Lesson slugs** (commit prefixes on `live-run-through`) are a public interface. Never rename one.
