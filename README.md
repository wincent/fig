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
2. If the current working directory is already listed in `overlays`, keep the configured overlay order (so running from inside an overlay does not promote it ahead of the base root).
3. Otherwise, the current working directory if it contains `fig.config.ts`.
4. Otherwise, the first entry in `overlays` (from `--overlays`/`--overlay` or `~/.config/fig/config.json`).

### Overlays

Overlays layer in order (later entries override earlier ones):

- **`fig.config.ts`**: merges global `variables`, `profiles`, and `platforms` (appending deduplicated aspect entries so overlays can declare overlay-only aspects).
- **`variables.ts`**: dynamic global variables merged across all active roots.
- **`aspects/<name>/aspect.json` (or `aspect.ts`)**: partial manifests (no `description` required when augmenting an existing aspect) merged across roots, with deduplicated union for `files`, `symlinks`, and `templates` arrays.
- **`aspects/<name>/index.ts`**: imported from every root that provides one; tasks, handlers, and `variables()` callbacks chain in root order.
- **`resource.*`**: `file()`, `template()`, and `support()` resolve top-down (highest-precedence overlay shadows lower roots); `files()` and `templates()` union globs with shadowing; `allFiles()` and `allTemplates()` return every existing copy from lowest to highest precedence for direct use with `mergePaths()`.

#### Merging static files

`allFiles()` returns every copy of a resource in lowest-to-highest precedence order, so passing the result to `mergePaths()` inside a `variables()` callback merges JSON object files across overlays instead of shadowing them wholesale:

```typescript
variables(async () => {
  const config = await mergePaths(...resource.allFiles('.docker/config.json'));

  return {dockerConfig: JSON.stringify(config, null, 2)};
});
```

