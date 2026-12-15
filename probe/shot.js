// Open the browser client in a headless browser on the runner and make
// screenshots. This shows what a player sees.
// Usage: node probe/shot.js <link> <directory>
// Before each screenshot after the first, the script makes a file
// "step-N" in the directory and waits. The session moves the player then.
const fs = require('fs')
const path = require('path')
const { chromium } = require('playwright-core')

const link = process.argv[2]
const dir = process.argv[3]
const names = ['overworld', 'mango', 'ant', 'library']
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function main () {
  const browser = await chromium.launch({
    channel: 'chrome',
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
  })
  // The size of a small tablet in landscape.
  const page = await browser.newPage({ viewport: { width: 1024, height: 600 } })
  page.on('console', (msg) => {
    const text = msg.text()
    if (msg.type() === 'error' || /resource pack/i.test(text)) console.log(`${msg.type()}: ${text.slice(0, 300)}`)
  })
  page.on('pageerror', (err) => console.log('page error: ' + String(err.message).slice(0, 300)))
  await page.goto(link, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await wait(15000)
  // If a dialog shows a button to connect, push it.
  const button = page.getByRole('button', { name: /^(connect|qs connect|save & connect)/i }).first()
  if (await button.count() > 0) {
    await button.click({ timeout: 5000 }).catch((err) => console.log('click: ' + err.message.slice(0, 200)))
    console.log('pushed the connect button')
  }
  for (let i = 0; i < names.length; i++) {
    if (i > 0) fs.writeFileSync(path.join(dir, `step-${i}`), '')
    await wait(i === 0 ? 50000 : 45000)
    await page.screenshot({ path: path.join(dir, `shot-${i + 1}-${names[i]}.png`) })
    console.log(`shot ${i + 1}: ${names[i]}`)
  }
  console.log('text on the page: ' + (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(0, 300))
  await browser.close()
}

main().catch((err) => { console.log('shot error: ' + String(err.stack || err).slice(0, 600)); process.exit(1) })
