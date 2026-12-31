#!/usr/bin/env bash
# One-command Android release: build -> sign -> (optionally) upload to the PRIVATE Supabase bucket the in-app "Check for update" reads.
#   scripts/release-android.sh            build + sign only
#   scripts/release-android.sh --upload   also upload LifeTrack-<version>.apk and latest.json to the private bucket "app-releases"
#                                         (needs SUPABASE_SERVICE_ROLE_KEY in the environment, or in ~/.lifetrack-release/supabase-service-key)
# CI (.github/workflows/android-release.yml) runs this same script with --upload on every merge that changes the app.
# Needs apps/mobile/.env.local with EXPO_PUBLIC_SUPABASE_URL, EXPO_PUBLIC_SUPABASE_ANON_KEY, EXPO_PUBLIC_WEB_URL (CI passes them as environment variables).
# Settings (environment):
#   GOOGLE_SERVICES_JSON           path to Firebase google-services.json (push). Default ~/.lifetrack-release/google-services.json if it exists.
#   ANDROID_ABIS                   default arm64-v8a,armeabi-v7a. arm64-v8a alone gives a ~35 MB APK, under the Supabase Free plan's 50 MB file limit.
#   LIFETRACK_KEYSTORE / LIFETRACK_KEYSTORE_PASSWORD   an existing keystore and its password (CI). Without them the script uses ~/.lifetrack-release.
# --publish (a public GitHub Release) is refused: the repository is public and the APK contains this project's Supabase URL and anon key.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MOBILE="$ROOT/apps/mobile"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"

unset PHONE_TEST_BUILD # only for the checks on an emulator: it would let a release talk to a server without https

UPLOAD=""
for arg in "$@"; do
  case "$arg" in
    --upload) UPLOAD=1 ;;
    --publish) echo "--publish is disabled: a GitHub Release of this repository is public, and the APK holds the Supabase URL and anon key. Use --upload (private bucket)."; exit 1 ;;
    *) echo "Unknown option: $arg"; exit 1 ;;
  esac
done
# The signing key lives OUTSIDE the repo. Keep a backup: losing it means users can't update the app.
KEY_DIR="$HOME/.lifetrack-release"
KEYSTORE="${LIFETRACK_KEYSTORE:-$KEY_DIR/release.keystore}"
PASS_FILE="$KEY_DIR/password.txt"
if [ ! -f "$KEYSTORE" ]; then
  # A new key would produce an APK that Android refuses to install over the existing app, so CI must never invent one.
  [ -z "${CI:-}" ] && [ -z "${LIFETRACK_KEYSTORE:-}" ] || { echo "No keystore at $KEYSTORE. Refusing to create a new signing key here."; exit 1; }
  echo "Creating release keystore in $KEY_DIR (back this folder up!)"
  mkdir -p "$KEY_DIR" && chmod 700 "$KEY_DIR"
  openssl rand -base64 18 | tr -d '/+=' > "$PASS_FILE" && chmod 600 "$PASS_FILE"
  keytool -genkeypair -v -keystore "$KEYSTORE" -alias lifetrack -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass "$(cat "$PASS_FILE")" -keypass "$(cat "$PASS_FILE")" -dname "CN=LifeTrack, O=LifeTrack, C=IN"
fi
PASS="${LIFETRACK_KEYSTORE_PASSWORD:-$(cat "$PASS_FILE")}"

[ -f "$MOBILE/.env.local" ] && { set -a; . "$MOBILE/.env.local"; set +a; }
for v in EXPO_PUBLIC_SUPABASE_URL EXPO_PUBLIC_SUPABASE_ANON_KEY; do
  [ -n "${!v:-}" ] || { echo "Missing $v (put it in apps/mobile/.env.local)"; exit 1; }
done

if [ -n "$UPLOAD" ]; then
  # Fail before the 10-minute build, not after it.
  SUPABASE_SERVICE_ROLE_KEY="${SUPABASE_SERVICE_ROLE_KEY:-$(cat "$KEY_DIR/supabase-service-key" 2>/dev/null || true)}"
  [ -n "$SUPABASE_SERVICE_ROLE_KEY" ] || { echo "--upload needs SUPABASE_SERVICE_ROLE_KEY (environment, or the file $KEY_DIR/supabase-service-key)."; exit 1; }
  export SUPABASE_SERVICE_ROLE_KEY SUPABASE_URL="${SUPABASE_URL:-$EXPO_PUBLIC_SUPABASE_URL}"
fi

VERSION="$(cd "$MOBILE" && npx expo config --json | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>console.log(JSON.parse(d).version))")"

# The version is whatever is in the tree: on main the "Version bump" workflow has already raised it for every merge.

# Firebase config for push (never committed). CI passes GOOGLE_SERVICES_JSON; locally it is read from the key folder if present.
if [ -z "${GOOGLE_SERVICES_JSON:-}" ] && [ -f "$KEY_DIR/google-services.json" ]; then export GOOGLE_SERVICES_JSON="$KEY_DIR/google-services.json"; fi
[ -n "${GOOGLE_SERVICES_JSON:-}" ] || echo "Note: no google-services.json, so this APK cannot register for push notifications."

cd "$MOBILE"
npx expo prebuild --platform android --no-install --clean
(cd android && ./gradlew assembleRelease -PreactNativeArchitectures="${ANDROID_ABIS:-arm64-v8a,armeabi-v7a}")

BT="$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)"
UNSIGNED="$(ls android/app/build/outputs/apk/release/*.apk | head -1)"
OUT="$ROOT/LifeTrack-$VERSION.apk"
"$BT/zipalign" -f -p 4 "$UNSIGNED" "$OUT.aligned"
"$BT/apksigner" sign --ks "$KEYSTORE" --ks-key-alias lifetrack --ks-pass "pass:$PASS" --key-pass "pass:$PASS" --out "$OUT" "$OUT.aligned"
rm -f "$OUT.aligned" "$OUT.idsig"
"$BT/apksigner" verify "$OUT" && echo "Signed APK: $OUT"

if [ -n "$UPLOAD" ]; then
  # latest.json is written last, so a phone never sees a version whose APK is not there yet.
  node "$ROOT/scripts/app-release.mjs" publish --apk "$OUT"
fi
