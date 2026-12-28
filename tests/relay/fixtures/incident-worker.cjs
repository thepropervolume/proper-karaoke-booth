/** Fixed synthetic worker fault fixture. Never part of the deployed bundle. */
const { parentPort, workerData } = require('node:worker_threads');
const { basename } = require('node:path');
if (!parentPort || workerData.mode !== 'tpv-incident-aggregate-v1' || Object.keys(process.env).length) process.exit(7);
const mode = basename(workerData.file);
if (mode === 'init-stall.sqlite') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10000);
if (mode === 'init-exit.sqlite') process.exit(8);
parentPort.on('message', message => {
  if (mode === 'stall.sqlite') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10000);
  if (mode === 'exit.sqlite') process.exit(9);
  if (mode === 'bad-ack.sqlite') { parentPort.postMessage({ version: 1, type: 'recorded', sequence: 999, accepted: true }); return; }
  const ack = () => parentPort.postMessage({ version: 1, type: 'recorded', sequence: message.sequence, accepted: true });
  if (mode === 'slow.sqlite') setTimeout(ack, 100); else ack();
});
parentPort.postMessage(mode === 'bad-ready.sqlite' ? { version: 1, type: 'ready', extra: true } : { version: 1, type: 'ready' });
