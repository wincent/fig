import * as assert from 'node:assert';
import {realpathSync} from 'node:fs';
import * as path from 'node:path';
import * as process from 'node:process';

import ErrorWithMetadata from './ErrorWithMetadata.ts';
import buildAspectAliasMap from './buildAspectAliasMap.ts';
import {COLORS, LOG_LEVEL, log, nextLogLevel} from './console.ts';
import dedent from './dedent.ts';
import {existsSync, promises as fs, statSync} from './fs.ts';
import toPath from './path.ts';
import {readMergedAspect} from './readAspect.ts';
import readUserConfig from './readUserConfig.ts';
import stringify from './stringify.ts';
import {assertAspect} from './types/Project.ts';

import type {LogLevel} from './console.ts';
import type {Aspect} from './types/Project.ts';

export type Options = {
  check: boolean;
  command: 'install';
  excluded: Set<Aspect>;
  focused: Set<Aspect>;
  help: boolean;
  logLevel: LogLevel;
  overlays: Array<string>;
  parallel: boolean;
  root: string;
  startAt: {
    found: boolean;
    literal: string;
    fuzzy?: RegExp;
  };
  step: boolean;
};

const {bold} = COLORS;

export default async function getOptions(
  args: Array<string>,
): Promise<Options> {
  const options: Options = {
    check: false,
    command: 'install',
    excluded: new Set(),
    focused: new Set(),
    help: false,
    logLevel: LOG_LEVEL.INFO,
    overlays: [],
    parallel: false,
    root: '',
    startAt: {
      found: false,
      literal: '',
    },
    step: false,
  };

  if (args.length === 0 || args[0] === '-h' || args[0] === '--help') {
    await printTopLevelUsage();
    options.help = true;
    return options;
  }

  const command = args[0];
  if (command !== 'install') {
    throw new ErrorWithMetadata(
      `unrecognized command ${
        stringify(command)
      } - pass "--help" to see available commands`,
    );
  }

  let cliRoot: string | null = null;
  let cliOverlays: Array<string> | null = null;
  let showHelp = false;
  const aspectArgs: Array<string> = [];

  // Explode "-qt" (etc) to "-q", "-t".
  const explodedArgs = args.slice(1).flatMap((arg) => {
    if (arg.match(/^-[dhqstv]{2,}$/)) {
      return Array.from(arg.slice(1)).map((letter) => `-${letter}`);
    } else {
      return arg;
    }
  });

  while (explodedArgs.length) {
    const arg = explodedArgs.shift();
    assert.ok(arg);

    if (arg === '--check' || arg === '--dry-run') {
      // Support --check for Ansible compatibility and --dry-run because
      // of my Git muscle memory.
      options.check = true;
    } else if (arg === '--debug' || arg === '-d') {
      options.logLevel = LOG_LEVEL.DEBUG;
    } else if (arg === '--quiet' || arg === '-q') {
      options.logLevel = LOG_LEVEL.NOTICE;
    } else if (arg === '--help' || arg === '-h') {
      showHelp = true;
    } else if (arg === '--root') {
      const value = explodedArgs.shift()?.trim();
      if (!value || value.startsWith('-')) {
        throw new ErrorWithMetadata(`missing <path> for ${arg} switch`);
      }
      cliRoot = resolveDirectoryPath(value, 'root');
    } else if (arg.startsWith('--root=')) {
      const value = arg.slice('--root='.length).trim();
      if (!value) {
        throw new ErrorWithMetadata('missing <path> for --root= switch');
      }
      cliRoot = resolveDirectoryPath(value, 'root');
    } else if (arg === '--no-overlays') {
      cliOverlays = [];
    } else if (arg === '--overlay') {
      const value = explodedArgs.shift()?.trim();
      if (!value || value.startsWith('-')) {
        throw new ErrorWithMetadata(`missing <path> for ${arg} switch`);
      }
      cliOverlays = [...(cliOverlays ?? []), resolvePath(value)];
    } else if (arg.startsWith('--overlay=')) {
      const value = arg.slice('--overlay='.length).trim();
      if (!value) {
        throw new ErrorWithMetadata('missing <path> for --overlay= switch');
      }
      cliOverlays = [...(cliOverlays ?? []), resolvePath(value)];
    } else if (arg === '--overlays') {
      const value = explodedArgs.shift();
      if (value === undefined || value.startsWith('-')) {
        throw new ErrorWithMetadata(`missing <paths> for ${arg} switch`);
      }
      cliOverlays = parseOverlayList(value);
    } else if (arg.startsWith('--overlays=')) {
      cliOverlays = parseOverlayList(arg.slice('--overlays='.length));
    } else if (arg === '--parallel') {
      options.parallel = true;
    } else if (arg === '-s' || arg === '--start' || arg === '--start-at-task') {
      const task = explodedArgs.shift()?.trim();
      if (task === undefined) {
        throw new ErrorWithMetadata(
          `missing <aspect-or-task> pattern for ${arg} switch`,
        );
      } else if (task.startsWith('-')) {
        throw new ErrorWithMetadata(
          `invalid <aspect-or-task> pattern ${
            stringify(
              task,
            )
          } for ${arg} switch`,
        );
      }
      options.startAt.literal = task;
      options.startAt.fuzzy = fuzz(task);
    } else if (
      arg.startsWith('--start-at-task=') ||
      arg.startsWith('--start=')
    ) {
      const task = (
        arg.match(/^--start(?:-at-task)?=(['"])(.*)(\1)$/)?.[2] ??
          arg.match(/^--start(?:-at-task)?=(.*)/)?.[1] ??
          ''
      ).trim();
      options.startAt.literal = task;
      options.startAt.fuzzy = fuzz(task);
    } else if (arg === '--step') {
      options.step = true;
    } else if (arg === '--verbose' || arg === '-v') {
      options.logLevel = nextLogLevel(options.logLevel);
    } else if (arg.startsWith('-')) {
      throw new ErrorWithMetadata(
        `unrecognized argument ${
          stringify(
            arg,
          )
        } - pass "--help" to see allowed options`,
      );
    } else {
      aspectArgs.push(arg);
    }
  }

  const configuredOverlays = cliOverlays !== null
    ? cliOverlays
    : (await readUserConfig()).overlays;

  const validatedOverlays = configuredOverlays.map((overlay) =>
    resolveDirectoryPath(overlay, 'overlay')
  );

  // Base root resolution order:
  // 1. Explicit `--root=<dir>` if supplied.
  // 2. If `cwd` is already listed in `overlays`, keep the configured overlay
  //    order (don't promote a higher-precedence overlay ahead of the base root).
  // 3. Otherwise, `cwd` if it contains `fig.config.ts`.
  // 4. Otherwise, first entry in `overlays` (from CLI or `~/.config/fig/config.json`).
  let baseRoot: string | null = cliRoot;
  let remainingOverlays: Array<string> = validatedOverlays;

  if (!baseRoot) {
    const cwd = realpathSync(process.cwd());
    if (validatedOverlays.includes(cwd)) {
      baseRoot = validatedOverlays[0];
      remainingOverlays = validatedOverlays.slice(1);
    } else if (existsSync(path.join(cwd, 'fig.config.ts'))) {
      baseRoot = cwd;
    } else if (validatedOverlays.length) {
      baseRoot = validatedOverlays[0];
      remainingOverlays = validatedOverlays.slice(1);
    }
  }

  if (!baseRoot) {
    if (showHelp) {
      await printInstallUsage([]);
      options.help = true;
      return options;
    }
    throw new ErrorWithMetadata(
      'No Fig root found: run from a directory containing fig.config.ts, pass --root=<dir>, or configure overlays in ~/.config/fig/config.json',
    );
  }

  // Deduplicate overlays against baseRoot and against each other.
  const seenRoots = new Set<string>([baseRoot]);
  const dedupedOverlays: Array<string> = [];
  for (const overlay of remainingOverlays) {
    if (!seenRoots.has(overlay)) {
      seenRoots.add(overlay);
      dedupedOverlays.push(overlay);
    }
  }

  options.root = baseRoot;
  options.overlays = dedupedOverlays;

  const roots = [options.root, ...options.overlays];
  const discoveredNames = new Set<string>();

  for (const currentRoot of roots) {
    const directory = path.join(currentRoot, 'aspects');
    if (!existsSync(directory)) {
      continue;
    }
    const entries = await fs.readdir(directory, {withFileTypes: true});
    for (const entry of entries) {
      if (entry.isDirectory()) {
        discoveredNames.add(entry.name);
      }
    }
  }

  const aspects: Array<{
    name: string;
    description: string;
    aliases: ReadonlyArray<string>;
  }> = [];

  for (const name of [...discoveredNames].sort()) {
    const {description, aliases = []} = await readMergedAspect(roots, name);
    aspects.push({name, description, aliases});
  }

  if (showHelp) {
    await printInstallUsage(aspects);
    options.help = true;
    return options;
  }

  const aspectNames = new Set(aspects.map(({name}) => name));
  const aliasMap = buildAspectAliasMap(aspects);

  for (const arg of aspectArgs) {
    if (arg.startsWith('^') || arg.startsWith('!')) {
      const sliced = arg.slice(1);
      const resolved = aliasMap.get(sliced) ?? sliced;
      if (!aspectNames.has(resolved)) {
        throw new ErrorWithMetadata(
          `unrecognized aspect ${
            stringify(
              sliced,
            )
          } - pass "--help" to see full list`,
        );
      }
      assertAspect(resolved);
      options.excluded.add(resolved);
    } else {
      const resolved = aliasMap.get(arg) ?? arg;
      if (!aspectNames.has(resolved)) {
        throw new ErrorWithMetadata(
          `unrecognized aspect ${
            stringify(
              arg,
            )
          } - pass "--help" to see full list`,
        );
      }
      assertAspect(resolved);
      options.focused.add(resolved);
    }
  }

  return options;
}

function resolvePath(raw: string): string {
  return toPath(raw).expand.resolve.toString();
}

function resolveDirectoryPath(raw: string, label: string): string {
  const resolved = resolvePath(raw);
  try {
    const stats = statSync(resolved);
    if (!stats.isDirectory()) {
      throw new ErrorWithMetadata(
        `${label} path ${stringify(resolved)} is not a directory`,
      );
    }
    return realpathSync(resolved);
  } catch (error) {
    if (error instanceof ErrorWithMetadata) {
      throw error;
    }
    throw new ErrorWithMetadata(
      `${label} path ${stringify(resolved)} does not exist`,
      {cause: error},
    );
  }
}

function parseOverlayList(raw: string): Array<string> {
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map(resolvePath);
}

/**
 * Turn `value` into a fuzzy RegExp.
 *
 * eg. "foo bar baz" → /foo.*bar.*baz/
 */
function fuzz(value: string) {
  return new RegExp(
    ['', ...value.split(/\s+/).map((str) => RegExp.escape(str)), ''].join('.*'),
    'i',
  );
}

async function printTopLevelUsage() {
  await log(
    dedent`

      fig <command> [options]

      ${bold`Commands:`}

        install [options] [aspects...]
          Apply aspects from the configured root and overlays

      Run "fig install --help" for install options and available aspects.
    `,
  );
  await log();
}

async function printInstallUsage(
  aspects: Array<
    {name: string; description: string; aliases: ReadonlyArray<string>}
  >,
) {
  await log(
    dedent`

      fig install [options] [aspects...]

      ${bold`Options:`}

        -d/--debug
           --dry-run
        -f/--force    (not yet implemented)
        -h/--help
           --no-overlays
           --overlay <path>
           --overlays <path[,path...]>
           --parallel (experimental)
        -q/--quiet
           --root <path>
        -t/--test
        -v/--verbose  (repeat up to four times for more verbosity)
        -s/--start-at-task <aspect-or-task>
           --step

      ${bold`Aspects:`}
    `,
  );

  for (const {name, description, aliases} of aspects) {
    if (aliases.length === 0) {
      await log(`  ${name}`);
    } else if (aliases.length === 1) {
      await log(`  ${name} (alias: ${aliases[0]})`);
    } else {
      await log(`  ${name} (aliases: ${aliases.join(', ')})`);
    }
    await log(`    ${description}`);
  }

  await log();
}
