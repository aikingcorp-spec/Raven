# The painter

The loops over every pixel of a speaker reel, written in [Blood](https://github.com/anomalyco/blood)
and shipped as `film/assets/paint.wasm`. One file runs wherever Node runs; nobody who uses Raven
needs Blood.

`film/reel/person.mjs` (looks) and `film/reel/scene.mjs` (stories) decide what goes where, `film/reel/paint.mjs` hands the buffers over.

To change it, install Blood 0.0.28, Clang 16 or newer and `wasm-ld`, then:

```sh
cd paint
blood check . && blood lint
blood build paint.root -o ../film/assets/paint.wasm --emit cdylib --target wasm32-unknown-unknown --opt 3
node ../tests/paint.mjs
```

Conversions between floats and integers in `std.simd` go lane by lane in 0.0.28. `pick` and `whole`
go around them; that alone made the last step almost three times as fast.
