#!/usr/bin/env bash
# 把 Android 的 assets 同步到 iOS / 鸿蒙壳里（改完前端跑一次）
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$ROOT/assets"
for DST in "$ROOT/platforms/ios/web" "$ROOT/platforms/harmony/entry/src/main/resources/rawfile/web"; do
  mkdir -p "$DST"
  cp "$SRC"/*.js "$SRC"/*.css "$SRC"/index.html "$DST"/
  echo "synced -> ${DST#$ROOT/}"
done
