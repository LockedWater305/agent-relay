# Real desktop build: two independent Sketch editors keep their work

**Pinned run**: LockedWater305/agent-relay integration `a50ff490bc161a4c496d66e4b3a70e9b967d55ac`; source tree `6c82b708ae2715c5130d3174ef5f4f31a98e45b9`. Linux unpacked build. Electron 45.3.2 / Chromium 156.0.8078.100. Source bytes for the Sketch page and its shipped CSP manifest were verified before launch. This test does not modify the build.

A real POST to the jobs API created a disposable project, and the actual Sketch API seeded three ordinary strokes. Two independent sandboxed renderer documents opened the project at the same saved revision. A deleted one mark and saved. B deleted a different mark; saving returned a real HTTP 409 and kept the active draft with a **Save my version as a separate project** option. On explicit request the jobs API created a separate ID, and B saved (200). Subsequent edits stayed on B’s new project, not A’s. After stopping the packaged runtime and starting it again over the same temporary PGlite database, the original retained A’s chosen marks and the separate project retained B’s. A separate dense board, containing all 6,000 pen points and a multilingual note, was edited and saved by the real Sketch page. Chromium sent a 146,498-byte request (HTTP 200), and the runtime restart retained all 6,000 exact point objects and the unchanged note. This guards against accidentally putting ordinary foreground writes back under the browser’s 64-KiB keepalive limit. Recorded results are in `verified-linux-a50ff490.json`.

## Run
Build the candidate from a clean checkout using its locked dependencies and standard desktop Linux `dir` target. Locate the equivalent stock Linux Electron executable at the same locked version. From a machine with working Chromium user sandbox and compatible Electron libraries, run (do not disable the sandbox):
```sh
env -i PATH="$PATH" LANG=C.UTF-8 ELECTRON_RUN_AS_NODE=1 \
  /path/to/checkout/dist-desktop/linux-unpacked/beezilla-desktop \
  /path/to/checkout/scripts/desktop-sketch-native-gate/run.mjs /path/to/checkout \
  /path/to/stock-electron/electron /path/to/new-evidence-directory
```

The runner creates a fresh HOME, fresh loopback port and temporary database/profile. It extracts the actual supervisor/auth/CSP modules from the ASAR, compares their bytes to the checked-out files, uses the app’s real local server and auth token, enforces the packaged CSP in its two independently controlled renderers, and refuses all nonlocal renderer HTTP(S). It discards its own temporary data at the end. No real account, API charges, remote server, or user data are used. Do not point it at an existing app data directory.

**Boundary:** Actual packaged application HTTP routes (including job creation), PGlite, script policy and runtime auth, same-process independent sandboxed test windows, actual canvas and elementFromPoint; the owner’s clicks/keys are programmatically DOM-dispatched. Not the product’s single native main-window lifecycle, native OS click/dialog/hardware, signed installer, Windows, or production deployment.
