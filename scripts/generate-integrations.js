import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputRoot = path.join(root, 'dist', 'integrations');
const packageJson = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf-8'));

function insideRoot(target) {
  const relative = path.relative(root, target);
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative);
}

async function copy(source, target) {
  await fs.cp(source, target, {
    recursive: true,
    filter: (candidate) => {
      const parts = path.resolve(candidate).split(path.sep);
      return !parts.includes('__pycache__') && !candidate.endsWith('.pyc');
    }
  });
}

async function replaceTokens(directory) {
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      await replaceTokens(target);
    } else {
      const content = await fs.readFile(target, 'utf-8');
      await fs.writeFile(target, content.replaceAll('__VERSION__', packageJson.version), 'utf-8');
    }
  }
}

async function addRuntime(pluginRoot) {
  await copy(path.join(root, 'self-improvement', 'src'), path.join(pluginRoot, 'src'));
  await fs.mkdir(path.join(pluginRoot, 'bin'), { recursive: true });
  await fs.copyFile(
    path.join(root, 'self-improvement', 'bin', 'harness-evolve'),
    path.join(pluginRoot, 'bin', 'harness-evolve')
  );
  await fs.writeFile(path.join(pluginRoot, 'package.json'), JSON.stringify({
    name: 'harness-ranger-integration-runtime',
    version: packageJson.version,
    private: true,
    type: 'module'
  }, null, 2), 'utf-8');
}

async function addSkill(pluginRoot) {
  await copy(
    path.join(root, 'integrations', 'shared', 'skills', 'harness-evolve'),
    path.join(pluginRoot, 'skills', 'harness-evolve')
  );
}

if (!insideRoot(outputRoot)) throw new Error('Refusing to generate outside the repository');
await fs.rm(outputRoot, { recursive: true, force: true });
await fs.mkdir(outputRoot, { recursive: true });

const claudeRoot = path.join(outputRoot, 'claude');
const claudePlugin = path.join(claudeRoot, 'plugins', 'harness-ranger');
await copy(path.join(root, 'integrations', 'templates', 'claude', 'harness-ranger'), claudePlugin);
await fs.mkdir(path.join(claudeRoot, '.claude-plugin'), { recursive: true });
await fs.copyFile(
  path.join(root, 'integrations', 'templates', 'claude', 'marketplace.json'),
  path.join(claudeRoot, '.claude-plugin', 'marketplace.json')
);
await addRuntime(claudePlugin);
await addSkill(claudePlugin);

const codexRoot = path.join(outputRoot, 'codex');
const codexPlugin = path.join(codexRoot, 'plugins', 'harness-ranger');
await copy(path.join(root, 'integrations', 'templates', 'codex', 'harness-ranger'), codexPlugin);
await fs.writeFile(path.join(codexRoot, 'marketplace.json'), JSON.stringify({
  name: 'harness-ranger',
  interface: { displayName: 'HarnessRanger' },
  plugins: [{
    name: 'harness-ranger',
    source: { source: 'local', path: './plugins/harness-ranger' },
    policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' },
    category: 'Productivity'
  }]
}, null, 2), 'utf-8');
await addRuntime(codexPlugin);
await addSkill(codexPlugin);

const hermesRoot = path.join(outputRoot, 'hermes', 'harness-ranger');
await copy(path.join(root, 'integrations', 'templates', 'hermes', 'harness-ranger'), hermesRoot);
await addRuntime(hermesRoot);
await addSkill(hermesRoot);

const openclawRoot = path.join(outputRoot, 'openclaw');
await fs.mkdir(openclawRoot, { recursive: true });
await fs.writeFile(path.join(openclawRoot, 'integration.json'), JSON.stringify({
  host: 'openclaw',
  version: packageJson.version,
  package: packageJson.name,
  entrypoint: '../../../index.js'
}, null, 2), 'utf-8');

await replaceTokens(outputRoot);
process.stdout.write(`Generated integrations for ${packageJson.version}\n`);
