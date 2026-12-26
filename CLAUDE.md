<!-- BACKLOG.MD GUIDELINES START -->
<!-- backlog.md-instructions-version: 2.0.0 -->

## Backlog.md

This project uses Backlog.md for tasks (plans, acceptance criteria, Q&A), drafts, milestones, docs and project decisions.

- `backlog agent-instructions` — Start here for Backlog work.
- `backlog <command> --help` — Commands and options (record changes via CLI only).

<!-- BACKLOG.MD GUIDELINES END -->

The board is gitignored and lives only in the main checkout, and Backlog does not
look outside a worktree for it. In a worktree, prefix every `backlog` command with
its location:

```
BACKLOG_CWD="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")" backlog task list
```

## Commit messages

Every commit follows [Conventional Commits](https://www.conventionalcommits.org/).
release-please reads the history to decide the next version of `@geekity/cms`
and to write its changelog, so the type is not decoration: `feat` takes a minor,
`fix` takes a patch, and `feat!` or a `BREAKING CHANGE:` footer takes a major.
A husky `commit-msg` hook runs commitlint, so a message that does not parse is
rejected before it lands.

```
<type>(<scope>): <subject>
```

`type` is one of `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`,
`build`, `ci`, `chore` or `revert`. The subject is lower case, in the
imperative, and carries no trailing full stop.

`scope` is optional. When a commit names one, it is one of:

| Scope                 | What it covers                                        |
| --------------------- | ----------------------------------------------------- |
| `cms`                 | The published `@geekity/cms` package.                 |
| `demo`                | `apps/demo`.                                          |
| `deps`                | Dependency bumps.                                     |
| `ci`                  | GitHub Actions and other automation.                  |
| `docs`                | README, this file, and the docs directory.            |
| `release`             | release-please and publishing.                        |
| `plugin-wordpress`    | The published `@geekity/plugin-wordpress` package.    |
| `plugin-llm`          | The published `@geekity/plugin-llm` package.          |
| `plugin-post-summary` | The published `@geekity/plugin-post-summary` package. |
| `plugin-tag-suggest`  | The published `@geekity/plugin-tag-suggest` package.  |
| `plugin-umami`        | The published `@geekity/plugin-umami` package.        |
| `plugin-riverwomp`    | The published `@geekity/plugin-riverwomp` package.    |
| `md2gemini`           | The published `@geekity/md2gemini` package.           |

Examples:

```
feat(cms): serve Atom and JSON feeds for posts
fix(cms): keep the offset when a tag archive is paginated
chore(deps): update chokidar to 5.0.1
docs: explain the theme lookup order
```

The scope list lives in `commitlint.config.js`; a commit that names anything
else is rejected.

## Pull request titles

A pull request title follows Conventional Commits, with the same types, scopes
and subject rules as a commit message. It names the most significant change the
branch delivers, so a branch with a `feat` and two `fix` commits gets a `feat`
title, and a branch with a breaking change gets a `!` after the type or scope.

```
fix(cms): serve the page to a client that names text/html beside activity+json
feat(cms): replies on the page
```

GitHub puts the title in the merge commit's body, and release-please reads any
line there that parses as a Conventional Commit, so the title counts toward the
version bump and the changelog just as the branch's commits do.
