import { parentPort, workerData } from "node:worker_threads"
import { reconcile } from "../../proxy/sessionLifecycle"

if (!parentPort) throw new Error("Expected to run in a worker")
const port = parentPort
const { storeDir, release } = workerData as { storeDir: string, release: SharedArrayBuffer }
const gate = new Int32Array(release)

await reconcile([], {
  storeDir,
  pinProvider: () => {
    port.postMessage({ pid: process.pid })
    if (Atomics.wait(gate, 0, 0, 5_000) === "timed-out") {
      throw new Error("Timed out waiting to release the worker's lock")
    }
    return []
  },
})
