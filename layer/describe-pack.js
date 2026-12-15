// Print a summary of a resource pack directory: the structure of each
// block state file and model, and the size of each texture. The summary
// helps to find why a block does not show. It does not print the files.
// Usage: node layer/describe-pack.js <pack directory>
const fs = require('fs')
const path = require('path')

const root = path.join(process.argv[2], 'assets', 'minecraft')

function list (dir) {
  const full = path.join(root, dir)
  return fs.existsSync(full) ? fs.readdirSync(full, { recursive: true }).filter((f) => fs.statSync(path.join(full, f)).isFile()) : []
}

for (const file of list('blockstates')) {
  const data = JSON.parse(fs.readFileSync(path.join(root, 'blockstates', file)))
  const variants = Object.entries(data.variants || {}).slice(0, 6).map(([key, value]) => {
    const one = Array.isArray(value) ? value : [value]
    return `"${key}" -> ${one.map((v) => Object.entries(v).map(([k, x]) => `${k}=${x}`).join(' ')).join(' | ')}`
  })
  console.log(`blockstates ${file}: ${Object.keys(data).join(',')}; ${Object.keys(data.variants || {}).length} variants; ${variants.join('; ')}`)
}
for (const file of list('models')) {
  const data = JSON.parse(fs.readFileSync(path.join(root, 'models', file)))
  const faces = new Set()
  const extras = new Set()
  for (const element of data.elements || []) {
    for (const key of Object.keys(element)) if (!['from', 'to', 'faces'].includes(key)) extras.add(key)
    for (const face of Object.values(element.faces || {})) for (const key of Object.keys(face)) faces.add(key)
  }
  console.log(`model ${file}: parent=${data.parent}; textures=${JSON.stringify(data.textures || {})}; elements=${(data.elements || []).length}; face keys=${[...faces].join(',')}; element extras=${[...extras].join(',')}; other keys=${Object.keys(data).filter((k) => !['parent', 'textures', 'elements'].includes(k)).join(',')}`)
}
for (const file of list('textures')) {
  const data = fs.readFileSync(path.join(root, 'textures', file))
  if (file.endsWith('.png')) {
    // The width and the height are in the header of a PNG file.
    console.log(`texture ${file}: ${data.readUInt32BE(16)}x${data.readUInt32BE(20)}, color type ${data[25]}, ${data.length} bytes`)
  } else {
    console.log(`texture file ${file}: ${data.length} bytes`)
  }
}