`mergePaths()` merges right-to-left, so later (higher-precedence) overlays win. Overlay fragments can remain plain static JSON in `aspects/<name>/files/`; the derived variable can then be written directly with `file({contents: ...})` or interpolated by a template. See [this concrete example merging Docker, Pi, and `tasks` configs](https://github.com/wincent/wincent/blob/58db6d3ba07dca35f67730329be6c77f12746567/aspects/dotfiles/index.ts#L24-L38) across overlays.

## Philosophy

Fig was born out of frustration with heavyweight frameworks like [Ansible](https://github.com/ansible/ansible) that involve a huge dependency footprint and present a mere illusion of "declarative" configuration around something that is an inherently imperative/procedural process.

### On Ansible's size

At the time of writing, a `git clone --recursive https://github.com/ansible/ansible.git` creates a 309M directory containing 5,913 files. Include some collections like `ansible/posix`, `community/crypto`, and `community/general` and you're up to 430M and 10,315 files. This is in addition to the Python language runtime itself and the additional modules and [supporting infrastructure](https://docs.ansible.com/ansible/latest/installation_guide/intro_installation.html) that may be involved, such as [pip](https://en.wikipedia.org/wiki/Pip_(package_manager)) and [virtualenv](https://virtualenv.pypa.io/).

In comparison, Fig's source is roughly 572K on disk, and consists of about 11,261 lines of code (including tests) across 109 files.

### On Ansible's "declarative" configuration

Ansible configuration exists in YAML files which look static but are deceptively dynamic: values in these files get parsed as static values, Python expressions, or Jinja2 templates that may themselves contain Jinja2 filters and Python snippets. This mish-mash of conceptual models leads to awkward syntax that requires careful quoting and a constant mental effort to separate each of the three layers (static YAML, Jinja2 interpolation/filtering, and Python evaluation).

For example, consider [this configuration that moves items into a `~/.backups` directory](https://github.com/wincent/wincent/blob/f080ecb98d2f762c7314864c2247e75036ebc81a/roles/dotfiles/tasks/main.yml#L39-L48):

```yaml
- name: dotfiles | backup originals
  command: mv ~/{{ item.0 }} ~/.backups/
    creates=~/.backups/{{ item.0 }}
    removes=~/{{ item.0 }}
  loop: "{{ (dotfile_files + dotfile_templates) | zip(original_check.results) | list }}"
  when: item.1.stat.exists and not item.1.stat.islnk
  loop_control:
    label: "{{item.0}}"
```

Note:

- The context-dependent need to quote Jinja2 syntax interpolation (`{{ ... }}`) in some places but not others, due to conflict with YAML syntax rules.
- Undifferentiated mixing of Python evaluation (eg. list concatenation with `+`) and Jinja2 filtering/transformation (eg. `| zip` and `| list`) in a single value.
- Awkward encoding of imperative programming patterns using YAML keys (eg. `loop` and `loop_control` to describe a loop; `when` to describe a conditional).
- Context-specific embedding of Python expressions (eg. raw Python code being passed as a string in the `when` property, but elsewhere being interpolated in Jinja2 interpolation).
- Implicit/magical variable naming conventions (eg. use of `loop` implies the existence of an `item` variable).
- No obvious scoping rules eg. variables like `dotfile_files` and `dotfile_templates` are magically available with no obvious source (they are defined [in another file](https://github.com/wincent/wincent/blob/f080ecb98d2f762c7314864c2247e75036ebc81a/roles/dotfiles/defaults/main.yml#L2-L45)); others like `original_check` are also magically available, but [defined in a prior task](https://github.com/wincent/wincent/blob/f080ecb98d2f762c7314864c2247e75036ebc81a/roles/dotfiles/tasks/main.yml#L30)).

Given all this convolution, Fig proposes that it is simpler to just embody this imperative, procedural work in an actual programming language. By using [TypeScript](https://www.typescriptlang.org/), we can obtain a comparable (or superior) level of static verification to what we would get with Ansible's YAML, as well as enjoying the benefits that come with using a "real" programming language in terms of tooling (eg. editor autocompletion, code formatting etc). By providing a [DSL](https://en.wikipedia.org/wiki/Domain-specific_language) (implemented in [Fig's DSL](./src/dsl)), we can conserve and arguably improve on the ergonomic properties of writing Ansible's YAML. For example, the common task of moving items into a backup directory before installing their replacements can be extracted into [an "operation"](./src/dsl/operations/backup.ts), and [the call-site becomes](https://github.com/wincent/wincent/blob/0e53ae37fa3306e8d8ff2b211854dfcce17fffba/aspects/dotfiles/index.ts#L55-L63):

```typescript
task('move originals to ~/.backups', async () => {
  const files = [...variable.paths('files'), ...variable.paths('templates')];

  for (const file of files) {
    const src = file.strip('.erb');

    await backup({src});
  }
});
```

An even [simpler example](https://github.com/wincent/wincent/blob/0e53ae37fa3306e8d8ff2b211854dfcce17fffba/aspects/vim/index.ts#L27-L33) can be found in [the "vim" aspect](https://github.com/wincent/wincent/tree/0e53ae37fa3306e8d8ff2b211854dfcce17fffba/aspects/vim) (simpler, because it doesn't deal with any templates that have an ".erb" extension):

```typescript
task('move originals to ~/.backups', async () => {
  const files = variable.paths('files');

  for (const src of files) {
    await backup({src});
  }
});
```

To understand this, you need only understand TypeScript (or really, just JavaScript) syntax, unlike the Ansible example, which requires you to know YAML, Jinja2, Python, and the internal logic of how they are all layered together.

### On Ansible's appropriateness for the task

All of the above is not to say that Ansible is a bad tool — I use it in other contexts quite productively, to manage remote hosts, for instance — but that it might not be the best fit for dotfile management and configuration of a single local machine.

## Overall structure

A Fig configuration repository (or overlay) is organized as follows:

- Configuration is divided into `aspects/<name>/` directories that contain:
  - A TypeScript `index.ts` that defines tasks, handlers, and derived variables to be executed.
  - An `aspect.json` or `aspect.ts` file that contains metadata, such as a `description` and (optional) `variables`.
  - An (optional) `files` directory containing resources to be copied, symlinked, or otherwise manipulated.
  - An (optional) `templates` directory containing ERB templates to be dynamically generated.
  - An (optional) `support` directory for helper scripts and other supporting files.
- A top-level `fig.config.ts` declares:
  - Supported platforms (eg. `"darwin"`, `"linux"`, `"linux.debian"`) plus their related aspects and variables.
  - Optional profiles (eg. `"personal"`) along with their associated variables and hostname patterns.
  - Default variables that apply in the absence of more specific settings (see ["Variables"](#variables) for more details).
- An optional top-level `variables.ts` computes dynamic global variables.

## Concepts

Things are broadly modeled on Ansible, but simplified to reflect that while Ansible orchestrates multiple (likely remote) hosts, Fig configures one local machine at a time:

| Ansible                                                                                                                          | Fig                                                                                                            |
| -------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| **Hosts:** Machines to be configured (possibly remote)                                                                           | n/a (always the current, local machine)                                                                        |
| **Groups:** Collections of hosts, so you can conveniently target multiple hosts without having to address each one individually  | **Profiles & Overlays:** Hostname-matched profiles and layered overlay repositories                            |
| **Inventory:** A list of hosts (or groups of hosts) to be managed                                                                | n/a (`fig.config.ts` maps hostnames to profiles, and `~/.config/fig/config.json` selects overlays per machine) |
| **Roles:** Capabilities that a host can have (eg. webserver, file-server etc)                                                    | **Aspects:** Logical groups of functionality to be configured (eg. dotfiles, nvim etc)                         |
| **Tasks:** Operations to perform (eg. installing a package, writing a file)                                                      | **Tasks:** Same as Ansible.                                                                                    |
| **Handlers:** Side effects that run (eg. restarting a service) if a task made a change to the system (eg. writing a config file) | **Handlers:** Same as Ansible.                                                                                 |
| **Plays:** A mapping between hosts (or groups) and the tasks to be performed on them                                             | n/a (it's just a file containing tasks)                                                                        |
| **Playbooks:** Lists of plays                                                                                                    | n/a (`fig.config.ts` maps each platform to the aspects that should run on that platform)                       |
| **Tags:** Keywords that can be applied to tasks and roles, useful for selecting them to be run                                   | n/a (not needed)                                                                                               |
| **Facts:** (Inferred) attributes of hosts                                                                                        | **Attributes:** Same as Ansible, but with a better name                                                        |
| **Vars:** (Declared) values that can be assigned to groups, hosts or roles                                                       | **Variables:** Same as Ansible, belonging to projects, profiles, platforms, overlays, and aspects              |
| **Modules:** Units of code that implement operations (ie. these are what tasks use to actually do the work)                      | **Operations:** Code for performing operations                                                                 |
| **Templates:** Jinja templates with embedded Python and "filters"                                                                | **Templates:** ERB templates with embedded JavaScript                                                          |
| **Files:** Raw files that can be copied using modules                                                                            | **Files:** Raw files that can be copied or symlinked using operations                                          |
| **Syntax:** YAML with interpolated Jinja syntax containing Python and variables                                                  | **Syntax:** TypeScript and (plain) JSON                                                                        |

## Operations

Fig implements a simplified, tiny subset [of Ansible's nearly 3,400 "modules"](https://docs.ansible.com/ansible/latest/modules/list_of_all_modules.html) (in Fig, called ["operations"](./src/dsl/operations)) necessary for configuring a single system in a basic way:

| Fig operation                                | Ansible module                                                                           |
| -------------------------------------------- | ---------------------------------------------------------------------------------------- |
| [backup](./src/dsl/operations/backup.ts)     | n/a                                                                                      |
| [command](./src/dsl/operations/command.ts)   | [command](https://docs.ansible.com/ansible/latest/modules/command_module.html)           |
| [cron](./src/dsl/operations/cron.ts)         | [cron](https://docs.ansible.com/ansible/latest/modules/cron_module.html)                 |
| [defaults](./src/dsl/operations/defaults.ts) | [osx_defaults](https://docs.ansible.com/ansible/latest/modules/osx_defaults_module.html) |
| [fetch](./src/dsl/operations/fetch.ts)       | [get_url](https://docs.ansible.com/ansible/latest/modules/get_url_module.html)           |
| [file](./src/dsl/operations/file.ts)         | [file](https://docs.ansible.com/ansible/latest/modules/file_module.html)                 |
| [line](./src/dsl/operations/line.ts)         | [lineinfile](https://docs.ansible.com/ansible/latest/modules/lineinfile_module.html)     |
| [template](./src/dsl/operations/template.ts) | [template](https://docs.ansible.com/ansible/latest/modules/template_module.html)         |

## Parallel execution

With `--parallel`, aspects in a nested array in `fig.config.ts` run concurrently; separate entries remain sequential, and tasks and handlers within an aspect remain sequential. `--step` and `--start-at-task` force sequential execution, even with `--parallel`.

On failure, Fig stops starting further tasks and handlers, waits for active work in the batch to settle, then reports the summary and exits. This does not cancel or roll back an active task. Parallel aspects must still avoid conflicting writes to shared resources such as files, crontabs, or package-manager state. Tasks must await all work they start.

## Variables

Because Fig tasks are defined using TypeScript, you can define and use variables just like you would in any TypeScript program. As built-in language features, these follow the lexical scoping rules that you would expect to apply to `const` and `let`.

Additionally, there is a higher-level representation of variables that can be accessed by the DSL. This enables variables to be defined at various levels of abstraction (for example, as a project-wide default, or an aspect-specific one), with a well-defined precedence that ensures that the "most local" definition wins. Variable access is always explicit, either by a call to [the `variable()` API](./src/dsl/variable.ts), or by accessing the `variables` object from inside templates.

The levels are, from lowest to highest precedence (with higher-precedence overlays overriding lower roots within each level):

| Kind             | Description                                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------------------------ |
| Base             | Currently `profile`, set to the matched profile name or `null`                                                     |
| Attributes       | Derived from the system using [the `Attributes` class](./src/Attributes.ts) (`home`, `platform`, `username`, etc.) |
| Defaults         | Top-level `variables` in `fig.config.ts`                                                                           |
| Profile          | Per-profile `variables` in `fig.config.ts`                                                                         |
| Platform         | Per-platform `variables` in `fig.config.ts`                                                                        |
| Dynamic          | Calculated in top-level `variables.ts` across active roots                                                         |
| Aspect (static)  | Defined in `aspects/*/aspect.json` or `aspects/*/aspect.ts` across active roots                                    |
| Aspect (derived) | Derived using [the `variables()` API](./src/dsl/variables.ts) (chained across base and overlays)                   |

Inside an aspect's `variables()` callback, both the callback argument and `variable()` expose levels 1 through 7 (plus any earlier overlay's derived values). The callback's returned overrides are merged afterward to produce the final task variables. Derived variables can also read and merge resources from all active roots via `resource.allFiles()`/`allTemplates()` and `mergePaths()` (see ["Merging static files"](#merging-static-files)). During derivation, tasks, and handlers, Fig scopes the aspect identity and variables to the current async execution; tasks and handlers also have a scoped task name. Shared helpers and async work started in that scope see the same context, without leaking it between parallel aspects. Outside execution, variable lookups use global variables. Custom callback queues must preserve their callers' async context, as Fig's [`lock()`](./src/lock.ts) does.

## Extensibility

Because Fig is written in TypeScript, and tasks are defined in TypeScript files, extending the Fig DSL is a simple matter of writing and using new functions.

Fig ships [`createConditions()`](./src/dsl/conditions.ts) so any repository or overlay can define its own typed `is()`, `when()`, and `not()` predicates (AND at top level, OR for nested arrays):

```ts
import {attributes, createConditions, variable} from '@wincent/fig';

export const {is, not, when} = createConditions({
  darwin: () => attributes.platform === 'darwin',
  linux: () => attributes.platform === 'linux',
  personal: () => variable('profile') === 'personal',
  wincent: () => variable('identity') === 'wincent',
});
```

These can then be used to guard tasks declaratively:

```ts
task('create ~/Library/Cron', when('wincent', 'personal'), async () => {
  await file({
    path: '~/Library/Cron',
    state: 'directory',
  });
});
```

or inline inside a task:

```ts
if (is('linux')) {
  await file({path: '~/share', state: 'directory'});
  await file({path: '~/share/terminfo', state: 'directory'});
} else {
  await file({path: '~/.terminfo', state: 'directory'});
}
```

## Development

See [CONTRIBUTING.md](./CONTRIBUTING.md) for initial Jujutsu clone and remote setup.

```sh
npm install
bin/tsc --isolatedDeclarations
bin/test
bin/check-format
```

The [`aspects/meta/`](./aspects/meta/) aspect is Fig's own integration test suite and runs automatically as part of `bin/test` (or standalone with `bin/fig install --root=. --no-overlays meta`).

## History

0. **2009**: Originally, the dotfiles repo was just a [collection of files](https://github.com/wincent/wincent/tree/61a7e2a830edb757c59e542039131e671da8b154) with no installation script.
1. **2011-2015**: I [created a `bootstrap.rb` script](https://github.com/wincent/wincent/commit/e29b2818c487529eb4e7662a23df56445b448fe3) ([final version here](https://github.com/wincent/wincent/blob/94fb4d50243b97cd0c92a5691ac430353a5299a0/bootstrap.rb)) for performing set-up.
2. **2015**: I [briefly experimented](https://github.com/wincent/wincent/commit/4efdb1f97685bf735b068835adced059cd721096) with using a `Makefile` ([final version here](https://github.com/wincent/wincent/blob/01b37a546b92f60e659a8153067353d58805a009/Makefile)).
3. **2015-2020**: I [switched to Ansible](https://github.com/wincent/wincent/commit/375f27a6ea6fdd78fcf6614d3af5335da7a9f5ef) (completing the transition in [cd98e9aaab](https://github.com/wincent/wincent/commit/cd98e9aaab82b1983aeab839d4f28260d6e19919)).
4. **2020-2026**: I started [feeling misgivings about the size of the dependency graph](https://github.com/wincent/wincent/issues/82) and in truth I was probably using less than 1% of Ansible's functionality, so I built Fig inside `wincent/wincent` as a set of self-contained TypeScript scripts with no runtime dependencies outside the Node.js standard library. A representative "final state" of the Ansible-powered implementation can be seen [here](https://github.com/wincent/wincent/tree/9a491bd2937fcd81f91115de8c61a75fe78e7c88).
5. **2026-present**: Extracted Fig into this standalone repository (`@wincent/fig`, [wincent#92](https://github.com/wincent/wincent/issues/92)) with first-class overlay support so public, private, and corporate dotfiles repositories can compose cleanly without duplicating the framework.

Because I needed a name to refer to this "set of scripts", it's called Fig (a play on "Config").
