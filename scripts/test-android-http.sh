#!/bin/bash
# Checks the Android HTTP and Timeline classes on a plain JVM. Needs jars from an earlier `npm run package:android`, plus org.json (built into Android).
set -eu
cd "$(dirname "$0")/../shells/android"
C="$HOME/.gradle/caches/modules-2/files-2.1"; W="$(mktemp -d)"; trap 'rm -rf "$W"' EXIT
jar() { find "$C/$1" -name "$2" | grep -v sources | sort | tail -n 1; }
JSON="${ORG_JSON_JAR:-}"
[ -n "$JSON" ] || { JSON="$W/json.jar"; curl -fsS -o "$JSON" https://repo1.maven.org/maven2/org/json/json/20240303/json-20240303.jar; }
CP="$(jar com.squareup.okhttp3/okhttp 'okhttp-4*.jar'):$(jar com.squareup.okio/okio-jvm 'okio-jvm-*.jar'):$(jar org.jetbrains.kotlin/kotlin-stdlib 'kotlin-stdlib-2*.jar'):$JSON"
javac -encoding UTF-8 -nowarn -d "$W/out" -cp "$CP" app/src/main/java/local/homebox/lampa/{Http,Timeline}.java jvm-test/*.java
java -cp "$W/out" local.homebox.lampa.TimelineCheck
java -Dhttps.proxyHost= -cp "$W/out:$CP" local.homebox.lampa.HttpCheck
