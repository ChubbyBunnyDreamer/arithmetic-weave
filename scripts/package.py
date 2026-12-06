"""Build separate archives for publishing the sources and reviewing the submission."""
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(__file__).resolve().parent.parent
release = root / 'release'
release.mkdir(exist_ok=True)
files = [
    '.gitignore', 'index.html', 'package.json', 'package-lock.json',
    'tsconfig.json', 'vite.config.ts', 'playwright.config.ts',
    'README.md', 'THIRD_PARTY_NOTICES.md',
]
directories = ['.github/workflows', 'src', 'scripts', 'public', 'tests', 'docs', 'examples']


def package(name, folders):
    output = release / f'arithmetic-weave-{name}.zip'
    paths = [root / name for name in files]
    for folder in folders:
        paths.extend(path for path in (root / folder).rglob('*')
                     if path.is_file() and not path.is_symlink() and '__pycache__' not in path.parts
                     and path.name.casefold() not in {'obsah.md', 'zadanie.md'})
    with ZipFile(output.with_suffix('.tmp'), 'w', compression=ZIP_DEFLATED) as archive:
        for path in sorted(paths):
            archive.write(path, path.relative_to(root))
    output.with_suffix('.tmp').replace(output)
    print(output)


if not (root / 'dist/index.html').is_file():
    raise SystemExit('Build the studio with npm run build first.')
package('source', directories)
package('submission', [*directories, 'dist'])
