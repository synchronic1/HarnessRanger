# HarnessRanger Integration with CaClaw OpenClaw Gateway Fixes

## Context

CaClaw's OpenClaw gateway has known issues that need resolution. HarnessRanger v0.1.7 provides:
- Enhanced tool registry with semantic discovery
- Permission context enforcement
- Session management with token budgeting
- Streaming response pipeline

This document outlines how HarnessRanger integrates with CaClaw's fix workflow.

## Prerequisites for CaClaw

Before deploying HarnessRanger, ensure:

1. **Gateway Stability**
   - OpenClaw gateway starts without config errors
   - Port 18789 is available (or use configured port)
   - No conflicting plugin installations

2. **Node.js Version**
   - Node 19+ required for crypto.randomUUID()
   - Current: v22.22.0 ✓

3. **Package Manager**
   - npm or pnpm installed
   - Access to npmjs.org registry

4. **Config File**
   - `~/.openclaw/openclaw.json` exists and is valid
   - Initial plugins.allow and plugins.entries present

## Installation on CaClaw

### Step 1: Resolve OpenClaw Gateway Issues

Before HarnessRanger installation, CaClaw must fix:
- [ ] Gateway config validation errors
- [ ] Plugin discovery mechanism
- [ ] Port conflicts resolution
- [ ] Session state cleanup

See: caclaw_fixes_summary.md for specific steps

### Step 2: Install HarnessRanger

```bash
cd ~/.openclaw/workspace
npm install @synchronic1/harness-ranger

# Verify installation
npm list @synchronic1/harness-ranger
```

### Step 3: Configure Plugin

Run setup script:
```bash
node node_modules/@synchronic1/harness-ranger/bin/harness-ranger-setup
```

This automatically:
- Creates ~/.openclaw/openclaw.json if missing
- Adds "harness-ranger" to plugins.allow
- Sets plugins.entries.harness-ranger with default config
- Displays next steps

### Step 4: Verify Configuration

```bash
# Check config
cat ~/.openclaw/openclaw.json | jq '.plugins.harness-ranger'

# Expected output:
{
  "enabled": true,
  "config": {
    "maxContextTurns": 12,
    "maxBudgetTokens": 4000,
    "compactAfterTurns": 16,
    "semanticMatchingThreshold": 0.6
  }
}
```

### Step 5: Restart Gateway

```bash
openclaw gateway restart

# Monitor logs
openclaw logs --follow
```

Look for: "HarnessRanger" or "harness-ranger" initialization in logs

## Testing Integration

### Basic Hook Test

```bash
# The plugin's beforeToolExecution and afterToolExecution hooks
# will be called for all tool invocations once gateway restarts

# Test with a simple command
openclaw channels status --probe
```

### Verify Semantic Tool Discovery

Once plugin is active, test tool registry:
```bash
# This would be internal to the plugin, but you can verify
# by checking logs for tool discovery activity
openclaw logs --follow | grep -i "tool\|registry"
```

### Session Management Verification

Monitor session compaction:
```bash
# Check for session compaction in logs
openclaw logs --follow | grep -i "compact\|session"
```

## Configuration Tuning for CaClaw

Default settings are suitable for most deployments. For CaClaw:

```json
{
  "plugins": {
    "entries": {
      "harness-ranger": {
        "enabled": true,
        "config": {
          "maxContextTurns": 12,           // Keep last 12 conversation turns
          "maxBudgetTokens": 4000,         // 4000 token budget per session
          "compactAfterTurns": 16,         // Auto-compact after 16 turns
          "semanticMatchingThreshold": 0.6 // 60% match for tool discovery
        }
      }
    }
  }
}
```

Adjust if needed:
- **High-volume scenarios:** Reduce maxContextTurns to 6, increase compactAfterTurns to 8
- **Long-context tasks:** Increase maxContextTurns to 20, maxBudgetTokens to 8000
- **Strict memory:** Reduce maxBudgetTokens to 2000, compactAfterTurns to 10

## Troubleshooting

### Plugin Not Loading

```bash
# Check if plugin is in allow list
cat ~/.openclaw/openclaw.json | jq '.plugins.allow'

# Should contain: "harness-ranger"

# If missing, add manually:
jq '.plugins.allow += ["harness-ranger"]' ~/.openclaw/openclaw.json > /tmp/config.tmp
mv /tmp/config.tmp ~/.openclaw/openclaw.json
```

### Hooks Not Firing

```bash
# Verify plugin is loaded
openclaw logs --follow

# Should show:
# [plugins] harness-ranger: loaded
# [plugins] harness-ranger: hooks registered

# If not loaded, check config validity
openclaw doctor --fix
```

### Config Validation Fails

```bash
# If you see: "plugins: plugin: plugin manifest requires configSchema"
# This is OpenClaw v2026.3.31 framework issue

# Workaround: Remove harness-ranger from config, restart
jq 'del(.plugins.entries["harness-ranger"]) | del(.plugins.allow[] | select(. == "harness-ranger"))' ~/.openclaw/openclaw.json > /tmp/config.tmp
mv /tmp/config.tmp ~/.openclaw/openclaw.json

openclaw gateway restart
```

## Performance Impact

HarnessRanger adds minimal overhead:
- **Per-tool latency:** ~0.65-1.25ms (hook execution)
- **Memory per session:** ~10-15KB base + message data
- **CPU:** Negligible for typical workloads

Monitor with:
```bash
# Check memory usage
ps aux | grep openclaw

# Check CPU usage
top -p $(pgrep -f openclaw-gateway)
```

## Integration with CaClaw Fixes

HarnessRanger complements CaClaw's OpenClaw gateway fixes:

1. **Stability:** Plugin hooks don't interfere with gateway startup
2. **Tool Management:** Enhances existing tool registry
3. **Session Handling:** Improves context management
4. **Permission Model:** Adds permission layer on top of existing auth

No conflicts expected; they work together.

## Next Steps

1. **Execute caclaw_fixes_summary.md steps** to resolve gateway issues
2. **Install HarnessRanger v0.1.7** following Installation section above
3. **Test tool discovery** with semantic matching enabled
4. **Tune configuration** based on CaClaw's specific workload
5. **Monitor logs** for 24 hours to confirm stability
6. **Update documentation** with CaClaw-specific deployment notes

## Resources

- **Implementation Guide:** IMPLEMENTATION_GUIDE.md
- **Compatibility Info:** OPENCLAW_COMPATIBILITY.md
- **NPM Package:** https://www.npmjs.com/package/@synchronic1/harness-ranger
- **GitHub:** https://github.com/synchronic1/enhanced-harness-plugin

## Support

If you encounter issues:

1. Check logs: `openclaw logs --follow`
2. Verify config: `openclaw doctor --fix`
3. Review OPENCLAW_COMPATIBILITY.md for known issues
4. See IMPLEMENTATION_GUIDE.md for detailed troubleshooting

