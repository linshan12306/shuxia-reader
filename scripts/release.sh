#!/usr/bin/env bash
# 一条命令发版。两条路，别混：
#   1) 只改了 assets/（界面、交互、纯 JS 逻辑）—— 发「网页包」，用户不用重装
#        bash scripts/release.sh hot
#   2) 改了 java/（Bridge / TTS / 权限 / 热更本身）或要从商店发新版 —— 出 APK
#        bash scripts/release.sh apk 3.25 40 ["更新说明"]
#
# 共同步骤：bump（apk 才有）→ sync_web → 打包 → deploy_pages → git 提交/推送 → tag → gh release
# 想跳过 git 部分（只想先看看包）：加 --no-git
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CHAT="$(cd "$ROOT/.." && pwd)"
cd "$ROOT"

MODE="${1:-}"
[ -n "$MODE" ] || { echo "用法：bash scripts/release.sh hot | apk <版本> <versionCode> [说明] [--no-git]" >&2; exit 1; }
shift || true

NOGIT=0
ARGS=()
for a in "$@"; do
  case "$a" in
    --no-git) NOGIT=1 ;;
    *) ARGS+=("$a") ;;
  esac
done

notes_of() {
  # 取 CHANGELOG 里最新的一段当 release notes（去掉标题行，最多 12 行）
  awk 'BEGIN{n=0} /^## /{n++; if(n==2) exit} n==1 && !/^## / && !/^# / && NF{print}' CHANGELOG.md | head -12
}

case "$MODE" in
  hot)
    echo "== 1/3 打网页包"
    bash scripts/build_hot.sh
    echo "== 2/3 发布（下载页 + 热更包）"
    bash scripts/deploy_pages.sh
    WEB=$(python3 -c "import json;print(json.load(open('site/hot/version.json'))['web'])")
    echo "== 3/3 提交"
    if [ "$NOGIT" = 0 ]; then
      git add -A
      git commit -q -m "网页包 $WEB（热更）：$(notes_of | head -1)" || echo "（没有新改动，跳过提交）"
      git push -q origin develop
      echo "已推送 develop"
    fi
    echo
    echo "网页包 $WEB 已上线：https://linshan12306.github.io/shuxia-reader/hot/version.json"
    echo "手机上：设置 → 检查网页更新 → 提示已下载 → 杀掉重开生效"
    ;;

  apk)
    NEWVER="${ARGS[0]:-}"; NEWCODE="${ARGS[1]:-}"; NOTE="${ARGS[2]:-}"
    [ -n "$NEWVER" ] && [ -n "$NEWCODE" ] || { echo "apk 模式需要版本名和 versionCode：bash scripts/release.sh apk 3.25 40" >&2; exit 1; }
    echo "== 1/6 改版本号（六处 + 站点）"
    python3 scripts/bump.py "$NEWVER" "$NEWCODE"
    echo "== 2/6 同步三端网页"
    bash scripts/sync_web.sh
    echo "== 3/6 打包 APK"
    bash build.sh | tail -3
    echo "== 4/6 发布站点"
    bash scripts/deploy_pages.sh
    echo "== 5/6 提交并合到 main"
    if [ "$NOGIT" = 0 ]; then
      git add -A
      git commit -q -m "v$NEWVER：${NOTE:-发版}"
      git checkout -q main
      git merge --no-ff develop -m "merge develop v$NEWVER" -q
      git push -q origin main
      git checkout -q develop
      git push -q origin develop
      git tag -f "v$NEWVER"
      git push -f -q origin "v$NEWVER"
      echo "== 6/6 GitHub Release"
      gh release create "v$NEWVER" "$CHAT/书匣-v$NEWVER.apk" \
        --title "书匣 v$NEWVER" --notes "${NOTE:-$NEWVER}" || echo "（Release 已存在或失败，手工补）"
    else
      echo "（--no-git：跳过提交/tag/Release）"
    fi
    echo
    echo "APK：$CHAT/书匣-v$NEWVER.apk"
    echo "下一步给用户：present_files 交付这个包（+ 需要的话补截图，走 RichMediaCard）"
    ;;

  *)
    echo "未知模式 $MODE（只支持 hot / apk）" >&2; exit 1 ;;
esac
