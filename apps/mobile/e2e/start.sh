#!/usr/bin/env bash
# Waits until the emulator has started, and sets it up so that the checks can use it: awake, no lock screen, no animations, nothing that asks in between.
set -euo pipefail
export PATH="${ANDROID_HOME:?}/platform-tools:$PATH"

timeout 300 adb wait-for-device
timeout 300 bash -c 'until [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d "\r")" = 1 ]; do sleep 2; done'
adb root > /dev/null # the checks end the app the way Android does when it needs the memory (kill -9)
timeout 60 adb wait-for-device
for scale in window_animation_scale transition_animation_scale animator_duration_scale; do adb shell settings put global "$scale" 0; done # uiautomator only reads a screen that stands still
[ -z "${SCREEN:-}" ] || { adb shell wm size "$SCREEN"; adb shell wm density "$DENSITY"; }
adb shell settings put secure autofill_service null
adb shell settings put secure show_ime_with_hard_keyboard 0
adb shell svc power stayon true
adb shell locksettings set-disabled true
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard
adb shell input keyevent KEYCODE_HOME
echo "Android $(adb shell getprop ro.build.version.release) is ready: $(adb shell wm size | tail -1), $(adb shell wm density | tail -1)"
