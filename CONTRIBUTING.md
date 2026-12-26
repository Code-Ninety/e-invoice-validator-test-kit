# Contributing

A wrong result is the most useful report: open an issue with the case id, what your validator
printed for it, and the command you ran.

To change the code you need Node 22.18 or newer.

```sh
npm ci --ignore-scripts
npm run check      # lint, types, tests with coverage, build, size, package
npm run mutation   # changes the core on purpose: a test has to fail each time
npm run reference  # CEN's own rules through the kit; fetches them, a few minutes
```

- Write the test first and see it fail.
- `official/` holds CEN's files unchanged; `npm run cases` makes `data/` from them.
- `src/core/` uses neither Node nor the browser, and has no dependencies.
- Pull requests are small and do one thing. CI has to pass.
