// Make the table of block state numbers for the ViaProxy plugin.
// Input: the block report of the server (blocks.json) and carriers.json.
// Output: lines "<state number in 20w14infinite> <state number in 1.16>".
// Usage: node layer/make-table.js <blocks.json> <output file>
const fs = require('fs')
const path = require('path')
const mcData = require('minecraft-data')('1.16.1')

const report = JSON.parse(fs.readFileSync(process.argv[2]))
const carriers = JSON.parse(fs.readFileSync(path.join(__dirname, 'carriers.json'))).blocks

function key (properties) {
  return Object.entries(properties || {}).map(([k, v]) => `${k}=${v}`).join(',')
}

// The state number of a block of release 1.16 with the given properties.
function releaseState (name, properties) {
  const block = mcData.blocksByName[name]
  if (!block) throw new Error(`Release 1.16 does not have the block ${name}.`)
  let offset = 0
  for (const state of block.states) {
    let index = 0
    if (state.type === 'bool') index = String(properties[state.name]) === 'true' ? 0 : 1
    else if (state.type === 'enum') index = state.values.indexOf(String(properties[state.name]))
    else index = Number(properties[state.name])
    if (index < 0 || Number.isNaN(index)) throw new Error(`Bad property ${state.name} for ${name}.`)
    offset = offset * state.num_values + index
  }
  return block.minStateId + offset
}

function parseTarget (text) {
  const match = /^([a-z_]+)(?:\[(.*)\])?$/.exec(text)
  const properties = {}
  for (const part of (match[2] || '').split(',').filter(Boolean)) {
    const [k, v] = part.split('=')
    properties[k] = v
  }
  return { name: match[1], properties }
}

const lines = []
for (const [name, rules] of Object.entries(carriers)) {
  const block = report[`minecraft:${name}`]
  if (!block) throw new Error(`The server does not have the block ${name}.`)
  if (mcData.blocksByName[name]) throw new Error(`Release 1.16 has the block ${name} too.`)
  for (const state of block.states) {
    const rule = rules[key(state.properties)] ?? rules['*']
    if (rule === undefined) throw new Error(`No rule for ${name}[${key(state.properties)}].`)
    const target = parseTarget(rule)
    if (report[`minecraft:${target.name}`]) throw new Error(`The server has the block ${target.name}. It can not be a carrier.`)
    // With the rule "*", the carrier has the same properties as the special block.
    const properties = rules[key(state.properties)] === undefined ? state.properties : target.properties
    lines.push(`${state.id} ${releaseState(target.name, properties)}`)
  }
}
fs.writeFileSync(process.argv[3], lines.join('\n') + '\n')
console.log(`table: ${lines.length} block states`)
