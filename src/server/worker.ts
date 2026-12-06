// Worker thread entry: the data process of one browser session (session-link.ts inWorker). The same dispatcher as Electron's utility process.
import { parentPort } from 'node:worker_threads';
import { createDispatcher, openSession } from '../main/db-host/host';
import type { HostRequest } from '../main/db-host/protocol';

if (parentPort) {
  const port = parentPort;
  const dispatch = createDispatcher(openSession, (m) => port.postMessage(m));
  port.on('message', (r: HostRequest) => { void dispatch(r); });
}
