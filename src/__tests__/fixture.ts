import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Helper to get test fixtures irrespective of where we run from.
 */
export default function fixture(...components: Array<string>): string {
  return join(__dirname, '__fixtures__', ...components);
}
