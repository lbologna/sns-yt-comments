#!/bin/bash
# Runs the check on this Mac every 3 hours. Remove it with: ./installa-mac.sh --rimuovi
set -e
NAME=it.sns.trascrizioni
PLIST="$HOME/Library/LaunchAgents/$NAME.plist"
launchctl bootout "gui/$(id -u)/$NAME" 2>/dev/null || true
if [ "$1" = "--rimuovi" ]; then rm -f "$PLIST"; echo "Removed."; exit 0; fi
cd "$(dirname "$0")"; DIR="$(pwd -P)"
case "$DIR" in "$HOME/Documents/"*|"$HOME/Desktop/"*|"$HOME/Downloads/"*)
  echo "macOS blocks background jobs in Documents, Desktop and Downloads. Move the repository elsewhere, for example to $HOME/MyWork, and run this again."; exit 1;; esac
NODE="$(command -v node)" || { echo "Install Node.js first: https://nodejs.org"; exit 1; }
npm ci
npx playwright install chromium
mkdir -p "$HOME/Library/LaunchAgents"
cat > "$PLIST" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>$NAME</string>
<key>ProgramArguments</key><array><string>$NODE</string><string>$DIR/aggiorna.mjs</string><string>--push</string></array>
<key>EnvironmentVariables</key><dict><key>PATH</key><string>$PATH</string></dict>
<key>StartInterval</key><integer>10800</integer>
<key>RunAtLoad</key><true/>
<key>StandardOutPath</key><string>$HOME/Library/Logs/$NAME.log</string>
<key>StandardErrorPath</key><string>$HOME/Library/Logs/$NAME.log</string>
</dict></plist>
P
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Installed: first check running now, then every 3 hours. Log: $HOME/Library/Logs/$NAME.log"
