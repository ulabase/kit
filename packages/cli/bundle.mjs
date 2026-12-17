/**
 * Second step of the build: puts `ulabase data`, with Ink and React inside, in a few files.
 *
 * As dependencies they would be 24 MB for whoever installs the command, also in a pipeline that never
 * opens a screen: here only the code that is used is kept. The screens stay in a file of their own, read
 * when they open. `@ulabase/kit` stays a dependency.
 *
 * The code of others comes with its license: they are collected in THIRD-PARTY-LICENSES.txt.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { build } from 'esbuild';

const dist = resolve(process.argv[2] ?? 'dist');
const out = join(dist, 'data');

const { outputFiles, metafile } = await build({
  entryPoints: [join(out, 'commands.js')],
  outdir: out,
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  external: ['@ulabase/kit'],
  // the names stay, so that an error can be read
  minifySyntax: true,
  minifyWhitespace: true,
  keepNames: true,
  legalComments: 'none',
  define: {
    'process.env.NODE_ENV': '"production"',
  },
  // some packages are CommonJS and ask for the modules of Node with `require`
  banner: { js: "import { createRequire as nodeRequire } from 'node:module'; const require = nodeRequire(import.meta.url);" },
  plugins: [
    {
      name: 'no-development',
      // with DEV=true in the environment Ink loads the developer tools of React, which are not here
      setup: ({ onLoad }) =>
        onLoad({ filter: /[\\/]ink[\\/]build[\\/](ink|reconciler)\.js$/ }, ({ path }) => {
          const text = readFileSync(path, 'utf8');
          const contents = text.replaceAll("process.env['DEV'] === 'true'", 'false');
          if (contents === text) throw new Error(`${path} does not look at DEV as it did: see what a new version of Ink does`);
          return { contents };
        }),
    },
  ],
  write: false,
  metafile: true,
  logLevel: 'warning',
});

/** The folders of the packages whose code ended up in the files. */
const packages = new Set(
  Object.values(metafile.outputs)
    .flatMap(output => Object.entries(output.inputs))
    .filter(([, { bytesInOutput }]) => bytesInOutput > 0)
    .flatMap(([file]) => /^.*node_modules\/(?:@[^/]+\/)?[^/]+/.exec(file)?.[0] ?? [])
);

// the same version may be in more than one folder
const licenses = new Map();
for (const folder of packages) {
  const { name, version, license } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
  const inside = readdirSync(folder).find(f => /^(licen[cs]e|copying)/i.test(f));
  // for a package that comes without the text, it is kept here
  const file = inside ? join(folder, inside) : join(import.meta.dirname, 'licenses', `${name.replace('/', '__')}.txt`);
  if (!existsSync(file)) throw new Error(`${name} comes without the text of its license (${license}): add it as ${file}`);
  licenses.set(`${name} ${version} (${license})`, readFileSync(file, 'utf8').trim());
}

// only now: the files of the first step were still to be read
rmSync(out, { recursive: true });
for (const { path, contents } of outputFiles) {
  if (!existsSync(dirname(path))) mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents);
}
writeFileSync(
  join(out, 'THIRD-PARTY-LICENSES.txt'),
  `The files in this folder contain code of these packages.\n\n${[...licenses]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([title, text]) => `${'='.repeat(80)}\n${title}\n${'='.repeat(80)}\n\n${text}\n`)
    .join('\n')}`
);

const size = outputFiles.reduce((sum, { contents }) => sum + contents.length, 0);
console.log(`ulabase data: ${outputFiles.length} files, ${Math.round(size / 1024)} KB, with the code of ${licenses.size} packages`);
