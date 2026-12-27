#!/bin/bash
# Checks the native player's arithmetic (PlayerMath) on a plain JVM; nothing to download.
set -eu
cd "$(dirname "$0")/../shells/android"
W="$(mktemp -d)"; trap 'rm -rf "$W"' EXIT
javac -nowarn -encoding UTF-8 -d "$W" app/src/main/java/local/homebox/lampa/PlayerMath.java jvm-test/PlayerMathCheck.java
java -Dfile.encoding=UTF-8 -cp "$W" local.homebox.lampa.PlayerMathCheck
