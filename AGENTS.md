# Agent instructions

You are working in a repository under the `omers-projects` organization on the
self-hosted Forgejo instance. These rules apply on top of the global agent
instructions.

## Branch workflow

- Never commit or push to `main`. It is protected: only the human owner may push
  or merge into it.
- Start every change on a feature branch (for example `feat/<slug>` or
  `fix/<slug>`), commit there, and push that branch.
- Open a pull request against `main` with a short title and a summary of what
  changed and how it was tested. The human owner reviews and merges.

## Deployment

- CI runs automatically. Pull requests and pushed feature branches deploy a
  private preview; merging to `main` deploys production.
- Do not deploy by hand and do not store Cloudflare credentials in the
  repository. The deploy workflows read organization-level Actions secrets.

## Commits

- Commit as the `rex` bot identity that is already configured. Do not change the
  git author or add co-author trailers for other accounts.
