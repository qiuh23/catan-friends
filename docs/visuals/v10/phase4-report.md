# Catan Friends V10 · Phase 4

The offline audit decodes all 48 runtime GLBs using Three.js and Meshopt. It verifies the manifest hashes, byte sizes, triangle and primitive counts, checks compression on every buffer view, and rejects external buffer and image references.

## Asset audit

Run `node scripts/verify-phase2-assets.mjs`. The terrain lock check reads the approved relief from local Git revision `e7b83c8683875036491006ef223f70b3771dc84f`, the same input used by the V10 sculptor. It checks the protected vertices and skirt triangles against both tiers and samples the support annulus across both decoded surfaces.

| Asset group | GLBs | Triangles | Bytes | Byte limit |
| --- | ---: | ---: | ---: | ---: |
| Terrain High | 17 | 104,085 | 3,854,900 | 3,950,000 |
| Terrain LOD | 17 | 47,498 | 1,471,452 | 1,500,000 |
| Buildings and pier | 5 | 9,976 | 290,736 | 310,000 |
| Port landmarks, merchant ship and windmill blades | 8 | 9,661 | 317,496 | 480,000 |
| Hooded robber | 1 | 2,179 | 81,580 | 85,000 |
| **Total** | **48** | **173,399** | **6,016,164** | **6,325,000** |

| Board | High triangles | LOD triangles |
| --- | ---: | ---: |
| 19 hexes | 119,409 | 52,833 |
| 30 hexes | 187,445 | 83,591 |

The board rows use the highest triangle count available for each tile's resource. The visual suite also checks download and geometry budgets across 100 seeded maps per board size.

| Robber and terrain contact | Result |
| --- | ---: |
| High/LOD pose pairs with identical X/Z and yaw | 102 of 102 |
| Runtime poses with zero obstruction | 204 of 204 |
| Maximum runtime support spread | 0.035110 |
| Maximum High/LOD pose height difference | 0.002168 |
| Maximum support annulus height difference across 6,120 paired samples | 0.009554 |
| Minimum robber center clearance | 0.366020 |
| Minimum robber road-edge clearance | 0.229305 |
| Robber scaled height | 0.664000 |

## Test and build results

- `npm run check` and `node --check scripts/visual-assets-browser.mjs` passed.
- `npm run test:visuals` passed 19 of 19. Coverage includes a two-group swap limit per frame, swap and fade disposal, mixed loaded and fallback port placement, glass emission isolation, and LivingIsland instancing, motion settings and disposal.
- The seven requested Node suites passed 52 of 52. They cover robber models (6), terrain readability (4), resource palette (5), board occlusion (6), Stage 3 visuals (10), model loading (11), and Stage 6 game feel (6).
- The full `npm test` run passed 362 of 376. Fourteen HTTP and WebSocket tests stopped at `listen EPERM` because the sandbox forbids binding local sockets.
- The browser harness uses V10 routes and writes to `test-results/v10`. Browser execution and screenshots were outside the Phase 4 run.

| Build | Dist files | Dist bytes | `_headers` rules | Verified GLBs |
| --- | ---: | ---: | ---: | ---: |
| `npm run build:cn` | 70 | 8,084,193 | 54 | 48 |
| `npm run build:global` | 70 | 8,094,306 | 54 | 48 |

Both builds passed and each emitted GLB matched its manifest hash and byte count. The final local `dist/` contains the global edition.
