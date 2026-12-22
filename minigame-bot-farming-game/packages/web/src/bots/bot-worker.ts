import { createBotRuntime } from "@farm/sim"
import { createWorkerHost, type WorkerRequest } from "./worker-protocol.ts"

const scope = self as unknown as {
  postMessage(message: unknown, transfer?: Transferable[]): void
  addEventListener(type: "message", listener: (event: { readonly data: unknown }) => void): void
}

const host = createWorkerHost(createBotRuntime(), (reply, transfer) => scope.postMessage(reply, transfer))
scope.addEventListener("message", (event) => {
  void host.handle(event.data as WorkerRequest)
})
