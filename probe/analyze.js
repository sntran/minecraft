// Compare the server data with the data that the client library has.
// Usage: node probe/analyze.js
const fs = require('fs')
const path = require('path')
const run = path.join(__dirname, '..', 'run')
const report = JSON.parse(fs.readFileSync(path.join(run, 'gen', 'reports', 'blocks.json')))
const registries = JSON.parse(fs.readFileSync(path.join(run, 'gen', 'reports', 'registries.json')))
const mcData = require('minecraft-data')('20w13b')

// 1. Blocks.
const stateName = {}
let serverStates = 0
const missing = []
const moved = []
for (const [fullName, block] of Object.entries(report)) {
  const name = fullName.replace('minecraft:', '')
  const ids = block.states.map(s => s.id)
  for (const id of ids) stateName[id] = name
  serverStates += ids.length
  const known = mcData.blocksByName[name]
  if (!known) missing.push(`${name} (${Math.min(...ids)}-${Math.max(...ids)})`)
  else if (known.minStateId !== Math.min(...ids)) moved.push(name)
}
const serverNames = new Set(Object.keys(report).map(n => n.replace('minecraft:', '')))
const extra = Object.keys(mcData.blocksByName).filter(n => !serverNames.has(n))
console.log(`server blocks: ${Object.keys(report).length}, server block states: ${serverStates}`)
console.log(`library blocks: ${Object.keys(mcData.blocksByName).length}`)
console.log(`blocks that the library does not have (${missing.length}): ${missing.join(', ')}`)
console.log(`blocks that only the library has (${extra.length}): ${extra.join(', ')}`)
console.log(`blocks with a different first state number: ${moved.length} of ${Object.keys(report).length}`)
console.log(`first blocks with a different number: ${moved.slice(0, 8).join(', ')}`)

// 2. Registries.
for (const key of ['minecraft:item', 'minecraft:entity_type', 'minecraft:biome', 'minecraft:dimension_type', 'minecraft:particle_type']) {
  const reg = registries[key]
  if (!reg) { console.log(`registry ${key}: not in the report`); continue }
  const names = Object.keys(reg.entries).map(n => n.replace('minecraft:', ''))
  let known = null
  if (key === 'minecraft:item') known = mcData.itemsByName
  if (key === 'minecraft:entity_type') known = mcData.entitiesByName
  if (key === 'minecraft:biome') known = mcData.biomesByName
  const unknown = known ? names.filter(n => !known[n]) : []
  console.log(`registry ${key}: ${names.length} entries` + (known ? `, not in the library (${unknown.length}): ${unknown.slice(0, 40).join(', ')}` : `: ${names.slice(0, 12).join(', ')}`))
}

// 3. Chunks. Decode each saved chunk with the two chunk formats.
const logs = path.join(run, 'logs')
const files = fs.readdirSync(logs).filter(f => f.startsWith('chunk-')).sort()
for (const file of files) {
  const saved = JSON.parse(fs.readFileSync(path.join(logs, file)))
  const data = Buffer.from(saved.chunkData, 'base64')
  const line = [`${file}: x=${saved.x} z=${saved.z} bitMap=${saved.bitMap} bytes=${saved.dataLength} biomes=${saved.biomeCount} [${(saved.biomes || []).slice(0, 4).join(',')}] blockEntities=${(saved.blockEntities || []).length}`]
  for (const format of ['1.15.2', '1.16.1']) {
    try {
      const Chunk = require('prismarine-chunk')(format)
      const chunk = new Chunk()
      chunk.load(data, saved.bitMap, true, saved.groundUp)
      const seen = {}
      for (let y = 0; y < 256; y += 3) {
        for (let x = 0; x < 16; x += 3) {
          for (let z = 0; z < 16; z += 3) {
            const id = chunk.getBlockStateId({ x, y, z })
            const name = stateName[id] || `unknown:${id}`
            seen[name] = (seen[name] || 0) + 1
          }
        }
      }
      const top = Object.entries(seen).sort((a, b) => b[1] - a[1]).slice(0, 7).map(([n, c]) => `${n}=${c}`)
      line.push(`  format ${format}: ${top.join(' ')}`)
    } catch (err) {
      line.push(`  format ${format}: error: ${String(err.message).slice(0, 160)}`)
    }
  }
  console.log(line.join('\n'))
}
