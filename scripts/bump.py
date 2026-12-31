#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""统一改版本号（六处 + 站点），改完自查有没有漏。

用法：
    python3 scripts/bump.py 3.25 40        # 新版本名 3.25，新 versionCode 40
    python3 scripts/bump.py 3.25 40 --dry  # 只打印将要改什么

为什么要有这个：版本号散在 7 个地方，手工改必然漏。历史上就漏过一次——
回滚 app.js 后里面的版本串还是旧的，脚本断言失败，后续文件一个都没改。
"""
import io, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def read(rel):
    with io.open(os.path.join(ROOT, rel), encoding='utf-8') as f:
        return f.read()


def write(rel, s):
    with io.open(os.path.join(ROOT, rel), 'w', encoding='utf-8') as f:
        f.write(s)


def current():
    m = re.search(r'android:versionName="([0-9.]+)"', read('AndroidManifest.xml'))
    c = re.search(r'android:versionCode="(\d+)"', read('AndroidManifest.xml'))
    if not m or not c:
        sys.exit('读不到 AndroidManifest 里的 versionName/versionCode')
    return m.group(1), c.group(1)


def sub(s, pattern, repl, label, hits, dry):
    new, n = re.subn(pattern, repl, s)
    if n == 0:
        print('  !! 没匹配到：%s' % label)
        return s, 0
    hits.append((label, n))
    if dry:
        for m in re.finditer(pattern, s):
            print('   ~ %s: %s -> %s' % (label, m.group(0), re.sub(pattern, repl, m.group(0))))
    return new, n


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    dry = '--dry' in sys.argv
    if len(args) != 2:
        sys.exit('用法：python3 scripts/bump.py <版本名 如 3.25> <versionCode 如 40> [--dry]')
    new_ver, new_code = args[0], args[1]
    if not re.match(r'^\d+\.\d+$', new_ver):
        sys.exit('版本名要形如 3.25')
    if not new_code.isdigit():
        sys.exit('versionCode 必须是整数')

    old_ver, old_code = current()
    print('版本 %s(%s) -> %s(%s)%s' % (old_ver, old_code, new_ver, new_code, '（dry run）' if dry else ''))
    hits = []
    patches = {
        'AndroidManifest.xml': [
            (r'android:versionCode="\d+"', 'android:versionCode="%s"' % new_code, 'versionCode'),
            (r'android:versionName="[0-9.]+"', 'android:versionName="%s"' % new_ver, 'versionName'),
        ],
        'build.sh': [
            (r'书匣-v[0-9.]+\.apk', '书匣-v%s.apk' % new_ver, 'OUT 文件名'),
            (r'--version-code \d+ --version-name [0-9.]+',
             '--version-code %s --version-name %s' % (new_code, new_ver), 'aapt2 版本'),
        ],
        'platforms/harmony/AppScope/app.json5': [
            (r'"versionCode": \d+', '"versionCode": %s' % new_code, '鸿蒙 versionCode'),
            (r'"versionName": "[0-9.]+"', '"versionName": "%s"' % new_ver, '鸿蒙 versionName'),
        ],
        'platforms/ios/Shuxia/Info.plist': [
            (r'(<key>CFBundleShortVersionString</key>\s*<string>)[0-9.]+(</string>)',
             r'\g<1>%s\g<2>' % new_ver, 'iOS 短版本'),
            (r'(<key>CFBundleVersion</key>\s*<string>)\d+(</string>)',
             r'\g<1>%s\g<2>' % new_code, 'iOS build 号'),
        ],
        'platforms/harmony/entry/src/main/ets/native/NativeBridge.ets': [
            (r"APP_VERSION_NAME: string = '[0-9.]+'",
             "APP_VERSION_NAME: string = '%s'" % new_ver, '鸿蒙桥版本串'),
        ],
        'assets/app.js': [
            (r'v[0-9.]+ · 纯本地', 'v%s · 纯本地' % new_ver, '关于页版本串'),
            (r"\(WEB\.app \|\| '[0-9.]+'\)", "(WEB.app || '%s')" % new_ver, '前端版本兜底值'),
        ],
        'site/index.html': [
            (r'最新 v[0-9.]+', '最新 v%s' % new_ver, '下载页 pill'),
            (r'下载 APK · v[0-9.]+', '下载 APK · v%s' % new_ver, '下载按钮文案'),
            (r'shuxia-v[0-9.]+\.apk', 'shuxia-v%s.apk' % new_ver, '下载页 apk 链接'),
        ],
    }

    for rel, rules in patches.items():
        s = read(rel)
        for pattern, repl, label in rules:
            s, _ = sub(s, pattern, repl, '%s · %s' % (rel, label), hits, dry)
        if not dry:
            write(rel, s)

    if dry:
        return

    # 自查：这些文件里不应该再出现旧版本号（CHANGELOG / 站点版本记录是历史，允许）
    stale = []
    for rel in (patches if old_ver != new_ver else []):
        body = read(rel)
        for pat in (r'\b%s\b' % re.escape(old_ver), ):
            if re.search(pat, body):
                # 只在"像版本号声明"的位置算漏，避免误伤注释里的历史
                for line in body.splitlines():
                    if re.search(pat, line) and re.search(r'version|版本|最新|shuxia-v|书匣-v|APP_VERSION', line, re.I):
                        stale.append('%s: %s' % (rel, line.strip()[:90]))
    if stale:
        print('\n!! 可能还有漏掉的旧版本号：')
        for x in sorted(set(stale)):
            print('   ' + x)
    print('\n改了 %d 处，涉及 %d 个文件' % (sum(n for _, n in hits), len(set(h.split(' · ')[0] for h, _ in hits))))
    print('下一步：bash scripts/sync_web.sh && bash build.sh   （或 bash scripts/release.sh apk 一条走完）')


if __name__ == '__main__':
    main()
