# Arithmetic Weave 2

Arithmetic Weave is a browser app for making art from number patterns.

[Open the live studio](https://chubbybunnydreamer.github.io/arithmetic-weave/)

## Build and run

Use Node.js 22.12 or later and run these commands from the project folder.

```sh
npm ci
npm run build
npm run preview
```

Open the URL printed by the preview command.

If you have the prebuilt submission ZIP, extract it, run `python3 -m http.server 8000 --bind 127.0.0.1 --directory dist` from the extracted folder, and open <http://127.0.0.1:8000/>.

[Studio tutorial](docs/MANUAL.md) · [Mathematical and rendering techniques](docs/MATHEMATICS.md) · [Example artworks](examples/)
