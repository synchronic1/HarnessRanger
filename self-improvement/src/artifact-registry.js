/**
 * Artifact Registry
 *
 * Discovers, reads, and writes optimizable text artifacts in the harness-ranger
 * / OpenClaw ecosystem.
 *
 * Artifact kinds:
 *   - prompt_section: YAML+Markdown files under <sessionDir>/prompt-sections/
 *   - tool_description: metadata entries exported from a tool registry
 *   - prompt_section: the anti-pattern registry is treated as one joint section
 *
 * The registry never mutates source files in place. It writes to an output
 * directory and expects a human or CI process to promote the result.
 */

import fs from 'fs/promises';
import path from 'path';
import { createHash } from 'crypto';
import { EvolutionStore } from './evolution-store.js';

/**
 * @typedef {Object} Artifact
 * @property {string} id - Unique artifact identifier
 * @property {string} kind - 'prompt_section' | 'tool_description'
 * @property {string} name - Human-readable name
 * @property {string} sourcePath - Path to the current source artifact
 * @property {string} content - Optimizable text body
 * @property {object} metadata - Arbitrary metadata (YAML frontmatter, tool meta, etc.)
 */

/**
 * @typedef {Object} RegistryConfig
 * @property {string} workspaceDir - harness-ranger workspace root
 * @property {string} [sessionDir] - OpenClaw session dir (used to locate prompt-sections)
 * @property {string} [outputDir] - Where evolved artifacts are written
 */

export class ArtifactRegistry {
  /**
   * @param {RegistryConfig} config
   */
  constructor(config = {}) {
    this.workspaceDir = config.workspaceDir ?? process.cwd();
    this.sessionDir = config.sessionDir ?? path.join(this.workspaceDir, '.openclaw', 'sessions');
    this.outputDir = config.outputDir ?? path.join(this.workspaceDir, '.evolution', 'output');
    this.host = config.host ?? 'openclaw';
    this.store = config.store ?? new EvolutionStore({
      rootDir: config.storeDir ?? path.dirname(this.outputDir)
    });
  }

  /**
   * List all prompt section artifacts.
   *
   * @returns {Promise<Artifact[]>}
   */
  async listPromptSections() {
    const sectionDir = path.join(this.sessionDir, 'prompt-sections');
    const artifacts = [];

    try {
      const files = await fs.readdir(sectionDir);
      for (const file of files) {
        if (!file.endsWith('.md')) continue;

        const sourcePath = path.join(sectionDir, file);
        const raw = await fs.readFile(sourcePath, 'utf-8');
        const parsed = this._parseFrontmatter(raw);

        artifacts.push({
          id: `prompt_section:${parsed.metadata?.name ?? path.basename(file, '.md')}`,
          kind: 'prompt_section',
          name: parsed.metadata?.name ?? path.basename(file, '.md'),
          sourcePath,
          content: parsed.content,
          metadata: parsed.metadata ?? {}
        });
      }
    } catch (err) {
      if (err.code !== 'ENOENT') {
        console.error('[artifact-registry] Failed to list prompt sections:', err.message);
      }
    }

    return artifacts;
  }

  /**
   * List tool descriptions exported from an EnhancedToolRegistry instance.
   *
   * @param {Object} toolRegistry - An object with listTools() and updateToolMetadata()
   * @returns {Promise<Artifact[]>}
   */
  async listToolDescriptions(toolRegistry) {
    const artifacts = [];

    if (!toolRegistry || typeof toolRegistry.listTools !== 'function') {
      return artifacts;
    }

    for (const tool of toolRegistry.listTools()) {
      artifacts.push({
        id: `tool_description:${tool.name}`,
        kind: 'tool_description',
        name: tool.name,
        sourcePath: null,
        content: tool.description ?? '',
        metadata: tool
      });
    }

    return artifacts;
  }

  /**
   * List negative-example artifacts from the persisted registry file.
   *
   * @returns {Promise<Artifact[]>}
   */
  async listNegativeExamples() {
    const sourcePath = path.join(this.workspaceDir, 'self-improvement', 'registry', 'negative-examples.json');
    const artifacts = [];

    try {
      const raw = await fs.readFile(sourcePath, 'utf-8');
      const examples = JSON.parse(raw);

      artifacts.push({
        id: 'prompt_section:negative_examples',
        kind: 'prompt_section',
        name: 'negative_examples',
        sourcePath,
        content: examples.map((example) => this._negativeExampleToText(example)).join('\n\n'),
        metadata: { exampleCount: examples.length }
      });
    } catch (err) {
      if (err.code !== 'ENOENT') {
        console.error('[artifact-registry] Failed to load negative examples:', err.message);
      }
    }

    return artifacts;
  }

  /**
   * Discover all artifacts of all known kinds.
   *
   * @param {Object} [toolRegistry]
   * @returns {Promise<Artifact[]>}
   */
  async listAll(toolRegistry) {
    const sections = await this.listPromptSections();
    const tools = await this.listToolDescriptions(toolRegistry);
    const examples = await this.listNegativeExamples();
    return [...sections, ...tools, ...examples];
  }

  /**
   * Write an evolved artifact to the output directory.
   *
   * @param {Artifact} artifact
   * @param {string} evolvedContent
   * @param {object} [metrics={}]
   * @returns {Promise<string>} path to the written file
   */
  async writeEvolvedArtifact(artifact, evolvedContent, metrics = {}) {
    const sourceHash = createHash('sha256').update(artifact.content ?? '').digest('hex');
    const manifest = await this.store.putCandidate({
      host: this.host,
      artifactId: artifact.id,
      sourceHash,
      content: evolvedContent,
      metrics
    });
    return path.join(this.store.objectsDir, manifest.version, 'content.txt');
  }

  /**
   * Parse a YAML frontmatter block from a Markdown file.
   * @private
   */
  _parseFrontmatter(fileContent) {
    const match = fileContent.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
    if (!match) {
      return { metadata: null, content: fileContent };
    }

    const metadata = Object.create(null);
    const lines = match[1].split('\n');
    let currentKey = null;

    for (const line of lines) {
      const trimmed = line.trimEnd();
      const listMatch = trimmed.match(/^\s*-\s+(.+)$/);
      if (listMatch && currentKey) {
        if (!Array.isArray(metadata[currentKey])) {
          metadata[currentKey] = [];
        }
        metadata[currentKey].push(this._parseYamlScalar(listMatch[1].trim()));
        continue;
      }

      const kvMatch = trimmed.match(/^(\w[\w_-]*):\s*(.*)$/);
      if (kvMatch) {
        currentKey = kvMatch[1];
        metadata[currentKey] = this._parseYamlScalar(kvMatch[2].trim());
      }
    }

    return { metadata, content: match[2].trimEnd() };
  }

  /**
   * @private
   */
  _parseYamlScalar(value) {
    if (value === 'true') return true;
    if (value === 'false') return false;
    if (value === 'null' || value === '~') return null;
    if (/^-?\d+$/.test(value)) return parseInt(value, 10);
    if (/^-?\d+\.\d+$/.test(value)) return parseFloat(value);
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      return value.slice(1, -1);
    }
    return value;
  }

  /**
   * Convert a negative example record to an optimizable text block.
   * @private
   */
  _negativeExampleToText(example) {
    return [
      `## ${example.name}`,
      '',
      `Category: ${example.category}`,
      '',
      'DON\'T:',
      example.bad,
      '',
      'DO:',
      example.good,
      '',
      'RATIONALE:',
      example.rationale
    ].join('\n');
  }
}
