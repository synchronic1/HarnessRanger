# OpenClaw Integration Status

## Current Limitation

HarnessRanger v0.1.6+ cannot be installed via `openclaw plugins install` due to a validation error in OpenClaw v2026.3.31:

```
Error: Config validation failed: plugins: plugin: plugin manifest requires configSchema
```

## Status

- ✅ Plugin code: Fully functional
- ✅ NPM package: Published and ready
- ✅ Manifest files: Contains `configSchema` in both `package.json` and `openclaw.plugin.json`
- ✅ Pre-commit hooks: Linting passes
- ⏳ OpenClaw installation: Blocked by validation error

## Root Cause Analysis

OpenClaw v2026.3.31's plugin validator expects `configSchema` but rejects the plugin even when:
- `configSchema` is present in `package.json` openclaw metadata ✓
- `configSchema` is present in `openclaw.plugin.json` ✓
- JSON schema is valid (type: object, properties: {...}, required: []) ✓
- Extension points to valid file (`./index.js`) ✓

The error occurs during plugin install validation, before the plugin is even fully loaded.

## Workaround (Until OpenClaw Fix)

### Option 1: Manual Hook Registration (CLI)
```bash
# Instead of using openclaw plugins install, manually register the plugin:
npm install @synchronic1/harness-ranger
harness-ranger-setup  # Manual config setup
```

### Option 2: Direct Config Entry
Edit `~/.openclaw/openclaw.json`:
```json
{
  "plugins": {
    "allow": ["harness-ranger"],
    "entries": {
      "harness-ranger": {
        "enabled": true,
        "config": {
          "maxContextTurns": 12,
          "maxBudgetTokens": 4000,
          "compactAfterTurns": 16,
          "semanticMatchingThreshold": 0.6
        }
      }
    }
  }
}
```

### Option 3: Wait for OpenClaw Fix
File an issue with OpenClaw maintainers about the `configSchema` validation.

## Files Verified

Both manifests contain complete `configSchema`:

**package.json:**
```json
{
  "openclaw": {
    "configSchema": {
      "type": "object",
      "properties": {
        "maxContextTurns": {"type": "number", "default": 12},
        "maxBudgetTokens": {"type": "number", "default": 4000},
        "compactAfterTurns": {"type": "number", "default": 16},
        "semanticMatchingThreshold": {"type": "number", "default": 0.6}
      },
      "required": []
    }
  }
}
```

**openclaw.plugin.json:**
```json
{
  "openclaw": {
    "configSchema": { /* same structure */ }
  }
}
```

## Next Steps

1. **Short term:** Use workaround (Option 1 or 2) for integration
2. **Medium term:** File OpenClaw issue with reproduction steps
3. **Long term:** Wait for OpenClaw v2026.4+ fix or coordinate with maintainers

## Related Issues

- OpenClaw Issue: https://github.com/openclaw/openclaw/issues (pending)
- Plugin standard: See `.github/OPENCLAW_PACKAGE_STANDARD.md`

