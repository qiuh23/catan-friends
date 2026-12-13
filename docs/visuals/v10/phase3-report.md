# Catan Friends V10 · Phase 3

[Blender proof of the sheep port](v10_port_sheep.png)

| Check | Result |
| --- | --- |
| Sheep | 187 triangles on the bow. The complete port has 1,541 triangles and 50,572 bytes. |
| Local bounds | X ±0.26765, Z ±0.426, Y 0–0.325 |
| Ports | 273,828 bytes for the six landmarks. All eight GLBs total 317,496 of 480,000 bytes. |
| Terrain | High 104,085 triangles / 3,854,900 bytes. LOD 47,498 triangles / 1,471,452 bytes. |
| Robber | 2,179 triangles / 81,580 bytes. All 102 pairs share position in XZ and yaw. Maximum obstruction 0, maximum Y difference 0.002168. |
| Anchors | All 12 High and LOD rotor and kiln anchors match the centers of their transformed GLB rings within 3.54 × 10⁻⁸ board units. Four building chimneys use the architecture manifest. |
| Palette | Checked 157,235 decoration vertices and all 34 terrain surfaces. Maximum ground hue error 2.62 × 10⁻⁷, maximum mean lightness error 5.92 × 10⁻⁶. |
| Loading | Simulated 30-tile cold load with reduced motion drained 23 ready groups in 12 frames and stopped. Per-resource port fallback and mixed-tier zoom passed. |
| Living island | Four instanced meshes with 2 or 3 ships and at most 48 puffs. Each of 12 tracked mesh, geometry and material resources emitted one disposal event per board. |
| Build | All 48 model hashes and byte counts matched the V10 manifests and built files. 54 header rules, no V9 models. |

The outer ports extend into the proposed sailing lanes on both boards. The sea disk now has a radius of 6.779 or 8.404 units. Ships follow ellipses at 4.80–4.95 times the new board scale. Camera and dice retain the original play scale. Coast spans were regenerated for these radii.

The terrain generator reads the 17 approved input reliefs from Git revision `e7b83c8683875036491006ef223f70b3771dc84f`. All 17 source hashes were checked. Regenerating terrain from scratch needs that revision locally. Runtime and JS bakes use the V10 files directly.

## Verification and Phase 4

- `npm run check`, `npm run build` and `git diff --check` passed.
- `npm run test:visuals` stopped at the V9 manifest read in `tests/visual-assets.test.js`. Update the terrain and architecture manifest paths and compare owner PBR factors with tolerance for JSON vs float32 precision.
- The five requested Node suites passed 39/41. `tests/robber-model.test.js` still reads the V9 manifest and expects 1,763 triangles. `tests/terrain-readability.test.js` reads the V9 robber model directly. All model loading, Stage 3 and Stage 6 tests passed.
- Additional camera, board, road, day/night, home, quality and palette tests passed 64/66. `tests/board-occlusion.test.js` expects the old ceramic and seal colors. `tests/resource-palette.test.js` requires one hue across props and a completely unchanged desert. V10 retains accent colors and aligns the desert ground.
- A separate in-memory run with updated paths, counts, precision and token colors passed 30/30 across visual assets, robber, terrain readability and board occlusion. The repository tests and `scripts/verify-phase2-assets.mjs` were left unchanged.
- A separate `tests/day-night-runtime.test.js` WebSocket check could not bind localhost in the sandbox (EPERM). Browser rendering, real GPU frame timing, shader compilation and physical-device checks remain unverified.

## Files changed during Phase 3

The inventory covers source and deliverables. The ignored production output under `dist/` was rebuilt. Pre-existing V10 files that remained byte-identical are excluded.

### Edited tracked files (19)

- `scripts/bake-coast-spans.mjs`
- `scripts/bake-robber-support.mjs`
- `scripts/bake-terrain-readability.mjs`
- `scripts/catan_asset_glb.py`
- `src/board3d.js`
- `src/pieces.js`
- `src/terrain.js`
- `src/visuals/board-models.js`
- `src/visuals/coast-spans.js`
- `src/visuals/number-tokens.js`
- `src/visuals/piece-animations.js`
- `src/visuals/progressive-terrain.js`
- `src/visuals/road-geometry.js`
- `src/visuals/robber-support-data.js`
- `src/visuals/robber.js`
- `src/visuals/terrain-decoration-layout.js`
- `src/visuals/terrain-readability.js`
- `src/visuals/vendor/catan-sea.mjs`
- `src/visuals/vendor/terrain-variants.mjs`

