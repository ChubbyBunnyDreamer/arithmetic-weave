# Publish Arithmetic Weave on GitHub Pages

The app requires only static hosting. There is no server, hosted database, API key, paid domain, or account system. Projects and presets use browser-local IndexedDB. GitHub Pages is available for public repositories on GitHub Free.

## Prepare a standalone repository

This folder may be located inside a larger school repository. Publish **only this application** to a new public GitHub repository. Do not push the parent repository or its unrelated coursework.

Run `npm run package` (requires Python 3) to create `release/arithmetic-weave-source.zip`. Extract the ZIP into a new directory outside the parent repository. The package includes `.github/workflows/deploy.yml`, sources, lockfile, manuals, and example outputs. It excludes Git/environment directories, dependencies, and build artifacts.

On GitHub, create an empty **public** repository, for example `arithmetic-weave`. From the extracted directory:

```bash
git init
git add .
git commit -m "Add Arithmetic Weave generative art studio"
git branch -M master
git remote add origin https://github.com/YOUR-NAME/arithmetic-weave.git
git push -u origin master
```

Replace `YOUR-NAME` with your GitHub username. Alternatively, upload the extracted files through GitHub, preserving the hidden `.github` directory. Do not upload the ZIP as the only repository file.

## Enable Pages

1. Open the repository's **Settings → Pages**.
2. Under **Build and deployment → Source**, choose **GitHub Actions**.
3. Open **Actions → Verify and deploy Arithmetic Weave** and run the workflow if the initial push ran before Pages was enabled.
4. The workflow installs locked dependencies, runs unit tests, builds the app, runs desktop/mobile browser tests, and publishes `dist/` after successful checks.
5. Open the deployment URL shown in the workflow or Pages settings:

   `https://YOUR-NAME.github.io/arithmetic-weave/`

Later pushes to `master` repeat verification and deployment. Pull requests run verification without publishing. If you use another default branch, update the workflow's push branch.

## Paths and hosting configuration

Vite uses `base: './'`, so JavaScript, worker, font, and stylesheet URLs remain relative to the deployed project directory. No repository-specific source edit is necessary. The app has one entry page and no server-side routes or client-side routing fallbacks.

Never publish source `index.html` by itself. Publish the **entire contents of `dist/`** using the workflow. Node.js is needed to build the site, not to run it on GitHub Pages.

For another static host, run `npm ci` and `npm run build`, then upload `dist/`. Serve over HTTP or HTTPS with ordinary JavaScript MIME types. Do not open the website through `file://`.

## Verify a deployment

- Load the site at its full repository URL, not just the account's root URL.
- Confirm the initial artwork appears, controls change it, and a preset loads.
- Add a relation, save a personal preset, and reopen a downloaded SVG recipe. Also check PNG export.
- Check the site on a phone and open the controls sheet.
- If assets fail to load, confirm the workflow uploaded `dist/` and that all files from it are present.

Local browser saves belong to the website's origin. Moving between localhost, GitHub Pages, and another domain does not transfer those saves; use downloaded project files.

References: [GitHub Pages overview](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages), [Vite static deployment](https://vite.dev/guide/static-deploy.html#github-pages).
