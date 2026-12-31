#!/usr/bin/env bash
# 把「下载页 + 在线预览 + 最新 APK」推到 GitHub Pages 的 gh-pages 分支
# 用法：bash scripts/deploy_pages.sh
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CHAT="$(cd "$ROOT/.." && pwd)"
SITE="$ROOT/site"
STAGE=/tmp/pages
REMOTE="https://github.com/linshan12306/shuxia-reader.git"

APK=$(ls -t "$CHAT"/书匣-v*.apk | head -1)
VER=$(basename "$APK" | sed 's/^书匣-v//; s/\.apk$//')

# 页面里的下载链接必须和实际 APK 版本一致
if ! grep -q "download/shuxia-v$VER.apk" "$SITE/index.html"; then
  echo "!! site/index.html 里的下载链接不是 v$VER，请先改页面再部署" >&2
  exit 1
fi

rm -rf "$STAGE"
mkdir -p "$STAGE/download"
cp -r "$SITE"/. "$STAGE"/
cp -r "$ROOT/assets" "$STAGE/web"          # H5 在线预览：/web/
# H5 兜底桥里对外显示的版本串跟着实际版本走，避免页面上写着旧版本
sed -i "s/web-[0-9.]* · 网页预览/web-$VER · 网页预览/" "$STAGE/web/native-web.js"
grep -q "web-$VER · 网页预览" "$STAGE/web/native-web.js" || { echo "!! H5 版本串没替换成功" >&2; exit 1; }
cp "$APK" "$STAGE/download/shuxia-v$VER.apk"
cp "$APK" "$STAGE/download/shuxia-latest.apk"
touch "$STAGE/.nojekyll"

cd "$STAGE"
git init -q -b gh-pages
git add -A
git -c user.name=linshan12306 -c user.email=linshan12306@users.noreply.github.com \
  commit -q -m "pages: 下载页 v$VER（$(date '+%Y-%m-%d')）"
git remote add origin "$REMOTE"
git push -f -q origin gh-pages
echo "已部署 v$VER -> https://linshan12306.github.io/shuxia-reader/"
