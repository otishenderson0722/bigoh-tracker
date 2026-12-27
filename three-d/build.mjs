// Rebuilds the 3D files. See SOURCE.md. Usage: node three-d/build.mjs <talktofit-3d-exercises folder> <folder with node_modules>
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const [from, tools] = process.argv.slice(2).map((p) => resolve(p))
const here = dirname(fileURLToPath(import.meta.url))
const data = join(from, 'data')
const html = readFileSync(join(here, '../index.html'), 'utf8')
const table = JSON.parse(html.match(/const MOVES_3D = (\{[\s\S]*?\n\});/)[1].replace(/,\s*\}$/, '}'))
const ids = [...new Set(Object.values(table).map(([id]) => id))].sort()
const catalog = JSON.parse(readFileSync(join(data, 'catalog.json'), 'utf8'))

for (const folder of ['clips', 'rigs', 'equipment', 'skins']) {
  rmSync(join(here, folder), { recursive: true, force: true })
  mkdirSync(join(here, folder))
}
const copy = (path) => copyFileSync(join(data, path), join(here, path))
const rigs = new Set(), gear = new Set(), moves = {}
for (const id of ids) {
  const entry = catalog.find((e) => e.id === id)
  if (!entry) throw new Error('No such 3D move: ' + id)
  moves[id] = { muscles: entry.muscles.map((m) => [m.name, m.share]), mistakes: entry.mistakes }
  const clip = readFileSync(join(data, `clips/${id}-male.bin`))
  const h = JSON.parse(clip.subarray(8, clip.readUInt32LE(4)).toString())
  copy(`clips/${id}-male.bin`)
  rigs.add(h.rig)
  for (const name of [h.prop, h.stationary, ...(h.pieces ?? []).map((p) => p[0]), ...(h.rigid ?? [])]) if (name) gear.add(name)
}
for (const [folder, names] of [['rigs', rigs], ['equipment', gear]]) for (const name of names) for (const ext of ['json', 'bin']) copy(`${folder}/${name}.${ext}`)
copy('skins/male.jpg')
writeFileSync(join(here, 'moves.json'), JSON.stringify(moves))

const need = createRequire(join(tools, 'x.js'))
need('esbuild').buildSync({
  entryPoints: [join(here, 'src/index.ts')], outfile: join(here, 'player.js'), bundle: true, minify: true,
  format: 'esm', target: 'safari16', nodePaths: [join(tools, 'node_modules')], legalComments: 'inline',
})
writeFileSync(join(here, 'LICENSES.txt'), [
  ['TalktoFit 3D Exercises (3D moves, body and player)', join(from, 'LICENSE')],
  ['gym3d (benches and machines, files named gym-*)', join(data, 'equipment/gym3d-LICENSE.txt')],
  ['three.js (3D drawing, inside player.js)', join(tools, 'node_modules/three/LICENSE')],
].map(([name, path]) => `${name}\n${'='.repeat(name.length)}\n\n${readFileSync(path, 'utf8').trim()}\n`).join('\n\n'))
console.log(`${ids.length} moves, ${rigs.size} bodies, ${gear.size} pieces of gear`)
