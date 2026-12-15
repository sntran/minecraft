// Make the resource pack that gives the carrier blocks the look of the
// special blocks of 20w14infinite, for a client of release 1.21.4 through
// ViaProxy. The pack also has the special blocks with their own names, for a
// client of protocol 709 (client/make-mcdata.js). A client of 1.21.4 never
// gets these names, thus one pack is correct for the two clients.
// Input: a directory with the assets of the game (it contains
// assets/minecraft/...), and carriers.json.
// Output: a directory with the files of the pack. Make a zip file from it.
// The pack contains files of the game. Do not put it in the repository.
// Usage: node layer/make-pack.js <game files> <output directory>
const fs = require('fs')
const path = require('path')

const game = path.join(process.argv[2], 'assets', 'minecraft')
const out = process.argv[3]
const carriers = JSON.parse(fs.readFileSync(path.join(__dirname, 'carriers.json'))).blocks

// These models are in each release. The pack does not copy them.
const common = new Set(['block', 'cube', 'cube_all', 'cube_column', 'cube_bottom_top', 'cube_top', 'orientable',
  'orientable_with_bottom', 'orientable_vertical', 'stairs', 'inner_stairs', 'outer_stairs', 'thin_block'])

// The states of a carrier that the pack must not change.
const keep = {
  blackstone_slab: {
    'type=bottom': { model: 'block/blackstone_slab' },
    'type=top': { model: 'block/blackstone_slab_top' }
  }
}

const copied = { models: new Set(), textures: new Set() }
const problems = []

function strip (name) {
  return name.replace(/^minecraft:/, '')
}

// The browser client does not show a block if a name in the pack starts
// with "minecraft:". Thus the pack has the names without this prefix.
function plain (data) {
  return JSON.stringify(data).replace(/"minecraft:(block|item)\//g, '"$1/')
}

function write (file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, data)
}

function copyTexture (name) {
  name = strip(name)
  if (copied.textures.has(name)) return
  copied.textures.add(name)
  const from = path.join(game, 'textures', `${name}.png`)
  if (!fs.existsSync(from)) { problems.push(`no texture ${name}`); return }
  write(path.join(out, 'assets', 'minecraft', 'textures', `${name}.png`), fs.readFileSync(from))
  if (fs.existsSync(`${from}.mcmeta`)) {
    write(path.join(out, 'assets', 'minecraft', 'textures', `${name}.png.mcmeta`), fs.readFileSync(`${from}.mcmeta`))
  }
}

function copyModel (name) {
  name = strip(name)
  if (copied.models.has(name) || common.has(name.replace(/^block\//, ''))) return
  copied.models.add(name)
  const from = path.join(game, 'models', `${name}.json`)
  if (!fs.existsSync(from)) { problems.push(`no model ${name}`); return }
  const model = JSON.parse(fs.readFileSync(from))
  write(path.join(out, 'assets', 'minecraft', 'models', `${name}.json`), plain(model))
  if (model.parent) copyModel(model.parent)
  for (const texture of Object.values(model.textures || {})) {
    if (typeof texture === 'string' && !texture.startsWith('#')) copyTexture(texture)
  }
}

function copyVariantModels (variant) {
  for (const one of Array.isArray(variant) ? variant : [variant]) copyModel(one.model)
}

const states = {}
for (const [name, rules] of Object.entries(carriers)) {
  const file = path.join(game, 'blockstates', `${name}.json`)
  if (!fs.existsSync(file)) { problems.push(`no block states for ${name}`); continue }
  const source = JSON.parse(fs.readFileSync(file))
  if (!source.variants) { problems.push(`${name} has no variants`); continue }
  for (const variant of Object.values(source.variants)) copyVariantModels(variant)
  for (const [state, target] of Object.entries(rules)) {
    const match = /^([a-z_]+)(?:\[(.*)\])?$/.exec(target)
    const carrier = match[1]
    if (state === '*') {
      // The carrier has the same properties as the special block.
      states[carrier] = { variants: source.variants }
      continue
    }
    const variant = source.variants[state]
    if (!variant) { problems.push(`${name} has no variant "${state}"`); continue }
    states[carrier] = states[carrier] || { variants: { ...(keep[carrier] || {}) } }
    // The pack knows only the property "type" of a carrier with properties.
    const key = (match[2] || '').split(',').filter((part) => part.startsWith('type=')).join(',')
    states[carrier].variants[key] = variant
  }
}
// The blocks with their own names. Release 1.15.2 has none of them.
const native = [...Object.keys(carriers), 'neither_portal', 'soul_fire_torch', 'soul_fire_wall_torch', 'soul_fire_lantern']
for (const name of native) {
  const file = path.join(game, 'blockstates', `${name}.json`)
  if (!fs.existsSync(file)) { problems.push(`no block states for ${name}`); continue }
  const source = JSON.parse(fs.readFileSync(file))
  for (const variant of Object.values(source.variants || {})) copyVariantModels(variant)
  for (const part of source.multipart || []) copyVariantModels(part.apply)
  states[name] = source
}
for (const [carrier, data] of Object.entries(states)) {
  write(path.join(out, 'assets', 'minecraft', 'blockstates', `${carrier}.json`), plain(data))
}
write(path.join(out, 'pack.mcmeta'), JSON.stringify({
  pack: { pack_format: 46, description: 'The special blocks of 20w14infinite' }
}))

console.log(`pack: ${Object.keys(states).length} block state files, ${copied.models.size} models, ${copied.textures.size} textures`)
console.log(`models: ${[...copied.models].join(' ')}`)
console.log(`textures: ${[...copied.textures].join(' ')}`)
if (problems.length > 0) console.log(`problems: ${problems.join('; ')}`)
