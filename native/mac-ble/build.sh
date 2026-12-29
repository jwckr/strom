#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")"
if [[ $# == 0 ]]; then
  cache=../../.cache
  mkdir -p "$cache"
elif [[ $# == 2 && $1 == --package && $2 == /* ]]; then
  # The package builder owns a new bundle. Never reuse an existing directory.
  cache=$2
  mkdir "$cache"
else
  echo "Aufruf: bash native/mac-ble/build.sh" >&2
  exit 1
fi
tmp="$(mktemp -d "$cache/.strom-ble.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT

plutil -lint -s Info.plist
identifier="$(plutil -extract CFBundleIdentifier raw Info.plist)"
xcrun --sdk macosx swiftc -swift-version 5 -target arm64-apple-macosx11.0 \
  -module-name StromBLE -framework CoreBluetooth \
  -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker Info.plist \
  Sensors.swift Bluetooth.swift main.swift -o "$tmp/strom-ble"
codesign --force --sign - --timestamp=none --identifier "$identifier" "$tmp/strom-ble"
codesign --verify --strict "$tmp/strom-ble"
if [[ ! -x "$cache/strom-ble" ]] || ! cmp -s "$tmp/strom-ble" "$cache/strom-ble"; then
  mv -f "$tmp/strom-ble" "$cache/strom-ble"
fi
