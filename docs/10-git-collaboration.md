# Assessment 10: Git Collaboration and Reviews

Tags: **[USER-STATED]** told to us. **[PREDICTED]** our inference. Nothing is CONFIRMED until checked against the handbook.

## What is expected

- Source code committed to a GitHub repository with a **meaningful commit history** [USER-STATED, from the deliverables list].
- README or documentation describing setup, design and usage [USER-STATED].
- Whatever "collaboration and reviews" requires beyond that (pull requests, review comments, issues, branch protection) [PREDICTED]. Check the A10 brief.

## Honest-evidence rule

Commit history and reviews are the evidence, so they must reflect real work. Do not backdate, bulk-generate or fake commits or reviews. Small, honest commits made as the work happens are what "meaningful" looks like. If the brief needs a second person's review, arrange a real reviewer.

## Workflow [PREDICTED]

**Branches**
- `main`: always passes CI; protected (PR required, status checks required).
- `feat/<topic>`, `fix/<topic>`, `docs/<topic>`: short-lived, one concern each.

**Commits** (Conventional Commits)
```
feat(db): add inventory table with oversell check
test(db): cover concurrent reservation of last unit
docs(readme): add local database setup steps
fix(db): lock order line in return quantity trigger
```
One logical change per commit, imperative subject line, body explains *why* when it is not obvious.

**Pull requests**
- Small and focused; link the assessment or issue.
- Description: what changed, why, how it was tested, evidence (screenshot or test output).
- At least one review before merge; squash-merge or rebase-merge, applied consistently.

**Reviews**
- Reviewer leaves specific comments; author replies or fixes in follow-up commits (do not force-push away the review trail).
- Checklist: constraints match the stated rules, tests cover the change, no secrets committed, README updated.

## `.github/pull_request_template.md`

```markdown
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
```

## Repo hygiene

- `.gitignore` includes `.env`; commit `.env.example` with placeholder values only.
- Database credentials live in local `.env` or CI secrets, never in the repo.
- CI (`.github/workflows/ci.yml`) starts a Postgres service container, runs migrations, runs tests, uploads the test report as an artifact.

## Evidence checklist for A10 [PREDICTED]

- [ ] Link to repo with multi-day, multi-author or multi-branch history as the brief requires
- [ ] At least a few merged PRs with review comments
- [ ] Branch protection screenshot
- [ ] CI run link or captured log
- [ ] README section describing the workflow

## Open questions for the handbook

- Is a team repo, a partner review, or self-managed history expected?
- Minimum number of PRs, reviews or contributors?
- Are issues and project boards assessed?
