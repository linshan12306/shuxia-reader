#!/usr/bin/env bash
# 一条命令跑回归：串起 tools/test_*.py，逐个跑、按退出码判定，最后汇总。
#
# 用法：
#   bash scripts/check.sh              # 全跑（十几分钟，端口各自占用，别并行）
#   bash scripts/check.sh hot          # 只跑文件名含 hot 的
#   bash scripts/check.sh v32          # 只跑 v32x 系列
#   bash scripts/check.sh --fast       # 只跑核心几个（阅读页 / 缓存 / 热更 / 音量键）
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CHAT="$(cd "$ROOT/.." && pwd)"
FILTER=""
FAST=0
for a in "$@"; do
  case "$a" in
    --fast) FAST=1 ;;
    *) FILTER="$a" ;;
  esac
done

FAST_LIST="test_v321.py test_v322.py test_hot.py test_v324_keys.py test_blank_page.py test_comic.py test_import_file.py"

files=$(ls "$CHAT"/tools/test_*.py 2>/dev/null | sort)
if [ "$FAST" = 1 ]; then
  files=$(for n in $FAST_LIST; do echo "$CHAT/tools/$n"; done)
fi

total=0; ok=0; failed=""
for f in $files; do
  [ -f "$f" ] || continue
  name=$(basename "$f")
  if [ -n "$FILTER" ] && [[ "$name" != *"$FILTER"* ]]; then continue; fi
  total=$((total + 1))
  printf '\n=== %s\n' "$name"
  out=$(timeout 360 python3 "$f" 2>&1)
  code=$?
  # 只回显判定行，别把几十行日志全糊上来
  echo "$out" | grep -E "^(PASS|FAIL)|全部通过|失败 [0-9]+ 项|RESULT|Error|Traceback" | tail -6
  if [ $code -eq 0 ]; then
    ok=$((ok + 1))
    echo "--> OK"
  else
    failed="$failed $name(exit $code)"
    echo "--> FAILED"
    # 失败时把最后 12 行原文留下来，方便定位
    echo "$out" | tail -12 | sed 's/^/    /'
  fi
done

printf '\n========== %d/%d 通过 ==========\n' "$ok" "$total"
if [ -n "$failed" ]; then
  echo "失败:$failed"
  exit 1
fi
[ "$total" -gt 0 ] || { echo "没有匹配的测试脚本（过滤词：$FILTER）"; exit 1; }
echo "全部通过"
