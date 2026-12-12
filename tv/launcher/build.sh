#!/bin/bash
set -e
cd "$(dirname "$0")"
AJ=/usr/lib/android-sdk/platforms/android-23/android.jar
rm -rf out && mkdir -p out/gen out/classes
aapt package -f -m -J out/gen -M AndroidManifest.xml -S res -A assets -I $AJ -F out/res.apk
javac -source 8 -target 8 -nowarn -encoding UTF-8 -bootclasspath $AJ -d out/classes $(find src out/gen -name '*.java') 2>&1 | grep -v "warning" || true
dalvik-exchange --dex --output=out/classes.dex out/classes
cp out/res.apk out/unsigned.apk
(cd out && aapt add unsigned.apk classes.dex >/dev/null)
zipalign -f 4 out/unsigned.apk out/aligned.apk
[ -f key.jks ] || keytool -genkeypair -keystore key.jks -storepass android -keypass android -alias ha -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=HA Home" >/dev/null 2>&1
apksigner sign --ks key.jks --ks-pass pass:android --key-pass pass:android --out HaHome.apk out/aligned.apk
apksigner verify HaHome.apk && ls -l HaHome.apk
