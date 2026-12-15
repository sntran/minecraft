// Add the version of 20w14infinite to minecraft-data, for the browser client.
//
// minecraft-data has the packets of protocol 709 with the name "20w13b", but
// it uses the tables of release 1.16.1 for it: the numbers of 737 of 747
// blocks are wrong (FINDINGS.md). This script adds one more version, with
// the name ALIAS (the default is 1.15.9):
// - protocol 709, and the packet definitions of 20w13b;
// - the tables of blocks, items, entities, and biomes, made from the data
//   report of the official server;
// - the major version 1.15 and the data version of 1.15.2. Protocol 709 is
//   the protocol of 1.15.2 with new tables, and the libraries select the
//   chunk format and the features by these values;
// - a name that is a number, because the client compares versions as
//   numbers in many places.
//
// The other values of a block or an item (hardness, light, stack size)
// come from release 1.16.1 or 1.15.2, by the name.
//
// Usage: node client/make-mcdata.js <reports directory> <minecraft-data package directory> [ALIAS]
// The reports come from: java -cp server.jar net.minecraft.data.Main --reports
const fs = require('fs')
const path = require('path')

const [reportsDir, packageDir, alias = '1.15.9'] = process.argv.slice(2)
if (!reportsDir || !packageDir) {
  console.error('Usage: node client/make-mcdata.js <reports directory> <minecraft-data package directory> [ALIAS]')
  process.exit(2)
}
const dataDir = path.join(packageDir, 'minecraft-data', 'data')
const pcDir = path.join(dataDir, 'pc')
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const readPc = (version, kind) => read(path.join(pcDir, version, kind + '.json'))
// A new file, and a rename: the files of the pnpm store are hard links, and
// they must not change.
function write (file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temporary = file + '.new'
  fs.writeFileSync(temporary, typeof value === 'string' ? value : JSON.stringify(value))
  fs.renameSync(temporary, file)
}
const strip = (name) => name.replace(/^minecraft:/, '')
const title = (name) => name.split('_').map((word) => word[0].toUpperCase() + word.slice(1)).join(' ')

const reportBlocks = read(path.join(reportsDir, 'blocks.json'))
const registries = read(path.join(reportsDir, 'registries.json'))
const registry = (name) => Object.entries(registries[name].entries)
  .map(([key, value]) => ({ name: strip(key), id: value.protocol_id }))
  .sort((a, b) => a.id - b.id)

// The blocks of the snapshot that have a different name in release 1.16.1,
// or that no release has. The values come from the block on the right.
const sameAs = {
  soul_fire_torch: 'soul_torch',
  soul_fire_wall_torch: 'soul_wall_torch',
  soul_fire_lantern: 'soul_lantern',
  netherite_stairs: 'stone_stairs',
  neither_portal: 'nether_portal',
  book_box: 'bookshelf',
  ant: 'stone',
  cursor: 'glass',
  zone: 'barrier'
}
function byName (list) {
  const map = new Map()
  for (const entry of list) map.set(entry.name, entry)
  return map
}
const sources = ['1.16.1', '1.15.2']
const lookup = (kind) => {
  const maps = sources.map((version) => byName(readPc(version, kind)))
  return (name) => {
    for (const candidate of [name, sameAs[name]]) {
      for (const map of maps) if (candidate && map.has(candidate)) return map.get(candidate)
    }
    return null
  }
}

// Items.
const itemInfo = lookup('items')
const items = registry('minecraft:item').map(({ name, id }) => {
  const info = itemInfo(name)
  return { id, name, displayName: info ? info.displayName : title(name), stackSize: info ? info.stackSize : 64 }
})
const itemIdByName = new Map(items.map((item) => [item.name, item.id]))
const itemsOf116 = new Map(readPc('1.16.1', 'items').map((item) => [item.id, item.name]))

// Blocks.
const blockInfo = lookup('blocks')
// The order of the report is not the order of the registry.
const blockIds = new Map(registry('minecraft:block').map(({ name, id }) => [name, id]))
const blocks = Object.entries(reportBlocks).map(([fullName, report]) => {
  const name = strip(fullName)
  const id = blockIds.get(name)
  const info = blockInfo(name) || {}
  const states = Object.entries(report.properties || {}).map(([property, values]) => {
    if (values.length === 2 && values[0] === 'true' && values[1] === 'false') {
      return { name: property, type: 'bool', num_values: 2 }
    }
    if (values.every((value) => /^\d+$/.test(value))) {
      return { name: property, type: 'int', num_values: values.length, values }
    }
    return { name: property, type: 'enum', num_values: values.length, values }
  })
  const ids = report.states.map((state) => state.id)
  const defaultState = (report.states.find((state) => state.default) || report.states[0]).id
  const drops = (info.drops || [])
    .map((drop) => itemIdByName.get(itemsOf116.get(drop)))
    .filter((drop) => drop !== undefined)
  return {
    id,
    displayName: info.displayName || title(name),
    name,
    hardness: info.hardness ?? 1,
    resistance: info.resistance ?? 1,
    minStateId: Math.min(...ids),
    maxStateId: Math.max(...ids),
    states,
    drops,
    diggable: info.diggable ?? true,
    transparent: info.transparent ?? false,
    filterLight: info.filterLight ?? 15,
    emitLight: info.emitLight ?? 0,
    boundingBox: info.boundingBox || 'block',
    stackSize: info.stackSize ?? 64,
    material: info.material || 'default',
    defaultState
  }
})
blocks.sort((a, b) => a.id - b.id)
// Check the order of the states: the last property changes fastest.
for (const [fullName, report] of Object.entries(reportBlocks)) {
  const block = blocks.find((entry) => entry.name === strip(fullName))
  for (const state of report.states) {
    let index = 0
    let factor = 1
    for (let i = block.states.length - 1; i >= 0; i--) {
      const property = block.states[i]
      const value = state.properties[property.name]
      const values = property.type === 'bool' ? ['true', 'false'] : property.values
      index += values.indexOf(value) * factor
      factor *= property.num_values
    }
    if (block.minStateId + index !== state.id) {
      throw new Error(`The state order of ${block.name} is not as expected (${state.id}).`)
    }
  }
}

