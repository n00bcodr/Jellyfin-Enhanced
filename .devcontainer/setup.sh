#!/usr/bin/env bash
# Runs once, when the dev container is made: what the image and the features in devcontainer.json do not bring, then the
# packages of the client, the browsers of the tests and the packages of the plugin and its tests.
set -euo pipefail
cd "$(dirname "$0")/.."

sudo apt-get update
sudo apt-get install -y --no-install-recommends jq libfontconfig1 python3
npm ci
# Our Playwright never finishes unpacking a browser on Node 26 (github.com/microsoft/playwright/issues/40724), so an older one does it.
NVM_SYMLINK_CURRENT=false bash -c '. "$NVM_DIR/nvm.sh" && nvm install --no-progress 22.14.0 && nvm exec 22.14.0 npx playwright install --with-deps chromium firefox'
dotnet restore --locked-mode tests/backend/JE.Tests.csproj
