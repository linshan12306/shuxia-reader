#!/usr/bin/env bash
# 打「网页包热更新」：把 assets/ 压成一个 zip + 一份 version.json，落到 site/hot/。
# 只有改界面/逻辑时才需要跑这个；改了 Java（Bridge / TTS / 权限）必须走 build.sh 出 APK。
#
# 用法：bash scripts/build_hot.sh            自动把网页版本号 +1（3.24.1 → 3.24.2 …）
#      bash scripts/build_hot.sh --ver 3.24.7  手动指定版本号
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

MK="site/hot"
PREVJSON="$MK/version.json"
HOST_BASE="https://linshan12306.github.io/shuxia-reader/hot/"

APKVER=$(sed -n 's/.*android:versionName="\([0-9][0-9.]*\)".*/\1/p' AndroidManifest.xml | head -1)
[ -n "$APKVER" ] || { echo "!! 读不到 AndroidManifest 里的 versionName" >&2; exit 1; }

VER=""
while [ $# -gt 0 ]; do
  case "$1" in
    --ver) VER="$2"; shift 2 ;;
    *) echo "未知参数 $1" >&2; exit 1 ;;
  esac
done

if [ -z "$VER" ]; then
  VER=$(python3 - "$PREVJSON" "$APKVER" <<'PY'
import json, sys, re
path, apk = sys.argv[1], sys.argv[2]
n = 0
try:
    with open(path, encoding='utf-8') as f:
        prev = json.load(f).get('web', '')
    if prev.startswith(apk + '.'):
        tail = prev[len(apk) + 1:]
        if tail.isdigit():
            n = int(tail)
except Exception:
    pass
print('%s.%d' % (apk, n + 1))
PY
)
fi

echo "网页包版本 $VER（APK $APKVER）"
mkdir -p "$MK"
ZIP="web-$VER.zip"
TMP=/tmp/hot_pkg
rm -rf "$TMP"; mkdir -p "$TMP"
cp -r assets/. "$TMP"/
# 打个 marker，App 侧解压后也能自查是不是完整包（App 自己还会写 .ok，两者不冲突）
printf '%s' "$VER" > "$TMP/.ver"
rm -f "$MK/$ZIP"
(cd "$TMP" && zip -q -r -X "$ROOT/$MK/$ZIP" . -x '*.DS_Store')
SHA=$(sha256sum "$MK/$ZIP" | awk '{print $1}')
SIZE=$(stat -c %s "$MK/$ZIP")

cat > "$PREVJSON" <<JSON
{
  "web": "$VER",
  "zip": "$ZIP",
  "sha256": "$SHA",
  "size": $SIZE,
  "minApp": "$APKVER",
  "at": "$(date '+%Y-%m-%d %H:%M')"
}
JSON

# 顺手只留最近 3 个包，别让 Pages 仓库越堆越大
ls -1t "$MK"/web-*.zip 2>/dev/null | tail -n +4 | while read -r f; do rm -f "$f"; echo "清掉旧包 $(basename "$f")"; done

echo "已生成 $MK/$ZIP（$((SIZE / 1024)) KB）"
echo "  sha256 $SHA"
cat "$PREVJSON"
echo
echo "发布：bash scripts/deploy_pages.sh"
echo "App 端拉取地址：${HOST_BASE}version.json"
