<p align="center">
  <picture>
    <source
      media="(prefers-color-scheme: dark)"
      srcset="./assets/fig-dark.svg"
    >
    <source
      media="(prefers-color-scheme: light)"
      srcset="./assets/fig-light.svg"
    >
    <img
      alt="fig"
      src="./assets/fig-light.svg"
      width="240"
    >
  </picture>
</p>

# Fig (`@wincent/fig`)

Fig is a zero-runtime-dependency TypeScript configuration framework for managing dotfiles and system configuration across machines and overlays. Extracted from [`wincent/wincent`](https://github.com/wincent/wincent) (see [wincent#92](https://github.com/wincent/wincent/issues/92)).

## Requirements

- Node.js `>=24.22.1` (uses native TypeScript execution and `module.registerHooks()`).

## Usage

Run Fig against a repository containing `fig.config.ts`, or configure your overlays in `~/.config/fig/config.json`:

```json
{
  "overlays": [
    "~/code/wincent",
    "~/code/wincent-private"
  ]
}
```

Then run `fig install` from anywhere:

```sh
fig install                     # run all aspects for the current platform
fig install --dry-run dotfiles  # preview a single aspect
fig install --no-overlays       # run only the base root
fig install --root=~/path       # explicit base root
fig install --overlays=a,b      # one-off overlay list
fig install --help              # list options and discovered aspects
```

Base root resolution order:

1. `--root=<dir>` if passed.
2. Current working directory if it contains `fig.config.ts`.
3. First entry in `overlays` (from `--overlays`/`--overlay` or `~/.config/fig/config.json`).

Overlays layer in order (later entries override earlier ones): `fig.config.ts`, `variables.ts`, `aspect.json`/`aspect.ts`, `aspects/<name>/index.ts`, and `resource.{file,files,allFiles,template,templates,allTemplates,support}()`.

## Development

```sh
npm install
bin/tsc --isolatedDeclarations
bin/test
bin/check-format
```

The [`aspects/meta/`](aspects/meta/) aspect is Fig's own integration test suite and runs automatically as part of `bin/test` (or standalone with `bin/fig install --root=. --no-overlays meta`).
