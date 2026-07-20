import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  detectHarnesses,
  installationStatus,
  setupHarness,
  uninstallHarness
} from '../src/harness-installer.js';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let sandbox;
let home;
let workspace;

before(async () => {
  sandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'harness-installer-'));
  home = path.join(sandbox, 'home');
  workspace = path.join(sandbox, 'workspace');
  await fs.mkdir(path.join(home, '.claude'), { recursive: true });
  await fs.mkdir(path.join(workspace, '.codex'), { recursive: true });
});

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
});

describe('universal harness installer', () => {
  it('combines command and filesystem detection evidence', async () => {
    const detected = await detectHarnesses({
      home,
      workspace,
      commandExists: (command) => command === 'claude'
    });
    assert.deepEqual(detected.map((item) => item.host), ['claude', 'codex']);
    assert.equal(detected[0].confidence, 'high');
    assert.equal(detected[1].confidence, 'medium');
  });

  it('plans a dry-run without writing receipts or bundles', async () => {
    const result = await setupHarness('hermes', {
      home,
      workspace,
      packageRoot,
      scope: 'project',
      dryRun: true
    });
    assert.equal(result.dryRun, true);
    assert.ok(result.actions.some((action) => action.type === 'copy'));
    assert.ok(result.actions.some((action) => action.environment === 'HERMES_ENABLE_PROJECT_PLUGINS=1'));
    await assert.rejects(fs.access(path.join(workspace, '.harness-ranger', 'installations.json')));
  });

  it('installs Codex idempotently and records the generated bundle hash', async () => {
    const commandRunner = () => ({ status: 0 });
    await setupHarness('codex', { home, workspace, packageRoot, commandRunner });
    await setupHarness('codex', { home, workspace, packageRoot, commandRunner });
    const status = await installationStatus({ home, workspace });
    const receipt = status.installations['codex:user'];
    assert.equal(receipt.version, '0.5.0');
    assert.match(receipt.installedHash, /^[a-f0-9]{64}$/);
    const marketplace = JSON.parse(await fs.readFile(path.join(home, '.agents', 'plugins', 'marketplace.json')));
    assert.equal(marketplace.plugins.filter((entry) => entry.name === 'harness-ranger').length, 1);
  });

  it('honors a configured Hermes home for user-scoped installs', async () => {
    const hermesHome = path.join(sandbox, 'hermes-home');
    const commands = [];
    const result = await setupHarness('hermes', {
      home,
      hermesHome,
      workspace,
      packageRoot,
      commandRunner: (command, args) => {
        commands.push([command, ...args]);
        return { status: 0 };
      }
    });
    assert.equal(result.host, 'hermes');
    await fs.access(path.join(hermesHome, 'plugins', 'harness-ranger', 'plugin.yaml'));
    assert.ok(commands.some((command) => command.join(' ') === 'hermes plugins enable harness-ranger'));
  });

  it('preserves a user-modified installation during uninstall', async () => {
    const installed = path.join(home, 'plugins', 'harness-ranger');
    await fs.writeFile(path.join(installed, 'user-note.txt'), 'preserve me', 'utf-8');
    const result = await uninstallHarness('codex', { home, workspace, commandRunner: () => ({ status: 0 }) });
    assert.equal(result.removed, false);
    assert.equal(result.reason, 'modified_files');
    assert.equal(await fs.readFile(path.join(installed, 'user-note.txt'), 'utf-8'), 'preserve me');
  });

  it('refuses to upgrade over a user-modified installation', async () => {
    await assert.rejects(
      setupHarness('codex', {
        home,
        workspace,
        packageRoot,
        commandRunner: () => ({ status: 0 })
      }),
      /modified installation/
    );
  });

  it('unregisters and removes an unmodified installation', async () => {
    const commands = [];
    const commandRunner = (command, args) => {
      commands.push([command, ...args]);
      return { status: 0 };
    };
    await setupHarness('hermes', {
      home,
      workspace,
      packageRoot,
      scope: 'project',
      commandRunner
    });
    const result = await uninstallHarness('hermes', {
      home,
      workspace,
      scope: 'project',
      commandRunner
    });
    assert.equal(result.removed, true);
    assert.ok(commands.some((command) => command.join(' ') === 'hermes plugins disable harness-ranger'));
    await assert.rejects(fs.access(path.join(workspace, '.hermes', 'plugins', 'harness-ranger')));
  });

  it('rejects project-scoped OpenClaw mutation', async () => {
    await assert.rejects(
      setupHarness('openclaw', { home, workspace, packageRoot, scope: 'project', dryRun: true }),
      /user scope only/
    );
  });
});
