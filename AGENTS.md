# Agent instructions

## Current work boundary

Work on `preview/archive-updates` by default, except for the explicitly authorized MCP backend production work below. Keep the MCP page and its navigation entry on Preview for user/team review. Preserve existing local changes and environment files when preparing work.

Merge or push to `main`, deploy/promote to production, or change live data/configuration only when the user explicitly authorizes that scope. The normal release gate is the user saying the migration is ready. Preview publishing is separate from production approval. Honor authorization already given in the current task without asking again.

On November 13, 2026, the user authorized MCP backend work on `main`, the live site and its database, including the source access, search-only data and service configuration needed for automatic catalog delivery. Prepare backend-only releases from current main; preserve unrelated Preview work. The MCP page, its navigation entry and launch promotion remain Preview-only until separately approved. This authorization does not release unrelated Preview features or authorize unrelated account/payment changes. Authenticate MCP/catalog access independently of page visibility, use a dedicated read-only public-catalog source connection, and keep database credentials server-side. A local MCP client may consume a production catalog feed; this does not by itself establish a remotely hosted MCP endpoint.

Keep hosted MCP access restricted to the approved team trial until the full Inspora Pro update is approved for launch. On November 24, the user decided the plugin is included only with an active Inspora Pro subscription: no free tier, credits, packs, top-ups or balances. Fair use per account is 30 tool calls a minute, 500 a day and 3,000 new searches a calendar month (continuation pages, work details and status excluded). Future Pro tools may join the same subscription; do not assume they use credits. The Pro price is undecided: the user will set it after the other Pro tools are added and their costs are measured, so treat any amount in code or Stripe test mode as a placeholder. Customer access requires verified Pro entitlement and fair-use enforcement. When the user sets the Pro price or approves the Pro/plugin launch, work through the [launch checklist](.scratch/inspiration-search-readiness-20261109/issues/09-pro-plugin-launch.md); delete this sentence once it is complete. On November 15, the user deferred uploaded reference-image search to the unscheduled future backlog; it is not a prerequisite for this release. For MCP phase status or release work, read the [authoritative plan](.scratch/inspiration-search-readiness-20261109/spec.md).

The user also authorized the Phase 1D admin editorial generator on Preview and main/production when implementation and verification finish. Release only its admin UI, generation/review/save flow, budget and persistence configuration, and catalog-note delivery dependencies. Preserve public performance and prepare the production release from current main. The MCP page/navigation and unrelated Preview features remain outside this authorization. On December 21, the user moved it from GPT to Claude (Opus 5.5 at medium effort); keep the GPT provider available behind `EDITORIAL_PROVIDER=openai`. Honor the separately agreed API spending limits.

The user approved the November 13 admin upload-page UX redesign for main and production after reviewing Preview. Release its admin upload flow and inline editorial review from current main after focused verification. The MCP page/navigation and unrelated Preview features remain behind their separate release gate.

The November 11, 2026 exception authorizes description and classification corrections across all live works that need them, following the approved fifteen-example editorial approach. The user explicitly clarified that classification includes the main category plus Industry, Style and Color. Use the existing taxonomy and visible/source evidence; leave uncertain labels unset. This exception does not authorize publishing the MCP, its page, search-only prose, technologies, or unrelated fields to production. Keep exact before/after records and reject stale content updates. Refresh Preview from current live public content when requested, while preserving Preview-only work, environment configuration and unrelated account/payment data. MCP source may be pushed to the public repository's Preview branch; the user clarified that local/Preview development does not require private source hosting.

Never stage or commit `.scratch/`, `/docs/`, or environment files; they are local-only planning notes. Commit application sources, tests, and tracked configuration only.

## Backups and development data

- `npm run backup:production` copies the live database and all live media into the private `inspora-release-backups` bucket and verifies them. Already-held files are skipped. Run it monthly and before every production release; add `-- --dry-run` to preview. A snapshot's manifest points into `release-backups/media/` and `final-20261101T154024Z/media/`, so never delete those while a snapshot that uses them is kept.
- `npm run dev:reset-samples` rebuilds the development database from the migrations and fills it with about 25 recent live public works and their media, never accounts or private data. Add `-- --apply` to run it (without it, it only previews) and `--include-post <slug>,…` to add specific posts. It wipes development data, so use it only on purpose.

## Testing scope

Run the smallest set of tests and checks that meaningfully validates the change, covering the changed behavior and directly affected callers or integrations. Select relevant test files or cases rather than running the entire suite by default. For documentation-only changes, verify the edited content and links; app tests are unnecessary.

Broaden testing only when shared behavior, a failure, an unresolved regression risk, or an explicitly required repository check justifies it. Explain the reason before running broader checks. Skip unrelated tests and stop once relevant checks pass; repeat checks only after further changes or new evidence warrants it. In the completion report, state what was checked and any material validation limits.

## Agent skills

### Issue tracker

Track issues and specs as local Markdown under `.scratch/<feature>/`. Before reading, creating, or updating tickets, read `docs/agents/issue-tracker.md`.

### Triage labels

Use the five canonical triage status strings. Before triaging tickets, read `docs/agents/triage-labels.md`.

### Domain docs

Use single-context domain documentation: root `CONTEXT.md` and `docs/adr/`. Before exploring the codebase, read `docs/agents/domain.md`.

### Sponsorship billing

Sponsorship is implemented and live. Before changing checkout, Stripe resources, tax settings, or release/recovery configuration, establish the relevant current state from application code and targeted read-only checks of live data/provider configuration. Distinguish verified current state from dated notes; do not assume an old plan describes what is live now.

Consult the [historical preparation handoff](.scratch/sponsorship/production-preparation/handoff.md) and [closed VAT collection decision](.scratch/sponsorship/production-preparation/vat-decision-20261021.md) for decision history, not current prices, resource IDs, environment values, metrics, or activation status. Do not replay old provisioning/launch steps or restore preparation defaults over the working site. Preserve closed business decisions unless the user changes them or new evidence requires review. Explain any proposed effect on live payments before applying it within the authorized scope.
