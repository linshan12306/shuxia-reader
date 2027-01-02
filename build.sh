#!/bin/bash
set -e
export JAVA_HOME=/home/user/tools/jdk-17.0.21.1+2
export PATH=$JAVA_HOME/bin:$PATH
BT=/home/user/sdk/android-14
PLAT=/home/user/sdk/android-35/android.jar
OUT=/home/user/Doubao/chats/38461822363578882/书匣-v3.26.apk
cd "$(dirname "$0")"
rm -rf build/gen build/classes build/dex build/res.zip build/base.apk build/app.apk build/aligned.apk
mkdir -p build/gen build/classes build/dex
$BT/aapt2 compile --dir res -o build/res.zip
$BT/aapt2 link -o build/base.apk -I $PLAT --manifest AndroidManifest.xml -R build/res.zip -A assets \
  --java build/gen --min-sdk-version 22 --target-sdk-version 35 --version-code 41 --version-name 3.26 --auto-add-overlay
javac -nowarn -source 11 -target 11 -classpath $PLAT -d build/classes \
  build/gen/com/self/reader/R.java java/com/self/reader/MainActivity.java java/com/self/reader/HotUtil.java
$BT/d8 --lib $PLAT --min-api 22 --output build/dex $(find build/classes -name "*.class")
cp build/base.apk build/app.apk
(cd build && zip -q -j app.apk dex/classes.dex)
$BT/zipalign -f 4 build/app.apk build/aligned.apk
[ -f build/ks.jks ] || keytool -genkeypair -keystore build/ks.jks -alias shuxia -keyalg RSA -keysize 2048 \
  -validity 10950 -storepass shuxia123 -keypass shuxia123 -dname "CN=ShuXia, O=Self, C=CN"
$BT/apksigner sign --ks build/ks.jks --ks-pass pass:shuxia123 --key-pass pass:shuxia123 \
  --v1-signing-enabled true --v2-signing-enabled true --out "$OUT" build/aligned.apk
echo "已生成: $OUT"
ls -lh "$OUT"
