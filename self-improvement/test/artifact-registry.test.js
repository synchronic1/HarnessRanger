/**
 * Artifact Registry Tests
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import { ArtifactRegistry } from '../src/artifact-registry.js';

describe('ArtifactRegistry', () => {
  let tmpDir;
  let registry;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'artifact-registry-'));

    const sectionDir = path.join(tmpDir, '.openclaw', 'sessions', 'prompt-sections');
    await fs.mkdir(sectionDir, { recursive: true });
    await fs.writeFile(
      path.join(sectionDir, 'tool_use_rules.md'),
      '---\nname: tool_use_rules\nversion: 1.0.0\nenabled: true\norder: 1\nowner: system\ntags:\n  - rules\ndescription: Rules for tools\n---\n\nWhen using tools, validate parameters.',
      'utf-8'
    );

    registry = new ArtifactRegistry({
      workspaceDir: tmpDir,
      sessionDir: path.join(tmpDir, '.openclaw', 'sessions'),
      outputDir: path.join(tmpDir, '.evolution', 'output')
    });
  });

  after(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('should list prompt sections', async () => {
    const sections = await registry.listPromptSections();
    assert.strictEqual(sections.length, 1);
    assert.strictEqual(sections[0].kind, 'prompt_section');
    assert.strictEqual(sections[0].name, 'tool_use_rules');
    assert.ok(sections[0].content.includes('validate parameters'));
  });

  it('should write an immutable evolved artifact with a manifest', async () => {
    const sections = await registry.listPromptSections();
    const outputPath = await registry.writeEvolvedArtifact(
      sections[0],
      'Evolved content',
      { baselineTokens: 10, evolvedTokens: 8, testPassed: true }
    );

    const content = await fs.readFile(outputPath, 'utf-8');
    assert.strictEqual(content, 'Evolved content');

    const sidecarPath = path.join(path.dirname(outputPath), 'manifest.json');
    const sidecar = JSON.parse(await fs.readFile(sidecarPath, 'utf-8'));
    assert.strictEqual(sidecar.metrics.baselineTokens, 10);
    assert.strictEqual(sidecar.metrics.testPassed, true);
  });
});
