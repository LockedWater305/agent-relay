# BeeZilla mascot expression assets

This pack is for the **BeeZilla project (agent-relay)**. It is a design asset handoff, not an app update.

## Use these files

- `01-production/BeeZilla-Blank-Original-Head.png` is the canonical transparent, 820 × 820 blank from the original front-facing mascot. The lower center is filled with shaded white shell material. Shell panels, latches, ears, and antennae follow the sharper left side as the mirrored geometry template. The original middle glass and its asymmetrical reflections remain intact. No eyes, neck, or body.
- `01-production/overlays/` holds 25 independent transparent expression PNGs. Keep the head and expressions separate. On the 820 × 820 BeeZilla head, start with a 400 × 400 overlay whose top-left corner is at **x = 210, y = 301**. When scaling the head, scale the overlay and offsets by the same factor.
- For BunnyZilla, MonkeyZilla, or another Zilla, use the same expression overlay on that character's shell; align to the center of its visor and mask to the visor outline. Do not reuse BeeZilla’s whole head on the other characters.
- `01-production/BeeZilla-Loading-Circle-Transparent.gif` is the seamless 1.2-second loading loop. Use the static Loading PNG for reduced motion. Do not use either for listening or idle.
- `02-legacy-reference/` preserves the previous full heads and the previous screen tiles for reference. Do not use the old shell geometry or screen tiles as the new production template.

## Repo handoff

This folder is the versioned source of the design pack. Keep design binaries out of the app bundle until integration is explicitly planned. For an integration change, compose the canonical shell and state-specific overlay without skewing the art, test at the real app sizes on light and dark backgrounds, preserve existing idle/listening behavior, and check reduced motion. Use `sha256sum -c SHA256SUMS` to verify the exact pack after checkout.
