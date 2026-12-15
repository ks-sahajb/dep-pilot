#!/usr/bin/env bash
# Fails when the staged changes reach outside dependency work, so a model that read a poisoned
# changelog can't smuggle a source edit, a script or a foreign registry into the PR.
# Run from the project root with the changes staged (`git add -A`). Compares against HEAD.
set -euo pipefail

allow='^(.*/)?(package\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|yarn\.lock|\.yarnrc\.yml|bun\.lockb?|bunfig\.toml|\.nvmrc|\.node-version|Dockerfile[^/]*)$|^\.github/dep-maintenance\.md$'
bad=$(git diff --cached --name-only | grep -Ev "$allow" || true)
added() { git diff --cached -U0 -- "$@" | grep -E '^[+][^+]' || true; }

# Dockerfiles: only base-image lines.
bad+=$'\n'$(git diff --cached -U0 -- '*Dockerfile*' | grep -E '^[+-][^+-]' | grep -Ev '^[+-]\s*(FROM|ARG)\s' || true)

# package.json: only dependency maps, overrides and packageManager — never scripts or anything else that runs.
strip='del(.dependencies,.devDependencies,.optionalDependencies,.peerDependencies,.overrides,.resolutions,.pnpm.overrides,.packageManager)'
while IFS= read -r f; do
  [ -n "$f" ] || continue
  old=$(git show "HEAD:$f" 2>/dev/null | jq -S "$strip" || echo missing)
  new=$(git show ":$f" 2>/dev/null | jq -S "$strip" || echo deleted)
  [ "$old" = "$new" ] || bad+=$'\n'"$f: a field other than dependencies, overrides or packageManager changed"
done < <(git diff --cached --name-only | grep -E '(^|/)package\.json$' || true)

# Package-manager config: keys that run code or change where packages come from.
# ponytail: key denylist; switch to a key allowlist if a manager adds new exec hooks.
bad+=$'\n'$(added '*pnpm-workspace.yaml' '*.yarnrc.yml' '*bunfig.toml' | grep -E '^[+]\s*\[?(scriptShell|shellEmulator|nodeOptions|yarnPath|preload|registry|registries|npmRegistryServer|npmScopes|scopes|pnpmfile|globalPnpmfile|plugins|packageExtensions|patchedDependencies|onlyBuiltDependencies|neverBuiltDependencies|allowBuilds|dangerouslyAllowAllBuilds|enableScripts|unsafeHttpWhitelist|install\.scopes|install\.registry)\b' || true)

# Lockfiles: every new download URL is the public registry.
bad+=$'\n'$(added '*package-lock.json' '*npm-shrinkwrap.json' '*yarn.lock' '*pnpm-lock.yaml' | grep -E '(resolved|tarball|resolution)' | grep -oE '(https?|git(\+[a-z]+)?|ssh)://[^"'"'"' ,)]+' | grep -vE '^https://registry\.(npmjs\.org|yarnpkg\.com)/' || true)

bad=$(printf '%s\n' "$bad" | sed '/^\s*$/d')
if [ -n "$bad" ]; then
  echo "::error::Changes outside the dependency allowlist"
  printf '%s\n' "$bad"
  exit 1
fi
