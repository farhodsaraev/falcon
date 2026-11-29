# Retired (plan item 0.2). This script built dist\falcon.zip by hand and stamped it version 0.1.0,
# without tests or a checksum. Releases are now made only from a tested, tagged commit by:
#   node scripts/release.mjs falcon-vX.Y.Z --install-test-passed <Actions run URL> --notes "..."
# which writes the zip and release-win32.json (version, commit, engine, size, SHA-256) into dist\release\.
Write-Host "scripts\build-package.ps1 is retired. Make a release with:"
Write-Host "  node scripts/release.mjs falcon-vX.Y.Z --install-test-passed <Actions run URL> --notes `"...`""
exit 1
