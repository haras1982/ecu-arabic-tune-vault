# End-to-end UI check (synthetic files)

Runs the real UI in Chrome with a persistent profile (IndexedDB survives a browser restart).
Checksums in the generated files are computed with Python `zlib`, independently of the app.
These files are synthetic: passing proves the engine and UI logic, not the handling of real vehicle files.

```
npx vite dev --host 127.0.0.1 --port 5174 &
mkdir -p /tmp/e2e/files && python3 scripts/e2e/make_files.py /tmp/e2e/files
python3 scripts/e2e/run_e2e.py
```
Paths at the top of `run_e2e.py` (files, screenshots, Chrome) may need adjusting.
