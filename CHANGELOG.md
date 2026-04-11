# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.3] - 2026-04-11

### Fixed
- `PermissionContext.userHasPermission` now returns `true` for all authenticated users by default, matching the documented intent ("allow all authenticated users"). Previously it returned `false` for any user without an explicit `admin` role or per-tool permission grant, blocking every real tool call that reached the hook.
- `before_tool_call` hook now passes through immediately for internal sessions (heartbeat, cron, system) that have no user context, rather than falling back to an `anonymous` user ID that was then denied. OpenClaw's own `dmPolicy`/`groupPolicy`/`allowFrom` config handles external auth; harness-ranger should not second-guess it for system-originated calls.

## [0.3.2] - 2026-04-10

### Fixed
- Hook names updated for OpenClaw v2026.4+ compatibility: `before_tool_execution` → `before_tool_call`, `after_tool_execution` → `after_tool_call`. Previous names were silently ignored by the gateway, meaning no tool tracking or permission checks were applied.
- Added required `start()` method to registered service object. OpenClaw v2026.4+ requires plugin services to implement the service lifecycle API; missing it caused a `service.start is not a function` crash on every agent session start.

## [0.1.0] - 2026-04-01

### Added
- Initial release of HarnessRanger plugin
- Enhanced Tool Registry with semantic matching
- Permission-aware tool execution context
- Token-aware session management with compaction
- Structured streaming response pipeline
- GitHub Actions CI/CD workflow
- ESLint configuration and automation
- Comprehensive documentation

### Security
- Fixed path traversal vulnerability in SessionManager
- Added input validation for tool registration
- Implemented permission bypass protection
- Sanitize all sessionId parameters

### Known Limitations
- Rate limiting not yet implemented (TODO)
- Semantic matching uses keyword scoring (embeddings future enhancement)
- No persistent session storage (in-memory only)

