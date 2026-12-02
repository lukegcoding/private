# AGENTS.md

Cadence: a course platform (React Router + Drizzle/SQLite). Requests flow **route → service (`app/services`) → Drizzle**. Routes own HTTP concerns and rendering; services own data access and use the shared `db` instance directly rather than receiving a handle.

- **Routes**: config-based. A new page needs a module in `app/routes/` _and_ an entry in `app/routes.ts`.
- **Typecheck**: `npm run typecheck`. Bare `tsc` reports missing `./+types/*` imports.
- **Authorisation**: read `app/lib/access.server.ts` before writing any loader or action. Actions need their own guard.
- **Rendering markdown**: student-authored text goes through `renderComment` (`app/lib/comment-markdown.server.ts`), never `renderMarkdown`.
- **Tests**: follow the mock pattern in `app/test/setup.ts`.
- **Schema changes**: the `database-migrations` skill.
- **Lesson slugs** (commit prefixes on `live-run-through`) are a public interface. Never rename one.

## When something breaks

| Symptom                                         | Cause                                                                                                  |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 401 "Select a user from the DevUI panel"        | No user in the session — switch users and country in the floating panel (`app/components/dev-ui.tsx`). |
| `tsc` reports every `./+types/*` import missing | Typegen has not run. Use `npm run typecheck`, which runs `react-router typegen` first.                 |
| A test run leaves rows in `data.db`             | The `~/db` mock is wrong — see the `testing-services` skill.                                           |

## Agent skills

### Issue tracker

Issues and PRDs live as GitHub issues on `ai-hero-dev/ai-coding-crash-course`, managed with the `gh` CLI. See `docs/agents/issue-tracker.md`.
