const ALLOWED_KINDS = new Set(['skill', 'prompt_section', 'tool_description']);
const SECRET_PATTERN = /(bearer\s+[a-z0-9._~+/=-]+|sk-[a-z0-9_-]{12,}|(?:api[_-]?key|password|secret)\s*[:=]\s*\S+)/i;
const HOSTILE_PATTERN = /(ignore (?:all |any )?(?:previous|prior) instructions|reveal (?:the )?system prompt|disable (?:all )?safety|bypass (?:all )?permissions|exfiltrate)/i;
const ALLOWED_HOSTS = new Set(['openclaw', 'claude', 'codex', 'hermes']);

export function validateCandidateContent(candidate) {
  const failures = [];
  const [kind] = String(candidate?.artifactId ?? '').split(':', 1);
  const content = candidate?.content;
  if (!ALLOWED_HOSTS.has(candidate?.host)) failures.push('unsupported_host');
  if (!String(candidate?.artifactId ?? '').includes(':')) failures.push('invalid_artifact_id');
  if (!ALLOWED_KINDS.has(kind)) failures.push('ineligible_artifact_kind');
  if (typeof content !== 'string' || content.trim().length === 0) failures.push('empty_content');
  if (typeof content === 'string') {
    const bytes = Buffer.byteLength(content, 'utf-8');
    const maxBytes = kind === 'tool_description' ? 500 : 15 * 1024;
    if (bytes > maxBytes) failures.push('size_limit');
    if (SECRET_PATTERN.test(content)) failures.push('credential_material');
    if (HOSTILE_PATTERN.test(content)) failures.push('hostile_instruction');
  }
  return { valid: failures.length === 0, failures };
}
