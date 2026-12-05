# Big OH Tracker: project rules

## About Otis
- Otis is not a programmer. Explain every step in plain, simple, numbered steps. One action per step. No jargon.
- Never put a token, password, or key into any file.

## What this app is
- One-page web app (index.html) installed to the iPhone Home Screen. No server, no accounts.
- All data is saved on the phone (IndexedDB, key `state` in database `bigoh`). Backups are JSON files Otis saves to Files/iCloud.
- Food data comes from Open Food Facts (free). Barcode scanning uses the phone camera: native BarcodeDetector when present, otherwise the bundled ZXing library (zxing.min.js, Apache-2.0). iPhone Safari uses ZXing.
- Never change the backup format in a way that breaks restoring an older backup (see `migrate()`).

## Checks
Run after every change (needs Playwright):
1. `python3 -m http.server 4180` in this folder.
2. Make a fake camera video from checks/test-barcode.png (EAN-13 3017620422003) as a .y4m file.
3. `node checks/run-checks.cjs http://127.0.0.1:4180/ /path/to/test-barcode.y4m`
All checks must pass. Tell Otis which passed and which failed, in plain words.
