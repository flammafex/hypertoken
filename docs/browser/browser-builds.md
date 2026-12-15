# Browser builds

The repository's browser build script accepts an entry point and output path:

```bash
npm run build:browser -- \
  --entry path/to/your-game.js \
  --out path/to/bundle.js
```

The underlying CLI can also be invoked directly:

```bash
node core/browser/build.js \
  --entry path/to/your-game.js \
  --out path/to/bundle.js
```

Add `--minify` for a minified bundle and `--no-sourcemap` to omit the source
map. `npm run build` uses both options for the [installed browser entry point](index.md).
