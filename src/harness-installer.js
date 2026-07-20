import { spawnSync } from 'child_process';
import crypto from 'crypto';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

export const HARNESS_HOSTS = Object.freeze(['openclaw', 'claude', 'codex', 'hermes']);

async function exists(target) {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

export function defaultCommandExists(command) {
  const result = spawnSync(command, ['--version'], { stdio: 'ignore', shell: false });
  return !result.error && result.status === 0;
}

export async function detectHarnesses(options = {}) {
  const home = path.resolve(options.home ?? os.homedir());
  const workspace = path.resolve(options.workspace ?? process.cwd());
  const hermesHome = path.resolve(
    options.hermesHome ?? (options.home === undefined ? process.env.HERMES_HOME : null) ?? path.join(home, '.hermes')
  );
  const commandExists = options.commandExists ?? defaultCommandExists;
  const definitions = {
    openclaw: { command: 'openclaw', paths: [path.join(home, '.openclaw')] },
    claude: { command: 'claude', paths: [path.join(home, '.claude'), path.join(workspace, '.claude')] },
    codex: { command: 'codex', paths: [path.join(home, '.codex'), path.join(workspace, '.codex')] },
    hermes: { command: 'hermes', paths: [hermesHome, path.join(workspace, '.hermes')] }
  };
  const results = [];
  for (const host of HARNESS_HOSTS) {
    const definition = definitions[host];
    const evidence = [];
    if (commandExists(definition.command)) evidence.push(`command:${definition.command}`);
    for (const candidate of definition.paths) {
      if (await exists(candidate)) evidence.push(`path:${candidate}`);
    }
    if (evidence.length > 0) {
      results.push({ host, confidence: evidence.some((item) => item.startsWith('command:')) ? 'high' : 'medium', evidence });
    }
  }
  return results;
}

async function hashTree(root) {
  const hash = crypto.createHash('sha256');
  async function visit(directory) {
    const entries = await fs.readdir(directory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const target = path.join(directory, entry.name);
      const relative = path.relative(root, target).replaceAll('\\', '/');
      hash.update(relative);
      if (entry.isDirectory()) await visit(target);
      else hash.update(await fs.readFile(target));
    }
  }
  await visit(root);
  return hash.digest('hex');
}

async function writeJsonAtomic(target, value) {
  await fs.mkdir(path.dirname(target), { recursive: true });
  const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf-8');
  await fs.rename(temporary, target);
}

async function loadJson(target, fallback) {
  try {
    return JSON.parse(await fs.readFile(target, 'utf-8'));
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

function receiptPath(scope, home, workspace) {
  return path.join(scope === 'project' ? workspace : home, '.harness-ranger', 'installations.json');
}

function ensureRemovalTarget(target, home, workspace) {
  const resolved = path.resolve(target);
  const roots = [path.resolve(home), path.resolve(workspace)];
  if (!roots.some((root) => resolved.startsWith(`${root}${path.sep}`))) {
    throw new Error(`Refusing to remove path outside installation roots: ${resolved}`);
  }
}

function run(commandRunner, command, args, actions, dryRun) {
  actions.push({ type: 'command', command, args });
  if (dryRun) return;
  const result = commandRunner(command, args);
  if (result?.status !== 0) throw new Error(`${command} exited with status ${result?.status ?? 1}`);
}

function defaultRunner(command, args) {
  return spawnSync(command, args, { stdio: 'inherit', shell: false });
}

async function copyBundle(source, target, actions, dryRun, expectedHash) {
  if (await exists(target)) {
    if (!expectedHash) throw new Error(`Refusing to overwrite an unmanaged installation: ${target}`);
    if (await hashTree(target) !== expectedHash) {
      throw new Error(`Refusing to overwrite a modified installation: ${target}`);
    }
  }
  actions.push({ type: 'copy', source, target });
  if (dryRun) return null;
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.rm(target, { recursive: true, force: true });
  await fs.cp(source, target, { recursive: true });
  return hashTree(target);
}

async function mergeCodexMarketplace(target, pluginPath, marketplaceName, actions, dryRun) {
  const marketplace = await loadJson(target, {
    name: marketplaceName,
    interface: { displayName: marketplaceName === 'personal' ? 'Personal' : 'HarnessRanger Local' },
    plugins: []
  });
  const entry = {
    name: 'harness-ranger',
    source: { source: 'local', path: pluginPath },
    policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' },
    category: 'Productivity'
  };
  marketplace.plugins = (marketplace.plugins ?? []).filter((item) => item.name !== 'harness-ranger');
  marketplace.plugins.push(entry);
  actions.push({ type: 'merge', target, entry });
  if (!dryRun) await writeJsonAtomic(target, marketplace);
  return marketplace.name;
}

async function removeCodexMarketplace(target, actions, dryRun) {
  const marketplace = await loadJson(target, null);
  if (!marketplace) return;
  const plugins = (marketplace.plugins ?? []).filter((item) => item.name !== 'harness-ranger');
  if (plugins.length === (marketplace.plugins ?? []).length) return;
  marketplace.plugins = plugins;
  actions.push({ type: 'unmerge', target, name: 'harness-ranger' });
  if (!dryRun) await writeJsonAtomic(target, marketplace);
}

export async function setupHarness(host, options = {}) {
  if (!HARNESS_HOSTS.includes(host)) throw new Error(`Unsupported harness: ${host}`);
  const scope = options.scope ?? 'user';
  if (!['user', 'project'].includes(scope)) throw new Error(`Invalid scope: ${scope}`);
  if (host === 'openclaw' && scope !== 'user') throw new Error('OpenClaw supports user scope only');
  const home = path.resolve(options.home ?? os.homedir());
  const workspace = path.resolve(options.workspace ?? process.cwd());
  const packageRoot = path.resolve(options.packageRoot ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
  const version = options.version ?? JSON.parse(await fs.readFile(path.join(packageRoot, 'package.json'), 'utf-8')).version;
  const dist = path.join(packageRoot, 'dist', 'integrations');
  const actions = [];
  const dryRun = options.dryRun ?? false;
  const commandRunner = options.commandRunner ?? defaultRunner;
  const receiptFile = receiptPath(scope, home, workspace);
  const receipts = await loadJson(receiptFile, { schemaVersion: 1, installations: {} });
  const receiptKey = `${host}:${scope}`;
  const previous = receipts.installations[receiptKey];
  let installedPath = null;
  let installedHash = null;

  if (!await exists(path.join(dist, host))) throw new Error('Generated integrations are missing; run npm run generate:integrations');

  if (host === 'openclaw') {
    run(commandRunner, 'openclaw', ['plugins', 'install', `@synchronic1/harness-ranger@${version}`], actions, dryRun);
    run(commandRunner, 'openclaw', ['plugins', 'enable', 'harness-ranger'], actions, dryRun);
    if (options.restart) run(commandRunner, 'openclaw', ['gateway', 'restart'], actions, dryRun);
  } else if (host === 'claude') {
    const root = path.join(scope === 'project' ? workspace : home, '.harness-ranger', 'integrations', 'claude');
    installedPath = root;
    installedHash = await copyBundle(path.join(dist, 'claude'), root, actions, dryRun, previous?.installedHash);
    run(commandRunner, 'claude', ['plugin', 'marketplace', 'add', root, '--scope', scope], actions, dryRun);
    run(commandRunner, 'claude', ['plugin', 'install', 'harness-ranger@harness-ranger', '--scope', scope], actions, dryRun);
  } else if (host === 'codex') {
    const base = scope === 'project' ? workspace : home;
    installedPath = path.join(base, 'plugins', 'harness-ranger');
    installedHash = await copyBundle(
      path.join(dist, 'codex', 'plugins', 'harness-ranger'),
      installedPath,
      actions,
      dryRun,
      previous?.installedHash
    );
    const marketplacePath = path.join(base, '.agents', 'plugins', 'marketplace.json');
    const marketplaceName = await mergeCodexMarketplace(
      marketplacePath,
      './plugins/harness-ranger',
      options.marketplaceName ?? (scope === 'project' ? 'local-repo' : 'personal'),
      actions,
      dryRun
    );
    run(commandRunner, 'codex', ['plugin', 'add', `harness-ranger@${marketplaceName}`], actions, dryRun);
  } else {
    const hermesHome = path.resolve(
      options.hermesHome ?? (options.home === undefined ? process.env.HERMES_HOME : null) ?? path.join(home, '.hermes')
    );
    installedPath = path.join(scope === 'project' ? path.join(workspace, '.hermes') : hermesHome, 'plugins', 'harness-ranger');
    installedHash = await copyBundle(
      path.join(dist, 'hermes', 'harness-ranger'),
      installedPath,
      actions,
      dryRun,
      previous?.installedHash
    );
    run(commandRunner, 'hermes', ['plugins', 'enable', 'harness-ranger'], actions, dryRun);
    if (scope === 'project') actions.push({ type: 'requirement', environment: 'HERMES_ENABLE_PROJECT_PLUGINS=1' });
  }

  if (!dryRun) {
    receipts.installations[receiptKey] = {
      host, scope, version, installedPath, installedHash, installedAt: new Date().toISOString()
    };
    await writeJsonAtomic(receiptFile, receipts);
  }
  return { host, scope, version, dryRun, actions, receipt: receiptFile };
}

export async function uninstallHarness(host, options = {}) {
  if (!HARNESS_HOSTS.includes(host)) throw new Error(`Unsupported harness: ${host}`);
  const scope = options.scope ?? 'user';
  const home = path.resolve(options.home ?? os.homedir());
  const workspace = path.resolve(options.workspace ?? process.cwd());
  const dryRun = options.dryRun ?? false;
  const commandRunner = options.commandRunner ?? defaultRunner;
  const target = receiptPath(scope, home, workspace);
  const receipts = await loadJson(target, { schemaVersion: 1, installations: {} });
  const key = `${host}:${scope}`;
  const receipt = receipts.installations[key];
  if (!receipt) return { host, scope, removed: false, reason: 'not_installed', actions: [] };
  const actions = [];
  if (receipt.installedPath && await exists(receipt.installedPath)) {
    const currentHash = await hashTree(receipt.installedPath);
    if (currentHash !== receipt.installedHash) {
      return { host, scope, removed: false, reason: 'modified_files', actions };
    }
    ensureRemovalTarget(receipt.installedPath, home, workspace);
  }
  if (host === 'openclaw') {
    run(commandRunner, 'openclaw', ['plugins', 'uninstall', 'harness-ranger'], actions, dryRun);
  } else if (host === 'claude') {
    run(commandRunner, 'claude', ['plugin', 'uninstall', 'harness-ranger@harness-ranger', '--scope', scope], actions, dryRun);
    run(commandRunner, 'claude', ['plugin', 'marketplace', 'remove', 'harness-ranger', '--scope', scope], actions, dryRun);
  } else if (host === 'codex') {
    run(commandRunner, 'codex', ['plugin', 'remove', 'harness-ranger'], actions, dryRun);
    const base = scope === 'project' ? workspace : home;
    await removeCodexMarketplace(path.join(base, '.agents', 'plugins', 'marketplace.json'), actions, dryRun);
  } else {
    run(commandRunner, 'hermes', ['plugins', 'disable', 'harness-ranger'], actions, dryRun);
  }
  if (receipt.installedPath && await exists(receipt.installedPath)) {
    actions.push({ type: 'remove', target: receipt.installedPath });
    if (!dryRun) await fs.rm(receipt.installedPath, { recursive: true, force: true });
  }
  if (!dryRun) {
    delete receipts.installations[key];
    await writeJsonAtomic(target, receipts);
  }
  return { host, scope, removed: true, dryRun, actions };
}

export async function installationStatus(options = {}) {
  const scope = options.scope ?? 'user';
  const home = path.resolve(options.home ?? os.homedir());
  const workspace = path.resolve(options.workspace ?? process.cwd());
  return loadJson(receiptPath(scope, home, workspace), { schemaVersion: 1, installations: {} });
}
