# Pre-Finalization Checklist

Before releasing/publishing any OpenClaw-related packages, complete this checklist:

## Code Quality

- [ ] Run `pnpm lint --fix` / `npm run lint --fix`
- [ ] Fix any linting errors manually
- [ ] Run `npm test` if tests exist
- [ ] No TypeScript/build errors
- [ ] Update CHANGELOG.md with version notes

## Security & Validation

- [ ] Run `npm audit` (zero critical/high vulnerabilities)
- [ ] Check for hardcoded secrets/credentials
- [ ] Verify all .env files are in .gitignore
- [ ] Review security patches if any

## OpenClaw-Specific (Plugin Packages)

- [ ] Verify `openclaw.plugin.json` has valid structure
- [ ] Check `package.json` openclaw metadata:
  - [ ] `openclaw.extensions` points to valid files
  - [ ] `openclaw.hooks` maps to exported functions
  - [ ] `openclaw.configSchema` is valid JSON Schema
- [ ] Test plugin locally: `openclaw plugins install <package>`
- [ ] Verify hooks fire: check logs during execution

## Package Metadata

- [ ] `package.json` version bumped (npm version)
- [ ] `CHANGELOG.md` updated
- [ ] `README.md` current
- [ ] All required files included (.npmignore correct)

## Git & Release

- [ ] All changes committed
- [ ] No uncommitted/untracked files
- [ ] Git branch is clean
- [ ] Ready to push/merge
- [ ] Tag created if releasing: `git tag vX.Y.Z`

## Publication

- [ ] `npm publish --access public` (if public package)
- [ ] Verify on npm registry
- [ ] Test installation: `npm install <package>`

---

**Use this checklist for every OpenClaw plugin package release.**
