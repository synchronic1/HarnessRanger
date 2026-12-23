// Run every test file with explicit paths. Node 20's test runner does not
// expand globs, and neither does the Windows shell that npm uses.
// Extra arguments go to node: npm test -- --test-name-pattern="compact"
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = ['test', 'self-improvement/test'].flatMap(directory => {
  const found = readdirSync(path.join(root, directory))
    .filter(name => name.endsWith('.test.js'))
    .sort()
    .map(name => path.join(directory, name));
  if (found.length === 0) throw new Error(`No test files found in ${directory}`);
  return found;
});

// Files run one at a time: the Node 20 and 22 runners can fail with "Unable to
// deserialize cloned data" when parallel test files write to stdout.
const args = ['--test', '--test-concurrency=1', ...process.argv.slice(2), ...files];
const result = spawnSync(process.execPath, args, {
  cwd: root,
  stdio: 'inherit'
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
