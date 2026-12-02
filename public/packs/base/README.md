# `base` pack — placeholder assets

The **stub content pack** that proves the generic asset-loading path end to end
(see `ART_SPEC.md` §6 and §8). Layout is the spec's pack layout:

```
public/packs/base/
  manifest.json            the pack's data contract (keys → asset_ref)
  planets/<key>.glb        asset_ref = "planets/<key>"
  pieces/<key>.glb         asset_ref = "pieces/<key>"
```

Because it lives under `public/`, Vite serves it verbatim at
`${import.meta.env.BASE_URL}packs/base/…`, so the app fetches the manifest and
each `.glb` at runtime — **swapping in real art later is just dropping new files
here, no code change.**

## The `.glb` files are placeholders

`pieces/tank.glb`, `pieces/mine.glb`, `planets/terra.glb` are **procedurally
generated, public-domain (CC0)** primitives — a box, a box, and a hex prism.
They are authored to the `ART_SPEC.md` §2 conventions (origin, +Y up, datum
plane at Y=0 for the planet, base-centre-at-origin for pieces, one neutral PBR
material named `*_tint` as the runtime-tintable slot per §7), so a real asset
can replace any of them 1:1.

Known **deliberate deviations from §6** (fine for placeholders — the loader
doesn't care): no Draco/Meshopt compression, no textures/normal/roughness maps.

### Regenerating

```bash
node tools/gen-placeholder-glb.mjs
```

All geometry is defined in that script — the `.glb`s are build outputs, not
hand-edited binaries.
