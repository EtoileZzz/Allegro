#!/usr/bin/env bash
set -euo pipefail

# Allegro macOS Universal (x86_64 + arm64) build & DMG packaging script
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
APP_SRC="$REPO_ROOT/abbey-road/app"
DIST_DIR="$REPO_ROOT/abbey-road/dist"
BUILD_TMP="$SCRIPT_DIR/build_tmp"
DMG_STAGING="$BUILD_TMP/dmg_staging"
APP_BUNDLE="$BUILD_TMP/Allegro.app"
WIDGET_APPEX="$APP_BUNDLE/Contents/PlugIns/AllegroWidgets.appex"

CORE_JS="$APP_SRC/js/core.js"
INFO_PLIST="$SCRIPT_DIR/Info.plist"
WIDGET_PLIST="$SCRIPT_DIR/widgets/Info.plist"
WIDGET_ENT="$SCRIPT_DIR/widgets/AllegroWidgets.entitlements"

VERSION=$(sed -n "s/.*APP_VERSION = '\([^']*\)'.*/\1/p" "$CORE_JS" | head -n 1)
PLIST_VER=$(/usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" "$INFO_PLIST")
if [ -z "$VERSION" ]; then
  echo "ERROR: Cannot read APP_VERSION from $CORE_JS" >&2
  exit 1
fi
if [ "$VERSION" != "$PLIST_VER" ]; then
  echo "ERROR: Version mismatch: core.js=$VERSION, Info.plist=$PLIST_VER" >&2
  exit 1
fi
if [ -f "$WIDGET_PLIST" ]; then
  /usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $VERSION" "$WIDGET_PLIST" 2>/dev/null || true
  /usr/libexec/PlistBuddy -c "Set :CFBundleVersion $VERSION" "$WIDGET_PLIST" 2>/dev/null || true
fi

CLANG="/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin/clang"
SWIFTC="/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin/swiftc"
LIPO="/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin/lipo"
SDK_PATH="/Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk"

if [ ! -x "$CLANG" ]; then CLANG="$(command -v clang)"; fi
if [ ! -x "$SWIFTC" ]; then SWIFTC="$(command -v swiftc)"; fi
if [ ! -x "$LIPO" ]; then LIPO="$(command -v lipo)"; fi

echo "== Building Allegro v$VERSION macOS Universal =="
rm -rf "$BUILD_TMP"
mkdir -p "$BUILD_TMP" "$DIST_DIR"

COMMON_CFLAGS=(-fobjc-arc -O2 -Wall -Wextra -Wno-unused-parameter -isysroot "$SDK_PATH")
COMMON_LDFLAGS=(-framework Cocoa -framework WebKit -framework QuartzCore -framework UserNotifications -framework LocalAuthentication -framework WidgetKit -framework Foundation)

echo "== Compiling Main App x86_64 =="
"$CLANG" -target x86_64-apple-macos11.0 "${COMMON_CFLAGS[@]}" -c "$SCRIPT_DIR/src/AppDelegate.m" -o "$BUILD_TMP/AppDelegate_x86.o"
"$CLANG" -target x86_64-apple-macos11.0 "${COMMON_CFLAGS[@]}" -c "$SCRIPT_DIR/src/main.m" -o "$BUILD_TMP/main_x86.o"
"$SWIFTC" -target x86_64-apple-macos11.0 -O -sdk "$SDK_PATH" -parse-as-library -c "$SCRIPT_DIR/src/WidgetReload.swift" -o "$BUILD_TMP/WidgetReload_x86.o"
"$SWIFTC" -target x86_64-apple-macos11.0 -O -sdk "$SDK_PATH" "${COMMON_LDFLAGS[@]}" \
  "$BUILD_TMP/AppDelegate_x86.o" "$BUILD_TMP/main_x86.o" "$BUILD_TMP/WidgetReload_x86.o" -o "$BUILD_TMP/Allegro_x86"

echo "== Compiling Main App arm64 =="
"$CLANG" -target arm64-apple-macos11.0 "${COMMON_CFLAGS[@]}" -c "$SCRIPT_DIR/src/AppDelegate.m" -o "$BUILD_TMP/AppDelegate_arm64.o"
"$CLANG" -target arm64-apple-macos11.0 "${COMMON_CFLAGS[@]}" -c "$SCRIPT_DIR/src/main.m" -o "$BUILD_TMP/main_arm64.o"
"$SWIFTC" -target arm64-apple-macos11.0 -O -sdk "$SDK_PATH" -parse-as-library -c "$SCRIPT_DIR/src/WidgetReload.swift" -o "$BUILD_TMP/WidgetReload_arm64.o"
"$SWIFTC" -target arm64-apple-macos11.0 -O -sdk "$SDK_PATH" "${COMMON_LDFLAGS[@]}" \
  "$BUILD_TMP/AppDelegate_arm64.o" "$BUILD_TMP/main_arm64.o" "$BUILD_TMP/WidgetReload_arm64.o" -o "$BUILD_TMP/Allegro_arm64"

echo "== Creating Main App Universal Binary =="
"$LIPO" -create -output "$BUILD_TMP/Allegro_universal" "$BUILD_TMP/Allegro_x86" "$BUILD_TMP/Allegro_arm64"
"$LIPO" -info "$BUILD_TMP/Allegro_universal"

echo "== Compiling WidgetKit Extension (x86_64 + arm64) =="
"$SWIFTC" -target x86_64-apple-macos14.0 -O -sdk "$SDK_PATH" \
  -parse-as-library -application-extension \
  -framework WidgetKit -framework SwiftUI -framework Foundation \
  "$SCRIPT_DIR/widgets/AllegroWidgets.swift" -o "$BUILD_TMP/AllegroWidgets_x86"
"$SWIFTC" -target arm64-apple-macos14.0 -O -sdk "$SDK_PATH" \
  -parse-as-library -application-extension \
  -framework WidgetKit -framework SwiftUI -framework Foundation \
  "$SCRIPT_DIR/widgets/AllegroWidgets.swift" -o "$BUILD_TMP/AllegroWidgets_arm64"
"$LIPO" -create -output "$BUILD_TMP/AllegroWidgets_universal" "$BUILD_TMP/AllegroWidgets_x86" "$BUILD_TMP/AllegroWidgets_arm64"
"$LIPO" -info "$BUILD_TMP/AllegroWidgets_universal"

echo "== Assembling Allegro.app + PlugIns/AllegroWidgets.appex =="
mkdir -p "$APP_BUNDLE/Contents/MacOS" "$APP_BUNDLE/Contents/Resources/app" "$WIDGET_APPEX/Contents/MacOS"
cp "$BUILD_TMP/Allegro_universal" "$APP_BUNDLE/Contents/MacOS/Allegro"
chmod +x "$APP_BUNDLE/Contents/MacOS/Allegro"

cp "$BUILD_TMP/AllegroWidgets_universal" "$WIDGET_APPEX/Contents/MacOS/AllegroWidgets"
chmod +x "$WIDGET_APPEX/Contents/MacOS/AllegroWidgets"
cp "$WIDGET_PLIST" "$WIDGET_APPEX/Contents/Info.plist"

# Copy shared web UI excluding .DS_Store
rsync -a --exclude='.DS_Store' "$APP_SRC/" "$APP_BUNDLE/Contents/Resources/app/"
cp "$SCRIPT_DIR/assets/AppIcon.icns" "$APP_BUNDLE/Contents/Resources/AppIcon.icns"
cp "$INFO_PLIST" "$APP_BUNDLE/Contents/Info.plist"

# Strip AppleDouble / quarantine metadata before signing
xattr -cr "$APP_BUNDLE" 2>/dev/null || true

echo "== Ad-hoc codesign (.appex then .app) =="
codesign --force --options runtime --sign - --entitlements "$WIDGET_ENT" "$WIDGET_APPEX"
codesign --force --options runtime --sign - "$APP_BUNDLE"
codesign --verify --deep --strict --verbose=2 "$APP_BUNDLE"

echo "== Creating DMG =="
DMG_OUT="$DIST_DIR/Allegro-v$VERSION-mac-universal.dmg"
rm -rf "$DMG_STAGING" "$DMG_OUT"
mkdir -p "$DMG_STAGING"
cp -R "$APP_BUNDLE" "$DMG_STAGING/Allegro.app"
ln -s /Applications "$DMG_STAGING/Applications"

hdiutil create -volname "Allegro v$VERSION" -srcfolder "$DMG_STAGING" -ov -format UDZO "$DMG_OUT"

echo "== DONE -> $DMG_OUT =="
ls -lh "$DMG_OUT"