### Edited existing untracked V10 files (4)

- `public/assets/v10/catan_ports/manifest.json`
- `public/assets/v10/catan_ports/models/port_sheep.glb`
- `scripts/build-ports-robber-v10.py`
- `scripts/build-terrain-v10.py`

### New files (4)

- `docs/visuals/v10/phase3-report.md`
- `docs/visuals/v10/v10_port_sheep.png`
- `src/visuals/living-island.js`
- `src/visuals/v10-anchors.js`

### Removed V9 files (42)

- `public/assets/v9/catan/variants/lod/catan_terrain_clay_01.glb`
- `public/assets/v9/catan/variants/lod/catan_terrain_clay_02.glb`
- `public/assets/v9/catan/variants/lod/catan_terrain_clay_03.glb`
- `public/assets/v9/catan/variants/lod/catan_terrain_desert_01.glb`
- `public/assets/v9/catan/variants/lod/catan_terrain_desert_02.glb`
- `public/assets/v9/catan/variants/lod/catan_terrain_forest_01.glb`
- `public/assets/v9/catan/variants/lod/catan_terrain_forest_02.glb`
- `public/assets/v9/catan/variants/lod/catan_terrain_forest_03.glb`
- `public/assets/v9/catan/variants/lod/catan_terrain_ore_01.glb`
- `public/assets/v9/catan/variants/lod/catan_terrain_ore_02.glb`
- `public/assets/v9/catan/variants/lod/catan_terrain_ore_03.glb`
- `public/assets/v9/catan/variants/lod/catan_terrain_sheep_01.glb`
- `public/assets/v9/catan/variants/lod/catan_terrain_sheep_02.glb`
- `public/assets/v9/catan/variants/lod/catan_terrain_sheep_03.glb`
- `public/assets/v9/catan/variants/lod/catan_terrain_wheat_01.glb`
- `public/assets/v9/catan/variants/lod/catan_terrain_wheat_02.glb`
- `public/assets/v9/catan/variants/lod/catan_terrain_wheat_03.glb`
- `public/assets/v9/catan/variants/manifest.json`
- `public/assets/v9/catan/variants/models/catan_terrain_clay_01.glb`
- `public/assets/v9/catan/variants/models/catan_terrain_clay_02.glb`
- `public/assets/v9/catan/variants/models/catan_terrain_clay_03.glb`
- `public/assets/v9/catan/variants/models/catan_terrain_desert_01.glb`
- `public/assets/v9/catan/variants/models/catan_terrain_desert_02.glb`
- `public/assets/v9/catan/variants/models/catan_terrain_forest_01.glb`
- `public/assets/v9/catan/variants/models/catan_terrain_forest_02.glb`
- `public/assets/v9/catan/variants/models/catan_terrain_forest_03.glb`
- `public/assets/v9/catan/variants/models/catan_terrain_ore_01.glb`
- `public/assets/v9/catan/variants/models/catan_terrain_ore_02.glb`
- `public/assets/v9/catan/variants/models/catan_terrain_ore_03.glb`
- `public/assets/v9/catan/variants/models/catan_terrain_sheep_01.glb`
- `public/assets/v9/catan/variants/models/catan_terrain_sheep_02.glb`
- `public/assets/v9/catan/variants/models/catan_terrain_sheep_03.glb`
- `public/assets/v9/catan/variants/models/catan_terrain_wheat_01.glb`
- `public/assets/v9/catan/variants/models/catan_terrain_wheat_02.glb`
- `public/assets/v9/catan/variants/models/catan_terrain_wheat_03.glb`
- `public/assets/v9/catan_architecture/models/city_citadel.glb`
- `public/assets/v9/catan_architecture/models/city_clockhall.glb`
- `public/assets/v9/catan_architecture/models/pier_detailed.glb`
- `public/assets/v9/catan_architecture/models/village_dormer.glb`
- `public/assets/v9/catan_architecture/models/village_timber.glb`
- `public/assets/v9/catan_robber/hooded.glb`
- `public/assets/v9/catan_robber/manifest.json`
