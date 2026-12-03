#!/usr/bin/env bash
# 把 website/ 同步到 gh-pages 分支并推送，触发 GitHub Pages 重新发布。
#
# 为什么不用 GitHub Actions：本机凭据（PAT）缺少 workflow scope，
# 任何改动 .github/workflows/ 的推送都会被 GitHub 拒绝。
# 分支部署不涉及 workflow 文件，绕开了这个限制。
# 详见 docs/SITE.md。

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [ ! -f website/index.html ]; then
  echo "找不到 website/index.html，确认在 git-zen 仓库里运行" >&2
  exit 1
fi

ORIGIN_URL="$(git remote get-url origin)"
TMPD="$(mktemp -d)"
trap 'rm -rf "$TMPD"' EXIT

cp -r website/. "$TMPD/"
cd "$TMPD"

git init -q -b gh-pages
git remote add origin "$ORIGIN_URL"
git add -A
git -c user.name="$(git -C "$ROOT" config user.name)" \
    -c user.email="$(git -C "$ROOT" config user.email)" \
    commit -q -m "site: 同步官网 $(date '+%Y-%m-%d %H:%M')"

git push -f origin gh-pages

echo "已发布到 gh-pages，约 1 分钟后生效"
echo "  https://<你的用户名>.github.io/git-zen/"
