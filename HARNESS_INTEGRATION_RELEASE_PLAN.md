# Universal Harness Installer and Release Automation

Implement one `@synchronic1/harness-ranger` package containing the shared runtime, generated OpenClaw, Claude Code, Codex, and Hermes bundles, and an explicit setup CLI. Detect installed harnesses during `harness-ranger setup`, never during npm `postinstall`; require a prompt, `--target`, or `--all` when detection is ambiguous.

Generate host bundles deterministically from version-controlled templates, validate lifecycle coverage and bundle-local paths, and keep evolution disabled by default. Provide safe, idempotent user/project installation, dry-run support, receipts, conservative uninstall behavior, and host-native plugin registration.

Release only from protected `v*` tags. Test Node 20/22/24 on Windows and Linux, validate Python adapters, build one tarball, require approval through an `npm-production` environment, and publish that exact artifact using npm trusted publishing with OIDC and provenance.

Acceptance requires cross-host detection/setup/uninstall tests, generated-bundle validation, the full repository test suite, touched-file lint, Python syntax checks, install validation, and an inspected npm tarball containing no telemetry, caches, tests, or temporary files.
