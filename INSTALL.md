# HarnessRanger Installation Guide

## Single Command Installation

### Option 1: NPM Global Install (Recommended)
```bash
npm install -g @synchronic1/harness-ranger
harness-ranger-setup
```

### Option 2: NPM Local Install
```bash
npm install @synchronic1/harness-ranger
npx harness-ranger-setup
```

### Option 3: Manual Setup
```bash
npm install @synchronic1/harness-ranger
# Then manually edit ~/.openclaw/openclaw.json and add:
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

## What Gets Installed

- **Package:** @synchronic1/harness-ranger (from npm registry)
- **Binary:** harness-ranger-setup (automatic configuration)
- **Config:** ~/.openclaw/openclaw.json (updated automatically)

## Verify Installation

```bash
# Check package is installed
npm list @synchronic1/harness-ranger

# Check OpenClaw config
cat ~/.openclaw/openclaw.json | grep harness-ranger

# Restart OpenClaw and verify
openclaw gateway restart
openclaw channels status --probe
```

## Configuration

After installation, customize `~/.openclaw/openclaw.json`:

```json
{
  "plugins": {
    "entries": {
      "harness-ranger": {
        "config": {
          "maxContextTurns": 12,      // Conversation turns to keep
          "maxBudgetTokens": 4000,     // Token budget per session
          "compactAfterTurns": 16,     // Compact after N turns
          "semanticMatchingThreshold": 0.6  // Tool match threshold
        }
      }
    }
  }
}
```

## Uninstall

```bash
npm uninstall -g @synchronic1/harness-ranger
# Manually remove from ~/.openclaw/openclaw.json
```

## Support

- Package: https://www.npmjs.com/package/@synchronic1/harness-ranger
- Documentation: See gist for full API reference
