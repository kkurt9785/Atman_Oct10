#!/bin/sh
S="${MIRROR_DIR:-$HOME/.cache/haraguri-mirror}"  # mtool: swiftc -O scripts/mirror-input-tool.swift -o "$S/tool/mtool"
read ID X Y W H < <("$S/tool/mtool" winid) || exit 1
screencapture -x -o -l "$ID" "$S/phone.png" && cp "$S/phone.png" "$S/frame_$(date +%H%M%S).png"
