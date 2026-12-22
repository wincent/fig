# Contributing to Fig

## Initial clone and setup

Clone the repository into `~/code/fig` (colocated with Jujutsu):

```sh
jj git clone --colocate git@git.wincent.dev:public/fig.git ~/code/fig
cd ~/code/fig
```

Add the GitHub mirror remote:

```sh
jj git remote add github git@github.com:wincent/fig.git
```

Configure Jujutsu repo settings and track `main` on the GitHub mirror:

```sh
jj config set --repo 'revset-aliases."trunk()"' 'present(main@origin)'
jj config set --repo git.fetch '["github", "origin"]'
jj config set --repo git.push '["origin", "github"]'
jj git fetch
jj bookmark track main@github
```

## Development checks

Install dev dependencies (TypeScript, `@types/node`, and dprint) and run the checks:

```sh
npm install
bin/tsc --isolatedDeclarations
bin/test
bin/check-format
```

Use `bin/format` to auto-format any files flagged by `bin/check-format`.

## Pushing changes

Advance `main` as usual, then push to both `origin` and `github`:

```sh
jj git push
```
