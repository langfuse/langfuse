import type { JSONRPCMessage, Transport } from "@modelcontextprotocol/client";

/**
 * `PostMessageTransport` for the drawer's side of one view, which also pins
 * the view's origin: messages are sent to the sandbox origin only and
 * accepted from the frame's window on that origin only. `origin` is null for
 * an opaque frame, which has no origin to name (`"*"`, window check only).
 */
export class SandboxPostMessageTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage) => void;

  constructor(
    private readonly frameWindow: Window,
    private readonly origin: string | null,
  ) {}

  private readonly listener = (event: MessageEvent) => {
    if (event.source !== this.frameWindow) {
      return;
    }
    if (this.origin !== null && event.origin !== this.origin) {
      return;
    }
    const data = event.data as { jsonrpc?: unknown } | null;
    if (data?.jsonrpc !== "2.0") {
      // The sandbox proxy's own handshake, or noise.
      return;
    }
    this.onmessage?.(data as JSONRPCMessage);
  };

  async start() {
    window.addEventListener("message", this.listener);
  }

  async send(message: JSONRPCMessage) {
    this.frameWindow.postMessage(message, this.origin ?? "*");
  }

  async close() {
    window.removeEventListener("message", this.listener);
    this.onclose?.();
  }
}
