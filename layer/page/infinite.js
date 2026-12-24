// A script for the page of the browser client (minecraft-web-client 3.0.0).
// The web server adds it to the page before the scripts of the client.
//
// The client is a client of release 1.21.4. It thinks that each dimension
// of 20w14infinite is the overworld. This script gets the values of the
// dimension from the web server (/dims/dim-<number>.json, made by
// layer/dimdump.sh) and changes the sky of the client:
// - the time of the world (the length of a day, or a fixed time)
// - the color of the fog
// - the size and the tint of the sun and the moon
// - the height of the clouds
// - the light of the blocks, if the dimension has a bright ambient light
// The script also shows a sign while a dimension loads.
//
// The script sends a report to the web server (/infinite-log): the memory
// and the longest pause of the page each 2 seconds, and each event that
// can end a game (an end of the connection, an error, a lost graphics
// context). The web hook writes the report to the file run/logs/page.log.
// This shows what occurred on a phone when the page stops.
//
// The names world.skyboxRenderer, world.worldRendererConfig, and
// world.allChunksFinished are internal names of release 3.0.0. The time
// packet (update_time) is a packet of release 1.21.4.
(function () {
  'use strict'

  var wanted = null // The values of the dimension where the player is, or null.
  var loadingSince = 0
  var hooked = null
  var sign = null

  // The workers of the renderer. A patched mesher worker (client/
  // renderer-patches) takes the generated biomes of a dimension with their
  // colors (the message "infiniteBiomes"). A worker that the renderer makes
  // later gets the last message too.
  var workers = []
  var biomeMessage = null
  var NativeWorker = window.Worker
  if (NativeWorker) {
    var TrackedWorker = function (url, options) {
      var worker = new NativeWorker(url, options)
      workers.push(worker)
      worker.addEventListener('message', function (event) {
        if (event.data && event.data.type === 'infiniteBiomesDirty') rebuildSections(event.data.sections || [])
      })
      if (biomeMessage) {
        try { worker.postMessage(biomeMessage) } catch (err) {}
      }
      return worker
    }
    TrackedWorker.prototype = NativeWorker.prototype
    window.Worker = TrackedWorker
  }

  // The biome where the player is, from the values of the dimension.
  var biomeById = {}
  var playerBiome = null
  var playerBiomeTime = 0
  var readyReported = false
  var nearReported = false

  // A dimension that the client builds slowly gets a render distance of 2
  // (for example "sos": stacked slabs, flower pots, fences, and panes, with
  // much geometry). The usual distance comes back at the next change of the
  // world. The server also makes a new dimension slowly (approximately 10
  // columns each second), thus only the time in which the client has work
  // counts: from the first section, while sections wait for the client.
  // After 8 seconds of work, the script computes the time that is left from
  // the sections that wait. A device with many frames each second is not
  // slow. The limits come from tests (FINDINGS.md, "Fourteenth test" and
  // "Fifteenth test").
  var SLOW_CHECK_MS = 8000
  var SLOW_SECONDS_LEFT = 25
  var FAST_FPS = 75
  var work = null // The work of the client since the last change of the world.
  var loweredFrom = null

  // Send one line of the report. The browser sends it also if the page
  // stops immediately after this call.
  var pageId = Math.random().toString(36).slice(2, 6)

  function report (type, data) {
    try {
      var who = hooked && hooked.username ? String(hooked.username).slice(0, 16) : ''
      var line = JSON.stringify(Object.assign({ page: pageId, who: who, type: type, at: Math.round(performance.now() / 1000) }, data || {}))
      navigator.sendBeacon('/infinite-log', line.slice(0, 1500))
    } catch (err) {}
  }

  // The device: no name of the person, and no full browser text.
  function reportDevice () {
    var gl = null
    var renderer = ''
    try {
      gl = document.createElement('canvas').getContext('webgl')
      var info = gl && gl.getExtension('WEBGL_debug_renderer_info')
      renderer = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : ''
    } catch (err) {}
    var agent = navigator.userAgent
    var browser = /(Chrome|Firefox|Version)\/(\d+)/.exec(agent)
    report('device', {
      memoryGB: navigator.deviceMemory,
      cores: navigator.hardwareConcurrency,
      screen: screen.width + 'x' + screen.height + '@' + window.devicePixelRatio,
      system: /Android/.test(agent) ? 'Android' : /iPhone|iPad/.test(agent) ? 'iOS' : 'other',
      browser: browser ? browser[1] + ' ' + browser[2] : '',
      graphics: renderer.slice(0, 120),
      heapLimitMB: performance.memory ? Math.round(performance.memory.jsHeapSizeLimit / 1e6) : null
    })
  }

  var lastBeat = performance.now()
  var longestPause = 0
  var beats = 0

  // The pause is the time in which the page could not run a timer.
  function measurePause () {
    var now = performance.now()
    longestPause = Math.max(longestPause, now - lastBeat - 250)
    lastBeat = now
  }

  function beat () {
    var world = window.world
    var bot = hooked
    var memory = performance.memory
    report('beat', {
      heapMB: memory ? Math.round(memory.usedJSHeapSize / 1e6) : null,
      pauseMs: Math.round(longestPause),
      dimension: wanted ? wanted.number : null,
      columns: bot && bot.world && bot.world.getColumns ? bot.world.getColumns().length : null,
      sections: world && world.sectionObjects ? Object.keys(world.sectionObjects).length : null,
      waiting: world && world.sectionsWaiting ? world.sectionsWaiting.size : null,
      ready: world ? !!world.allChunksFinished : null,
      distance: window.options ? window.options.renderDistance : null,
      fps: world ? world.lastFps : null,
      hidden: document.hidden,
      // Before the client joins: the text on the screen, for example the
      // step of the start that takes long.
      screen: bot ? undefined : screenText().slice(0, 100)
    })
    longestPause = 0
  }

  function screenText () {
    return document.body ? document.body.innerText.replace(/\s+/g, ' ') : ''
  }

  // If one request of the start gets no answer, the client waits without an
  // end and shows no error. This occurred one time in a test through a
  // tunnel. Thus, if the client must join by itself and nothing changes for
  // 30 seconds (no new file, no new text), the page loads again. The
  // browser keeps the files that it has. The limit is 3 times.
  var STALL_MS = 30000
  var startState = ''
  var startChanged = performance.now()

  function watchStart () {
    if (hooked || !/[?&]autoConnect=1/.test(location.search)) return
    var files = performance.getEntriesByType('resource').filter(function (entry) { return entry.name.indexOf('/infinite-log') < 0 }).length
    // The client changes the dots and the clocks of its text all the time,
    // and it adds a message after 20 seconds without progress.
    var state = files + screenText().replace(/No progress for \d+ s( Reconnect)?/, '').replace(/[\d.\s]+/g, '')
    if (state !== startState || document.hidden) {
      startState = state
      startChanged = performance.now()
    }
    if (performance.now() - startChanged < STALL_MS) return
    startChanged = performance.now()
    try {
      var count = Number(sessionStorage.getItem('infinite-reloads') || 0)
      if (count >= 3) return
      sessionStorage.setItem('infinite-reloads', count + 1)
    } catch (err) { return }
    report('reload', { screen: screenText().slice(0, 100), files: files })
    location.reload()
  }

  // ViaProxy puts the dimension number in the world name.
  // With ViaProxy (release 1.21.4), the number is in the world name. With a
  // client of protocol 709, the packet has the number. The overworld, the
  // nether, and the end (0, -1, 1) keep the usual sky.
  function numberOf (packet) {
    if (packet && typeof packet.dimension === 'number') {
      return [0, -1, 1].indexOf(packet.dimension) >= 0 ? null : packet.dimension
    }
    var name = packet && packet.worldState && packet.worldState.name
    var match = /^minecraft:overworld(-?\d+)$/.exec(name || '')
    return match ? Number(match[1]) : null
  }

  function onWorld (packet) {
    var name = packet && (packet.worldState ? packet.worldState.name : packet.dimension)
    var number = numberOf(packet)
    wanted = null
    loadingSince = Date.now()
    readyReported = false
    nearReported = false
    work = { ms: 0, last: 0, first: 0, frames: 0, samples: 0, checked: false }
    if (loweredFrom !== null && window.options) {
      window.options.renderDistance = loweredFrom
      loweredFrom = null
    }
    report('world', { name: String(name).slice(0, 80) })
    try { sessionStorage.removeItem('infinite-reloads') } catch (err) {}
    if (number === null) return
    showSign('Loading the dimension ' + number + ' ...')
    fetch('/dims/dim-' + number + '.json')
      .then(function (response) {
        if (!response.ok) throw new Error('status ' + response.status)
        return response.json()
      })
      .then(function (values) { wanted = values })
      .catch(function (err) { console.warn('[infinite] No values for the dimension ' + number + ': ' + err.message) })
  }

  // The client puts its connection in window.bot. The packets "login" and
  // "respawn" have the world name. The script must listen before the login.
  function hook (bot) {
    if (!bot || !bot._client || bot === hooked) return
    hooked = bot
    bot._client.on('login', onWorld)
    bot._client.on('respawn', onWorld)
    // This function must get the packet before the functions of the client.
    bot._client.prependListener('update_time', onTime)
    bot._client.on('end', function (reason) { report('end', { reason: String(reason).slice(0, 300) }) })
    bot._client.on('error', function (err) { report('client-error', { message: String(err && err.message).slice(0, 300) }) })
    bot._client.on('kick_disconnect', function (packet) { report('kick', { reason: JSON.stringify(packet).slice(0, 300) }) })
    bot._client.prependListener('resource_pack_send', onResourcePack)
    guardWrites(bot._client)
    report('connect', {})
  }

  // The resource pack is on the same site as this page. The server does not
  // know the address of the site: it can be a tunnel or a local address.
  function onResourcePack (packet) {
    if (packet && /\/pack\.zip$/.test(packet.url || '')) packet.url = location.origin + '/pack.zip'
  }

  // One packet that the client can not encode stops the encoder of the
  // connection. Then no packet goes to the server, also no chat. In a test,
  // a packet with an item and no value for the item did this. This function
  // encodes each packet before the client sends it. An item packet without
  // an item gets an empty item. A different packet that can not be encoded
  // is not sent. The report has the name of the packet.
  var ITEM_PACKETS = { window_click: 'item', set_creative_slot: 'item', edit_book: 'new_book' }

  function guardWrites (client) {
    var write = client.write
    if (typeof write !== 'function' || client.__infiniteGuard) return
    client.__infiniteGuard = true
    client.write = function (name, params) {
      var serializer = this.serializer
      if (serializer && typeof serializer.createPacketBuffer === 'function') {
        var field = ITEM_PACKETS[name]
        if (field && params && params[field] == null) {
          params[field] = { present: false }
          report('packet-fixed', { name: name, field: field })
        }
        try {
          serializer.createPacketBuffer({ name: name, params: params })
        } catch (err) {
          report('packet-dropped', {
            name: String(name),
            fields: params ? Object.keys(params).join(',') : '',
            message: String(err && err.message).slice(0, 200)
          })
          return
        }
      }
      return write.apply(this, arguments)
    }
  }

  function watchBot () {
    var descriptor = Object.getOwnPropertyDescriptor(window, 'bot')
    if (descriptor && descriptor.set) return
    var value = descriptor ? descriptor.value : undefined
    hook(value)
    Object.defineProperty(window, 'bot', {
      configurable: true,
      enumerable: true,
      get: function () { return value },
      set: function (bot) { value = bot; hook(bot) }
    })
  }

  function showSign (text) {
    if (!sign) {
      sign = document.createElement('div')
      sign.style.cssText = 'position:fixed;top:12%;left:50%;transform:translateX(-50%);z-index:9000;' +
        'padding:8px 14px;background:rgba(0,0,0,0.7);color:#fff;font:16px monospace;pointer-events:none;'
      document.documentElement.appendChild(sign)
    }
    sign.textContent = text
    sign.style.display = 'block'
  }

  function hideSign () {
    if (sign) sign.style.display = 'none'
  }

  function clamp (value) {
    return Math.max(0, Math.min(1, value))
  }

  // The angle of the sun in the game for a time of the overworld, in
  // ticks: 0 is noon, 0.5 is midnight.
  function usualAngle (time) {
    var f = (time / 24000) % 1 - 0.25
    if (f < 0) f++
    var g = 1 - (Math.cos(f * Math.PI) + 1) / 2
    return f + (g - f) / 3
  }

  // The time of the overworld that gives this angle of the sun.
  function timeForAngle (angle) {
    var start = usualAngle(0)
    var target = ((angle - start) % 1 + 1) % 1
    var low = 0
    var high = 24000
    while (high - low > 1) {
      var middle = (low + high) / 2
      if (((usualAngle(middle) - start) % 1 + 1) % 1 < target) low = middle
      else high = middle
    }
    return Math.round(low) % 24000
  }

  // The client knows only the day of the overworld: 24000 ticks. The sky,
  // the stars, and the light of the blocks all use the time of the world.
  // Thus the script changes the time in each time packet to the time of
  // the overworld that gives the same angle of the sun in this dimension.
  function timeFunction (values) {
    var samples = values.calls.getTimeOfDay
    var fixed = samples.every(function (sample) { return sample[1] === samples[0][1] })
    if (fixed) {
      var time = timeForAngle(samples[0][1])
      return function () { return time }
    }
    var ticksPerDay = values.fields.ticksPerDay
    // A dimension with its own class and a moving sun uses the usual day.
    if (!ticksPerDay) return null
    return function (worldTime) {
      return Math.floor((worldTime % ticksPerDay) / ticksPerDay * 24000)
    }
  }

  function onTime (packet) {
    if (!wanted || !packet || !packet.time) return
    if (!wanted.time) wanted.time = { convert: timeFunction(wanted) }
    if (!wanted.time.convert) return
    // The time in the packet has 64 bits: two numbers of 32 bits, or a BigInt.
    var worldTime = typeof packet.time === 'bigint'
      ? Number(packet.time)
      : packet.time[0] * 4294967296 + (packet.time[1] >>> 0)
    var time = wanted.time.convert(Math.abs(worldTime))
    // The client must not move the time between the packets. Release 1.21.4
    // has a field for this. In protocol 709, a negative time stops the day.
    if ('tickDayTime' in packet) {
      packet.time = typeof packet.time === 'bigint' ? BigInt(time) : [0, time]
      packet.tickDayTime = false
    } else {
      var stopped = -Math.max(time, 1)
      packet.time = typeof packet.time === 'bigint' ? BigInt(stopped) : [-1, (stopped + 4294967296) >>> 0]
    }
  }

  // The fog color in the game is a function of the brightness of the day.
  // The JSON has five samples of the function for the usual fog color of
  // a biome. This function makes a line between the samples.
  function rgb (color) {
    return [(color >> 16 & 255) / 255, (color >> 8 & 255) / 255, (color & 255) / 255]
  }

  // The generated biomes of the dimension, with the colors of the game.
  function biomeEntries (values) {
    return (values.biomes || []).filter(function (biome) {
      return /^_generated:/.test(biome.name)
    }).map(function (biome) {
      var entry = { id: biome.id, name: biome.name, temperature: biome.getTemperature, rainfall: biome.getDownfall }
      if (typeof biome.getGrassColor === 'number') entry.grass = biome.getGrassColor
      if (typeof biome.getFoliageColor === 'number') entry.foliage = biome.getFoliageColor
      if (typeof biome.getWaterColor === 'number') entry.water = biome.getWaterColor
      return entry
    })
  }

  function sendBiomes (world, values) {
    var entries = biomeEntries(values)
    if (!entries.length) return
    biomeMessage = { type: 'infiniteBiomes', biomes: entries }
    report('biomes', { count: entries.length, columns: Object.keys(world.loadedChunks || {}).length, afterMs: Date.now() - loadingSince })
    workers.forEach(function (worker) {
      try { worker.postMessage(biomeMessage) } catch (err) {}
    })
  }

  // A worker gives the sections that it built with a color of plains before
  // the colors came. Only these sections are built again.
  function rebuildSections (sections) {
    var world = window.world
    var Vec3 = hooked && hooked.entity && hooked.entity.position.constructor
    if (!world || !world.setSectionDirty || !Vec3 || !sections.length) return
    sections.forEach(function (key) {
      var parts = String(key).split(',').map(Number)
      if (parts.length === 3 && parts.every(isFinite)) world.setSectionDirty(new Vec3(parts[0], parts[1], parts[2]))
    })
    report('remesh', { sections: sections.length })
  }

  function currentBiome () {
    var now = Date.now()
    if (now - playerBiomeTime < 500) return playerBiome
    playerBiomeTime = now
    try {
      var block = hooked && hooked.entity && hooked.blockAt(hooked.entity.position)
      var id = block && block.biome ? block.biome.id : null
      if (id !== null && biomeById[id]) playerBiome = biomeById[id]
    } catch (err) {}
    return playerBiome
  }

  // The fog color in the game is a function of the fog color of the biome
  // and of the brightness of the day. For each color part it is
  // a + b * input; the values have the samples for black and for white at
  // five levels of brightness (FINDINGS.md, "Twelfth test").
  function fogFunction (values) {
    var calls = values.calls.getBrightnessDependentFogColor
    if (!calls.slice(0, 5).every(function (sample) { return Array.isArray(sample[2]) })) return null
    var usual = calls[0][0]
    var white = calls.length >= 15 ? calls.slice(5, 10).map(function (sample) { return sample[2] }) : null
    var black = calls.length >= 15 ? calls.slice(10, 15).map(function (sample) { return sample[2] }) : null
    var plain = calls.slice(0, 5).map(function (sample) { return sample[2] })
    function at (index, input) {
      if (!white) return plain[index]
      return [0, 1, 2].map(function (k) { return black[index][k] + (white[index][k] - black[index][k]) * input[k] })
    }
    return function (partial) {
      var biome = currentBiome()
      var input = biome && typeof biome.getFogColor === 'number' ? rgb(biome.getFogColor) : usual
      var brightness = clamp(2 * Math.cos(this.getCelestialAngle(partial || 0) * Math.PI * 2) + 0.5)
      var index = Math.min(3, Math.floor(brightness * 4))
      var part = brightness * 4 - index
      var low = at(index, input)
      var high = at(index + 1, input)
      return {
        x: low[0] + (high[0] - low[0]) * part,
        y: low[1] + (high[1] - low[1]) * part,
        z: low[2] + (high[2] - low[2]) * part
      }
    }
  }

  // The sky color of the biome where the player is, darker at night as in
  // the renderer.
  function skyFunction () {
    return function (x, z, partial) {
      var biome = currentBiome()
      if (!biome || typeof biome.getSkyColor !== 'number') return null
      var brightness = clamp(2 * Math.cos(Math.PI * 2 * this.getCelestialAngle(partial || 0)) + 0.5)
      var color = rgb(biome.getSkyColor)
      return { x: color[0] * brightness, y: color[1] * brightness, z: color[2] * brightness }
    }
  }

  function sunAndMoon (world) {
    var group = world.scene && world.scene.children.find(function (child) { return child.name === 'sun-moon' })
    return group && group.children.length >= 2 ? [group.children[0], group.children[1]] : null
  }

  // Change one mesh of the sky, and keep its first values for restore().
  function setMesh (mesh, scale, tint) {
    if (!mesh.userData.infinite) {
      mesh.userData.infinite = { scale: mesh.scale.x, color: mesh.material.color.getHex() }
    }
    mesh.scale.setScalar(mesh.userData.infinite.scale * scale)
    mesh.material.color.setRGB(tint[0], tint[1], tint[2])
  }

  function restore (world) {
    var sky = world.skyboxRenderer
    var config = world.worldRendererConfig
    var saved = sky.infinite
    if (!saved) return
    delete sky.getFogColor
    delete sky.getSkyColor
    biomeById = {}
    playerBiome = null
    config.cloudHeight = saved.cloudHeight
    config.enableLighting = saved.enableLighting
    var meshes = sunAndMoon(world)
    if (meshes) {
      meshes.forEach(function (mesh) {
        if (!mesh.userData.infinite) return
        mesh.scale.setScalar(mesh.userData.infinite.scale)
        mesh.material.color.setHex(mesh.userData.infinite.color)
      })
    }
    delete sky.infinite
  }

  function apply (world, values) {
    var sky = world.skyboxRenderer
    var config = world.worldRendererConfig
    var calls = values.calls
    restore(world)
    sky.infinite = { values: values, cloudHeight: config.cloudHeight, enableLighting: config.enableLighting }
    biomeById = {}
    ;(values.biomes || []).forEach(function (biome) { biomeById[biome.id] = biome })
    playerBiome = biomeEntries(values).length ? biomeById[biomeEntries(values)[0].id] : null
    playerBiomeTime = 0
    var fog = fogFunction(values)
    if (fog) sky.getFogColor = fog
    var skyColor = skyFunction()
    var usualSky = Object.getPrototypeOf(sky).getSkyColor
    sky.getSkyColor = function (x, z, partial) {
      return skyColor.call(this, x, z, partial) || usualSky.call(this, x, z, partial)
    }
    sendBiomes(world, values)
    var meshes = sunAndMoon(world)
    if (meshes) {
      // The usual sizes in the game are 30 for the sun and 20 for the moon.
      setMesh(meshes[0], calls.getSunSize / 30, calls.getSunTint)
      setMesh(meshes[1], calls.getMoonSize / 20, calls.getMoonTint)
    }
    config.cloudHeight = calls.getCloudHeight
    // A dimension with no sky light gets its light from the ambient light.
    // The client can not show an ambient light. If the ambient light is
    // more than one half, show the blocks with full light.
    var ramp = values.fields.brightnessRamp
    if (!values.hasSkyLight && ramp && ramp[0] > 0.5) config.enableLighting = false
    sky.updateSkyColors()
  }

  function tick () {
    measurePause()
    if (++beats % 8 === 0) {
      beat()
      watchStart()
    }
    watchBot()
    var world = window.world
    if (!world || !world.skyboxRenderer || !world.worldRendererConfig) return
    var applied = world.skyboxRenderer.infinite ? world.skyboxRenderer.infinite.values : null
    try {
      if (wanted && applied !== wanted) apply(world, wanted)
      if (!wanted && applied) restore(world)
    } catch (err) {
      console.warn('[infinite] The sky did not change: ' + err.message)
      wanted = null
    }
    // The renderer can hide the far sections when the frames are slow.
    if (world.worldRendererConfig.autoLowerRenderDistance === false) world.worldRendererConfig.autoLowerRenderDistance = true

    // The time from the change of the world until the chunks are ready.
    var waited = Date.now() - loadingSince
    checkSpeed(world)
    if (!nearReported && waited > 500 && (world.allChunksFinished || nearColumnsReady(world))) {
      nearReported = true
      report('near', { seconds: Math.round(waited / 100) / 10 })
    }
    if (!readyReported && waited > 2000 && world.allChunksFinished) {
      readyReported = true
      report('ready', { seconds: Math.round(waited / 100) / 10, sections: world.sectionObjects ? Object.keys(world.sectionObjects).length : null })
    }
    // The sign goes away when the player can move: the columns around the
    // player are ready. It also goes away after one minute.
    if (sign && sign.style.display !== 'none' && (nearReported || waited > 60000)) hideSign()
  }

  // The column of the player and the 8 columns around it.
  function nearColumnsReady (world) {
    var position = hooked && hooked.entity && hooked.entity.position
    if (!position || !world.finishedChunks) return false
    var x = Math.floor(position.x / 16)
    var z = Math.floor(position.z / 16)
    for (var i = -1; i <= 1; i++) {
      for (var k = -1; k <= 1; k++) {
        if (!world.finishedChunks[(x + i) * 16 + ',' + (z + k) * 16]) return false
      }
    }
    return true
  }

  // Lower the render distance if the client itself is slow.
  function checkSpeed (world) {
    var now = performance.now()
    if (!work || work.checked || readyReported || !world.sectionsWaiting) return
    var built = world.sectionObjects ? Object.keys(world.sectionObjects).length : 0
    var waiting = world.sectionsWaiting.size
    if (work.last && waiting > 0 && built > 0) {
      work.ms += now - work.last
      work.frames += world.lastFps || 0
      work.samples++
    } else if (!work.ms) {
      work.first = built
    }
    work.last = now
    if (work.ms < SLOW_CHECK_MS) return
    work.checked = true
    var rate = Math.round((built - work.first) / (work.ms / 1000) * 10) / 10
    var fps = Math.round(work.frames / work.samples)
    var options = window.options
    var secondsLeft = Math.round(waiting / Math.max(rate, 0.1))
    var slow = secondsLeft > SLOW_SECONDS_LEFT && fps < FAST_FPS
    var data = { slow: slow, sectionsPerSecond: rate, waiting: waiting, secondsLeft: secondsLeft, fps: fps }
    if (slow && options && options.renderDistance > 2) {
      loweredFrom = options.renderDistance
      options.renderDistance = 2
      data.from = loweredFrom
      data.to = 2
    }
    report('speed', data)
  }

  window.addEventListener('error', function (event) {
    report('error', { message: String(event.message).slice(0, 300), source: String(event.filename).split('/').pop() + ':' + event.lineno })
  })
  window.addEventListener('unhandledrejection', function (event) {
    report('rejection', { message: String(event.reason && (event.reason.message || event.reason)).slice(0, 300) })
  })
  // These events do not go up to the document, thus listen on the way down.
  document.addEventListener('webglcontextlost', function () { report('graphics-lost', {}) }, true)
  document.addEventListener('webglcontextrestored', function () { report('graphics-restored', {}) }, true)
  document.addEventListener('visibilitychange', function () { report('visible', { hidden: document.hidden }) })
  window.addEventListener('pagehide', function () { report('page-hide', {}) })
  reportDevice()

  watchBot()
  setInterval(tick, 250)
})()