// Collision shapes: by name, if the block has the same number of states.
function collisionShapes () {
  const old = readPc('1.16.1', 'blockCollisionShapes')
  const oldBlocks = new Map(readPc('1.16.1', 'blocks').map((block) => [block.name, block]))
  const result = { blocks: {}, shapes: old.shapes }
  for (const block of blocks) {
    const source = sameAs[block.name] && !old.blocks[block.name] ? sameAs[block.name] : block.name
    const shape = old.blocks[source]
    const stateCount = block.maxStateId - block.minStateId + 1
    const sourceBlock = oldBlocks.get(source)
    const sourceCount = sourceBlock ? sourceBlock.maxStateId - sourceBlock.minStateId + 1 : -1
    if (shape === undefined) result.blocks[block.name] = 1
    else if (!Array.isArray(shape) || sourceCount === stateCount) result.blocks[block.name] = shape
    else result.blocks[block.name] = shape[0]
  }
  return result
}

// Entities.
const entityInfo = lookup('entities')
const entities = registry('minecraft:entity_type').map(({ name, id }) => {
  const info = entityInfo(name) || {}
  return {
    id,
    internalId: id,
    name,
    displayName: info.displayName || title(name),
    width: info.width ?? 0.6,
    height: info.height ?? 1.8,
    type: info.type || 'mob',
    category: info.category || 'UNKNOWN'
  }
})

// Biomes. The new dimensions make more biomes when the server runs; the
// page script gets them from the values of each dimension.
const biomeInfo = lookup('biomes')
const biomes = registry('minecraft:biome').map(({ name, id }) => {
  const info = biomeInfo(name) || {}
  return {
    id,
    name,
    category: info.category || 'none',
    temperature: info.temperature ?? 0.5,
    precipitation: info.precipitation || 'none',
    depth: info.depth ?? 0.1,
    dimension: info.dimension || 'overworld',
    displayName: info.displayName || title(name),
    color: info.color ?? 0x7fa1ff,
    rainfall: info.rainfall ?? 0.5
  }
})

// Foods: by name.
const foods = readPc('1.16.1', 'foods')
  .filter((food) => itemIdByName.has(food.name))
  .map((food) => ({ ...food, id: itemIdByName.get(food.name) }))

const out = path.join(pcDir, alias)
write(path.join(out, 'blocks.json'), blocks)
write(path.join(out, 'items.json'), items)
write(path.join(out, 'entities.json'), entities)
write(path.join(out, 'biomes.json'), biomes)
write(path.join(out, 'blockCollisionShapes.json'), collisionShapes())
write(path.join(out, 'foods.json'), foods)
write(path.join(out, 'version.json'), { version: 709, minecraftVersion: alias, majorVersion: '1.15' })

// The data files of the version. The packets come from 20w13b, the tables
// from this script, and the rest from 1.15.2.
const dataPaths = read(path.join(dataDir, 'dataPaths.json'))
const own = ['blocks', 'items', 'entities', 'biomes', 'blockCollisionShapes', 'foods', 'version']
const fromSnapshot = ['protocol', 'proto', 'particles']
const paths = { ...dataPaths.pc['1.15.2'] }
for (const kind of fromSnapshot) paths[kind] = dataPaths.pc['20w13b'][kind]
for (const kind of own) paths[kind] = 'pc/' + alias
dataPaths.pc[alias] = paths
write(path.join(dataDir, 'dataPaths.json'), JSON.stringify(dataPaths, null, 2))

const versions = read(path.join(dataDir, 'pc', 'common', 'protocolVersions.json')).filter((entry) => entry.minecraftVersion !== alias)
const position = versions.findIndex((entry) => entry.minecraftVersion === '1.15.2')
versions.splice(position, 0, { minecraftVersion: alias, version: 709, dataVersion: 2230, usesNetty: true, majorVersion: '1.15', releaseType: 'release' })
write(path.join(dataDir, 'pc', 'common', 'protocolVersions.json'), JSON.stringify(versions, null, 2))

// data.js lists each data file with a fixed require, so that a bundler
// finds it. The new version goes at the end of the file.
const dataJs = path.join(packageDir, 'data.js')
const marker = '// make-mcdata: ' + alias
let text = fs.readFileSync(dataJs, 'utf8')
if (text.includes(marker)) text = text.slice(0, text.indexOf(marker))
const getters = Object.entries(paths).map(([kind, where]) => kind === 'proto'
  ? `  proto: __dirname + '/minecraft-data/data/${where}/proto.yml'`
  : `  get ${kind} () { return require("./minecraft-data/data/${where}/${kind}.json") }`)
text += `${marker}\nmodule.exports.pc['${alias}'] = {\n${getters.join(',\n')}\n}\n`
write(dataJs, text)

console.log(`minecraft-data: version ${alias} (protocol 709): ${blocks.length} blocks, ` +
  `${Math.max(...blocks.map((block) => block.maxStateId)) + 1} block states, ${items.length} items, ${entities.length} entities, ${biomes.length} biomes`)
