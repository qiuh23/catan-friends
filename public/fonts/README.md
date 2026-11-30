# Self-hosted display fonts

Noto Serif SC is used for fixed display titles (`--font-display`, specifically the homepage title "开拓这座岛" and fallback caption). Body text uses the system `--font` stack.

The static 600 and 700 WOFF subsets are generated locally from the official Google Fonts variable TTF. See `source.json` for the pinned upstream commit, source URL, checksums, weights and byte sizes. `OFL.txt` is the upstream SIL Open Font License 1.1. Runtime pages request only these same-origin files with `font-display: swap`; no Google Fonts request or device-installed Noto font is required.

`display-characters.txt` contains printable ASCII and the BMP characters present in `src` and `index.html`. Dynamic player-name headings remain system text.

To regenerate, use FontTools: load the pinned TTF, subset to `display-characters.txt` with name IDs/languages retained, instantiate `wght=600` and `wght=700` separately, update static style/PostScript names to SemiBold/Bold, and save each with `font.flavor = "woff"`. Verify `OS/2.usWeightClass`, absence of `fvar`, and character maps after saving. Keep `OFL.txt` with redistributed subsets.
