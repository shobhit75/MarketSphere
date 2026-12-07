## What and why

## How it was tested
- [ ] Tests added or updated
- [ ] CI green

## Evidence
(screenshot, test output, or EXPLAIN plan)

## Checklist
- [ ] No secrets or credentials committed
- [ ] README or docs updated
- [ ] Migration is backward compatible

## Database changes (only if this PR touches `migrations/`)
- [ ] Up and down sections both present; round trip passes (`npm run migrate:down:all && npm run migrate:up`)
- [ ] No previously merged migration was edited
- [ ] Safe on existing data, or split into expand and contract steps
- [ ] Every new constraint has a test

See `docs/migration-review.md`.
