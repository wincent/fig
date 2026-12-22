import * as process from 'node:process';

/**
 * The active base root directory. Updated by Fig when `Context.roots` is set
 * (prior to loading aspects).
 */
let currentRoot: string = process.cwd();

export function getRoot(): string {
  return currentRoot;
}

export function setRoot(directory: string): void {
  currentRoot = directory;
}

export {currentRoot as default};
