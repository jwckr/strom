// Preloaded into the real start.mjs by launcher.test.mjs. Its one fixed TCP port becomes a
// Unix socket in the test folder. The kernel still decides who binds first, without any network.
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { Server } from 'node:net'
import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'

// Count attempted builds without ever launching npm or the native BLE build.
if (process.env.STROM_TEST_BUILD) {
  childProcess.spawnSync = (file, args) => {
    if (file === '/bin/bash') return { status: 0 }
    assert.ok(['npm', 'npm.cmd'].includes(file))
    assert.deepEqual(args, ['run', 'build'])
    console.log('npm run build')
    return { status: Number(process.env.STROM_TEST_BUILD) }
  }
  syncBuiltinESMExports()
}

const socketPath = process.env.STROM_TEST_SOCKET
// Pretend that nobody answered the first probe, as if both launchers started together.
let blind = process.env.STROM_TEST_RACE === '1'
const { listen } = Server.prototype
Server.prototype.listen = function (port, host, ready) {
  assert.deepEqual([port, host], [5190, '127.0.0.1'])
  // A concurrent bind of a Unix socket on macOS can return EEXIST for
  // the new directory entry. The occupied TCP port it represents reports EADDRINUSE.
  this.prependOnceListener('error', (error) => {
    if (error.code === 'EEXIST') error.code = 'EADDRINUSE'
  })
  return listen.call(this, socketPath, ready)
}
globalThis.fetch = (url, { method, signal }) => {
  assert.equal(url, 'http://localhost:5190/')
  if (blind) {
    blind = false
    return Promise.reject(new TypeError('fetch failed'))
  }
  return new Promise((resolve, reject) => {
    const req = request({ socketPath, method, signal, headers: { host: 'localhost:5190' } }, (res) => {
      res.resume()
      resolve(new Response(null, { status: res.statusCode, headers: res.headers }))
    })
    req.on('error', reject).end()
  })
}
