import { JUDGE_PROFILES, normalizeJudgeConfig } from './llm-judge.js';

function profileFor(id) {
  const profile = JUDGE_PROFILES.find((candidate) => candidate.id === id);
  if (!profile) throw new TypeError(`Unknown judge profile: ${id}`);
  return profile;
}

function parseEndpoint(endpoint) {
  const url = new URL(endpoint);
  if (!['127.0.0.1', 'localhost', '::1'].includes(url.hostname)) {
    throw new TypeError('Local judge launcher requires a loopback endpoint');
  }
  return url;
}

/**
 * Build, but do not execute, a llama.cpp server invocation. The caller owns
 * installation and process lifecycle; this keeps the plugin dependency-free.
 */
export function buildLocalJudgeLaunchCommand(config = {}, options = {}) {
  const judge = normalizeJudgeConfig(config);
  if (!judge.backend.startsWith('local-')) {
    throw new TypeError('Local judge launcher only supports local-cpu or local-cuda');
  }
  const endpoint = parseEndpoint(judge.endpoint);
  const profile = profileFor(judge.profile);
  const threads = Number(options.threads ?? 4);
  if (!Number.isInteger(threads) || threads < 1 || threads > 128) {
    throw new TypeError('Judge threads must be an integer between 1 and 128');
  }
  const command = String(options.command ?? 'llama-server').trim();
  if (!command) throw new TypeError('Judge launcher command is required');
  const args = [
    '-hf', profile.repository,
    '-c', String(judge.maxContextTokens),
    '-np', String(judge.maxParallel),
    '--host', endpoint.hostname,
    '--port', endpoint.port || '8081'
  ];
  if (judge.backend === 'local-cpu') {
    args.push('-t', String(threads), '--n-gpu-layers', '0');
  } else {
    args.push('--n-gpu-layers', 'all', '--fit', 'on');
  }
  return {
    command,
    args,
    profile: {
      id: profile.id,
      displayName: profile.displayName,
      recommendedCudaVramMb: profile.recommendedCudaVramMb
    },
    endpoint: judge.endpoint,
    backend: judge.backend
  };
}
