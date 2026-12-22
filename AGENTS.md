# wincent/fig

Fig (`@wincent/fig`) is a zero-runtime-dependency TypeScript configuration framework. Source lives in [`src/`](src/), CLI wrappers in [`bin/`](bin/), and the self-test aspect in [`aspects/meta/`](aspects/meta/).

## Checks

- [`bin/check-format`](bin/check-format): check formatting with dprint; use [`bin/format`](bin/format) to fix it.
- [`bin/test`](bin/test): run the unit test suite and `meta` integration tests.
- [`bin/tsc`](bin/tsc): type-check TypeScript (`bin/tsc --isolatedDeclarations`).

## Version control

Use Jujutsu (`jj`). Use Conventional Commits. Do not hard-wrap Markdown paragraphs or list items.
