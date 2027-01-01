const { start } = require('./src/server')

async function main () {
  const dssm = await start()
  console.log(`DSSM is running at ${dssm.url}`)

  // systemd, Docker and Ctrl+C all ask politely first: finish what's in flight,
  // close the database cleanly, then exit. A second signal exits at once.
  let signalled = false
  const shutdown = signal => {
    if (signalled) process.exit(1)
    signalled = true
    console.log(`${signal} received; shutting down.`)
    dssm.stop().then(
      () => { console.log('Stopped cleanly.'); process.exit(0) },
      error => { console.error('Shutdown failed:', error); process.exit(1) }
    )
  }
  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
