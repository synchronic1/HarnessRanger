# HarnessRanger Installation Guide

## Single Command Installation

### Option 1: Global Install (Recommended)
```bash
npm install -g @synchronic1/harness-ranger
harness-ranger-setup
```

### Option 2: Local Install
```bash
npm install @synchronic1/harness-ranger
npx harness-ranger-setup
```

### Option 3: Manual Setup
```bash
npm install @synchronic1/harness-ranger
```
Then edit `~/.openclaw/openclaw.json`:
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

## Verify Installation

```bash
npm list @synchronic1/harness-ranger
cat ~/.openclaw/openclaw.json | grep harness-ranger
openclaw gateway restart
openclaw channels status --probe
```

## Configuration

Customize in `~/.openclaw/openclaw.json`:
- `maxContextTurns`: Conversation turns to keep (default: 12)
- `maxBudgetTokens`: Token budget per session (default: 4000)
- `compactAfterTurns`: Auto-compact after N turns (default: 16)
- `semanticMatchingThreshold`: Tool match threshold 0.0-1.0 (default: 0.6)

## Uninstall

```bash
npm uninstall -g @synchronic1/harness-ranger
```
Remove from `~/.openclaw/openclaw.json`

## Support

Package: https://www.npmjs.com/package/@synchronic1/harness-ranger
