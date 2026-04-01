# OpenClaw Package Standard

All OpenClaw-related packages (plugins, extensions, tools) must follow this standard before publication.

## Pre-Finalization Workflow

```bash
# 1. Ensure code quality
pnpm lint --fix
npm test  # if applicable

# 2. Check for vulnerabilities
npm audit

# 3. Verify OpenClaw-specific metadata
# - openclaw.plugin.json structure
# - package.json openclaw fields
# - configSchema validation

# 4. Test locally
openclaw plugins install @scope/package-name

# 5. Version bump & publish
npm version patch|minor|major
npm publish --access public
```

## Required Files for OpenClaw Plugins

```
├── .github/
│   ├── workflows/ci.yml          # CI/CD pipeline
│   ├── OPENCLAW_PACKAGE_STANDARD.md
│   └── CODEOWNERS
├── .husky/
│   └── pre-commit                # Linting checks
├── src/
│   ├── index.js                  # Main plugin code
│   └── **/*.js                   # Module files
├── bin/
│   └── setup-cli.js              # Optional: setup CLI
├── FINALIZATION.md               # Pre-release checklist
├── README.md                     # User documentation
├── LICENSE                       # MIT recommended
├── CHANGELOG.md                  # Version history
├── package.json                  # Package metadata
└── openclaw.plugin.json          # Plugin manifest
```

## Package.json Requirements

```json
{
  "name": "@scope/plugin-name",
  "version": "0.1.0",
  "type": "module",
  "main": "index.js",
  "license": "MIT",
  "openclaw": {
    "id": "plugin-name",
    "extensions": ["./index.js"],
    "hooks": {
      "agent.beforeToolExecution": "./index.js",
      "agent.afterToolExecution": "./index.js"
    },
    "version": ">=2026.3.0",
    "configSchema": {
      "type": "object",
      "properties": { /* your config */ },
      "required": []
    }
  },
  "scripts": {
    "lint": "eslint src/",
    "test": "node --test src/**/*.test.js"
  }
}
```

## OpenClaw.plugin.json Requirements

```json
{
  "id": "plugin-name",
  "name": "Plugin Name",
  "version": "0.1.0",
  "description": "...",
  "main": "index.js",
  "type": "module",
  "openclaw": {
    "minVersion": "2026.3.0",
    "hooks": {
      "beforeToolExecution": "beforeToolExecution",
      "afterToolExecution": "afterToolExecution"
    },
    "api": { /* exported functions */ },
    "config": { /* config documentation */ },
    "configSchema": {
      "type": "object",
      "properties": { /* your config */ },
      "required": []
    }
  }
}
```

## CI/CD Pipeline (7 Jobs)

All OpenClaw packages must have:

1. **Security Audit** - npm audit + secrets scan
2. **Lint & Format** - ESLint with auto-fix
3. **Security Validation** - Verify fixes from code review
4. **Unit Tests** - Node test runner
5. **Build Validation** - ESM syntax + JSON validation
6. **Quality Gate** - Block if any check fails
7. **Notify Ready** - Signal when safe to publish

## Pre-Commit Hook

Automatically runs `npm run lint --fix` before commits. Can be skipped with:
```bash
git commit --no-verify  # Not recommended
```

## Pre-Release Checklist

See `FINALIZATION.md` for complete checklist. Key items:

- [ ] All linting passes
- [ ] All tests pass
- [ ] Zero critical/high vulnerabilities
- [ ] OpenClaw metadata valid
- [ ] Plugin installs locally
- [ ] CHANGELOG updated
- [ ] Version bumped
- [ ] Ready to publish

## Publication

```bash
# Automatic after merging to main:
npm version patch
npm publish --access public

# Verify:
npm info @scope/plugin-name
```

## Support

- Docs: https://docs.openclaw.ai/plugins/architecture
- Issues: Create GitHub issue with `[openclaw]` prefix
- Examples: Check other OpenClaw plugins for reference
