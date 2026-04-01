# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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

