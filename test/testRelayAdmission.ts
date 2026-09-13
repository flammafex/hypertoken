/*
 * Copyright 2025 The Carpocratian Church of Commonality and Equality, Inc.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *      http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { AddressInfo, createServer } from "net";
import { WebSocket } from "ws";
import { PeerConnection } from "../network/PeerConnection.js";
import {
  UniversalRelayServer,
  UniversalRelayServerOptions,
} from "../network/UniversalRelayServer.js";
import { MessageCodec } from "../network/MessageCodec.js";

const json = MessageCodec.json();

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function waitUntil(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await sleep(10);
  }
  throw new Error("Timed out waiting for expected test state");
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(value => { resolve = value; });
  return { promise, resolve };
}

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
}

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => resolve());
  });
  const address = probe.address();
  if (address === null || typeof address === "string") {
    throw new Error("Port probe did not return an address");
  }
  const port = (address as AddressInfo).port;
  await new Promise<void>((resolve, reject) => probe.close(error => error ? reject(error) : resolve()));
  return port;
}

class RawClient {
  readonly ws: WebSocket;
  readonly messages: unknown[] = [];

  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.on("message", data => {
      try {
        this.messages.push(json.decode(data as Buffer));
      } catch {
        // A malformed server frame is still observable as a lack of a valid message.
      }
    });
  }

  async open(): Promise<void> {
    if (this.ws.readyState === WebSocket.OPEN) return;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error("Timed out waiting for socket open")), 2000);
      const onOpen = (): void => finish();
      const onError = (): void => finish(new Error("Socket failed before open"));
      const finish = (error?: Error): void => {
        clearTimeout(timer);
        this.ws.off("open", onOpen);
        this.ws.off("error", onError);
        if (error) reject(error);
        else resolve();
      };
      this.ws.once("open", onOpen);
      this.ws.once("error", onError);
    });
  }

  send(message: unknown, codec: MessageCodec = json): void {
    this.ws.send(codec.encode(message));
  }

  async closed(): Promise<void> {
    if (this.ws.readyState === WebSocket.CLOSED) return;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error("Timed out waiting for socket close")), 2000);
      const onClose = (): void => finish();
      const onError = (): void => finish(new Error("Socket errored while closing"));
      const finish = (error?: Error): void => {
        clearTimeout(timer);
        this.ws.off("close", onClose);
        this.ws.off("error", onError);
        if (error) reject(error);
        else resolve();
      };
      this.ws.once("close", onClose);
      this.ws.once("error", onError);
    });
  }

  async waitFor(predicate: (message: any) => boolean): Promise<any> {
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      const message = this.messages.find(predicate);
      if (message !== undefined) return message;
      await sleep(10);
    }
    throw new Error("Timed out waiting for expected server message");
  }

  close(): void {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.close();
  }
}

async function withServer(
  options: Omit<UniversalRelayServerOptions, "port">,
  fn: (server: UniversalRelayServer, port: number) => Promise<void>,
): Promise<void> {
  const port = await freePort();
  const server = new UniversalRelayServer({ ...options, port });
  await server.start();
  try {
    await fn(server, port);
  } finally {
    server.stop();
    await sleep(40);
  }
}

async function testLegacyRelay(): Promise<void> {
  const events: unknown[] = [];
  await withServer({ verbose: false }, async (server, port) => {
    server.on("*", event => events.push(event));
    const first = new RawClient(`ws://127.0.0.1:${port}`);
    const second = new RawClient(`ws://127.0.0.1:${port}`);
    await Promise.all([first.open(), second.open()]);
    await first.waitFor(message => message?.type === "welcome");
    await second.waitFor(message => message?.type === "welcome");
    first.send({ type: "legacy:traffic", payload: { value: 1 } });
    const traffic = await second.waitFor(message => message?.type === "legacy:traffic");
    assert(traffic.fromPeerId !== undefined, "Legacy traffic did not preserve relay routing");

    first.send({ type: "welcome", peerId: "forged" });
    first.send({ type: "peer:joined", peerId: "forged" });
    first.send({ type: "peer:left", peerId: "forged" });
    await sleep(30);
    assert(!second.messages.some(message => (message as any)?.peerId === "forged"), "Client lifecycle controls were relayed");

    const mismatch = new PeerConnection(`ws://127.0.0.1:${port}`, null, {
      reconnect: false,
      getAdmissionCredential: async () => ({ marker: "mismatch-marker" }),
    });
    const mismatchReady = waitForEvent(mismatch, "net:ready");
    mismatch.connect();
    await mismatchReady;
    assert(!first.messages.some(message => (message as any)?.type === "admission"), "Reserved admission frame was broadcast");
    assert(!JSON.stringify(events).includes("mismatch-marker"), "Mismatched credential appeared in server output");
    mismatch.disconnect();

    first.close();
    second.close();
    await Promise.all([first.closed(), second.closed()]);
    await sleep(20);
    assert(server.clientCount === 0, "Legacy clients were not removed");
  });
}

async function testPendingIsolation(): Promise<void> {
  let releasePending: (() => void) | undefined;
  const pendingDecision = new Promise<void>(resolve => { releasePending = resolve; });
  const observedEvents: unknown[] = [];
  await withServer({
    verbose: false,
    admissionProvider: {
      async authorize(credential, context) {
        if (credential === "observer") return { allowed: true };
        assert(context.operation === "connect", "Admission operation was not connect");
        await pendingDecision;
        return { allowed: true };
      },
    },
  }, async (server, port) => {
    server.on("*", event => observedEvents.push(event));
    const observer = new RawClient(`ws://127.0.0.1:${port}`);
    await observer.open();
    observer.send({ type: "admission", credential: "observer" });
    await observer.waitFor(message => message?.type === "welcome");

    const pending = new RawClient(`ws://127.0.0.1:${port}`);
    await pending.open();
    pending.send({ type: "admission", credential: "pending" });
    await sleep(20);
    assert(server.clientCount === 1, "Pending client was added before approval");
    assert(!pending.messages.some(message => (message as any)?.type === "welcome"), "Pending client received welcome");

    pending.send({ type: "room:create" });
    pending.send({ type: "p2p", targetPeerId: "peer-not-present", payload: { value: 1 } });
    pending.send({ targetPeerId: "peer-not-present", payload: { type: "webrtc-offer", value: 1 } });
    await pending.closed();
    const observerMessages = observer.messages.filter(message => (message as any)?.type !== "welcome");
    assert(observerMessages.length === 0, "Pending traffic leaked to an admitted peer");
    assert(server.clientCount === 1, "Pending traffic changed the admitted roster");
    assert(!JSON.stringify(observedEvents).includes("pending"), "Admission data appeared in server events");
    observer.close();
    releasePending?.();
    await observer.closed();
  });
}

async function testDeniedFirstFrames(): Promise<void> {
  const cases: Array<{ name: string; options: Omit<UniversalRelayServerOptions, "port">; send: (client: RawClient) => void }> = [
    {
      name: "missing credential",
      options: { admissionProvider: { authorize: async () => ({ allowed: true }) } },
      send: client => client.send({ type: "admission" }),
    },
    {
      name: "malformed frame",
      options: { admissionProvider: { authorize: async () => ({ allowed: true }) } },
      send: client => client.ws.send("not-json"),
    },
    {
      name: "wrong first frame",
      options: { admissionProvider: { authorize: async () => ({ allowed: true }) } },
      send: client => client.send({ type: "room:join", roomCode: "ROOM" }),
    },
    {
      name: "oversized frame",
      options: {
        maxAdmissionFrameBytes: 8,
        admissionProvider: { authorize: async () => ({ allowed: true }) },
      },
      send: client => client.ws.send(Buffer.alloc(9, 0x78)),
    },
    {
      name: "denied decision",
      options: { admissionProvider: { authorize: async () => ({ allowed: false, reason: "policy" }) } },
      send: client => client.send({ type: "admission", credential: "denied" }),
    },
    {
      name: "provider rejection",
      options: { admissionProvider: { authorize: async () => Promise.reject(new Error("provider failure")) } },
      send: client => client.send({ type: "admission", credential: "rejected" }),
    },
    {
      name: "provider exception",
      options: { admissionProvider: { authorize: async () => { throw new Error("provider failure"); } } },
      send: client => client.send({ type: "admission", credential: "exception" }),
    },
    {
      name: "provider timeout",
      options: {
        admissionTimeoutMs: 25,
        admissionProvider: { authorize: async () => new Promise(() => undefined) },
      },
      send: client => client.send({ type: "admission", credential: "timeout" }),
    },
  ];

  for (const entry of cases) {
    await withServer({ verbose: false, ...entry.options }, async (server, port) => {
      const events: unknown[] = [];
      server.on("*", event => events.push(event));
      const client = new RawClient(`ws://127.0.0.1:${port}`);
      await client.open();
      entry.send(client);
      await client.closed();
      assert(server.clientCount === 0, `${entry.name} retained a client`);
      assert(client.messages.length === 0, `${entry.name} produced a server frame`);
      assert(!JSON.stringify(events).includes(entry.name), `${entry.name} appeared in server events`);
    });
  }

  await withServer({
    verbose: false,
    admissionProvider: { authorize: async () => new Promise(() => undefined) },
  }, async (server, port) => {
    const client = new RawClient(`ws://127.0.0.1:${port}`);
    await client.open();
    client.send({ type: "admission", credential: "first" });
    await sleep(10);
    client.send({ type: "admission", credential: "second" });
    await client.closed();
    assert(server.clientCount === 0, "Repeated admission frame retained a client");
    assert(client.messages.length === 0, "Repeated admission frame produced a server frame");
  });
}

async function testGateOrderingAndRateLimit(): Promise<void> {
  const initialApproval = deferred<{ allowed: boolean }>();
  const reconnectApproval = deferred<{ allowed: boolean }>();
  const approvals = [initialApproval, reconnectApproval];
  let authorizationCount = 0;
  let callbackCount = 0;

  await withServer({
    verbose: false,
    admissionProvider: {
      async authorize(credential) {
        if ((credential as any)?.observer === true) return { allowed: true };
        const approval = approvals[authorizationCount++];
        if (!approval) return { allowed: false };
        return approval.promise;
      },
    },
  }, async (server, port) => {
    const observer = new RawClient(`ws://127.0.0.1:${port}`);
    await observer.open();
    observer.send({ type: "admission", credential: { observer: true } });
    await observer.waitFor(message => message?.type === "welcome");

    let connectedEvents = 0;
    let reconnectedEvents = 0;
    const connection = new PeerConnection(`ws://127.0.0.1:${port}`, null, {
      reconnect: { initialDelay: 20, maxDelay: 20, jitter: false },
      getAdmissionCredential: async () => ({ generation: ++callbackCount }),
    });
    connection.on("net:connected", () => { connectedEvents++; });
    connection.on("net:reconnected", () => { reconnectedEvents++; });
    const initialReady = waitForEvent(connection, "net:ready");
    connection.connect();
    await waitUntil(() => authorizationCount === 1 && callbackCount === 1);
    await sleep(20);
    assert(connectedEvents === 0, "Connected event occurred before admission approval");
    assert(!connection.connected, "Connection became ready before admission approval");
    initialApproval.resolve({ allowed: true });
    await initialReady;
    assert(connectedEvents === 1, "Connected event was not emitted after admission approval");

    const reconnectReady = waitForEvent(connection, "net:ready");
    const reconnected = waitForEvent(connection, "net:reconnected");
    (connection.socket as any)?.terminate();
    await waitUntil(() => authorizationCount === 2 && callbackCount === 2);
    connection.broadcast("held-during-admission", { value: 1 });
    await sleep(20);
    assert(!observer.messages.some(message => (message as any)?.type === "held-during-admission"), "Buffered traffic escaped before welcome approval");
    reconnectApproval.resolve({ allowed: true });
    await Promise.all([reconnected, reconnectReady]);
    await observer.waitFor(message => message?.type === "held-during-admission");
    assert(reconnectedEvents === 1, "Reconnect event was not gated by welcome approval");
    connection.disconnect();
    observer.close();
    await observer.closed();
    await sleep(20);
    assert(server.clientCount === 0, "Gated clients were not cleaned up");
  });

  const callbackStarted = deferred<void>();
  const releaseCallback = deferred<{ legacy: boolean }>();
  await withServer({ verbose: false }, async (server, port) => {
    const connection = new PeerConnection(`ws://127.0.0.1:${port}`, null, {
      reconnect: false,
      getAdmissionCredential: async () => {
        callbackStarted.resolve();
        return releaseCallback.promise;
      },
    });
    let connectedEvents = 0;
    connection.on("net:connected", () => { connectedEvents++; });
    const ready = waitForEvent(connection, "net:ready");
    connection.connect();
    await callbackStarted.promise;
    await sleep(20);
    assert(connectedEvents === 0, "Legacy welcome released the gate before credential send");
    releaseCallback.resolve({ legacy: true });
    await ready;
    assert(connectedEvents === 1, "Legacy welcome did not release the completed admission gate");
    connection.disconnect();
    await sleep(20);
    assert(server.clientCount === 0, "Legacy gated client was not cleaned up");
  });

  await withServer({
    verbose: false,
    rateLimit: { maxMessages: 1, windowMs: 1000, onExceeded: "close" },
    admissionProvider: { authorize: async () => ({ allowed: true }) },
  }, async (server, port) => {
    const observer = new RawClient(`ws://127.0.0.1:${port}`);
    const client = new RawClient(`ws://127.0.0.1:${port}`);
    await Promise.all([observer.open(), client.open()]);
    observer.send({ type: "admission", credential: { observer: true } });
    client.send({ type: "admission", credential: { client: true } });
    await Promise.all([
      observer.waitFor(message => message?.type === "welcome"),
      client.waitFor(message => message?.type === "welcome"),
    ]);
    client.send({ type: "rate-limited-after-admission", payload: { value: 1 } });
    await client.closed();
    await sleep(20);
    assert(!observer.messages.some(message => (message as any)?.type === "rate-limited-after-admission"), "Admission frame evaded the message limit");
    observer.close();
    await observer.closed();
    await sleep(20);
    assert(server.clientCount === 0, "Rate-limited clients were not cleaned up");
  });
}

function waitForEvent(emitter: PeerConnection, type: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out waiting for network event")), 3000);
    emitter.once(type, event => {
      clearTimeout(timer);
      resolve(event);
    });
  });
}

async function testPeerConnectionAdmission(): Promise<void> {
  let callbackCount = 0;
  const credentials: unknown[] = [];
  await withServer({
    verbose: false,
    admissionProvider: {
      async authorize(credential, context) {
        credentials.push(credential);
        assert(context.connectionId.length > 0, "Admission context had no connection identifier");
        return { allowed: true };
      },
    },
  }, async (server, port) => {
    const connection = new PeerConnection(`ws://127.0.0.1:${port}`, null, {
      reconnect: { initialDelay: 20, maxDelay: 20, jitter: false },
      getAdmissionCredential: async () => {
        callbackCount++;
        return { generation: callbackCount };
      },
    });
    const ready = waitForEvent(connection, "net:ready");
    connection.connect();
    await ready;
    assert(callbackCount === 1, "Initial socket did not obtain one admission credential");
    assert(credentials.length === 1, "Relay did not authorize the initial socket");

    const reconnected = waitForEvent(connection, "net:reconnected");
    const readyAfterReconnect = waitForEvent(connection, "net:ready");
    (connection.socket as any)?.terminate();
    await reconnected;
    await readyAfterReconnect;
    assert(callbackCount === 2, "Reconnect did not obtain a fresh admission credential");
    assert(credentials.length === 2, "Relay did not authorize the reconnect socket");
    assert(JSON.stringify(credentials[0]) !== JSON.stringify(credentials[1]), "Reconnect reused the admission credential");
    assert(server.clientCount === 1, "Reconnect left an extra relay client");
    connection.disconnect();
    await sleep(30);
  });

  await withServer({
    verbose: false,
    admissionProvider: { authorize: async () => ({ allowed: true }) },
  }, async (server, port) => {
    const connection = new PeerConnection(`ws://127.0.0.1:${port}`, null, {
      reconnect: false,
      getAdmissionCredential: async () => { throw new Error("callback failure"); },
    });
    const admissionError = waitForEvent(connection, "net:error");
    connection.connect();
    const event = await admissionError;
    assert(event.payload.payload.error.message === "Admission failed", "Credential callback exposed a non-generic error");
    assert(server.clientCount === 0, "Rejected credential callback reached the relay roster");
    connection.disconnect();
  });
}

async function testStaleSocketEvents(): Promise<void> {
  const connection = new PeerConnection("ws://stale.invalid", null, { reconnect: false });
  const oldSocket = { readyState: WebSocket.OPEN, close: () => undefined } as any;
  const replacementSocket = { readyState: WebSocket.CONNECTING, close: () => undefined } as any;
  (connection as any).socket = oldSocket;
  (connection as any).socketGeneration = 1;
  (connection as any)._handleMessageData(json.encode({ type: "welcome", peerId: "stale-peer" }), oldSocket, 1);
  (connection as any).socket = replacementSocket;
  (connection as any).socketGeneration = 2;
  (connection as any)._onClose(oldSocket, 1, 1000, "late old close");
  (connection as any)._handleMessageData(json.encode({ type: "welcome", peerId: "late-peer" }), oldSocket, 1);
  assert((connection as any).socket === replacementSocket, "old socket events replaced the current socket");
  assert(connection.peerId === "stale-peer", "old socket event was not processed before replacement");
}

async function testOccupiedPortStartFailure(): Promise<void> {
  const port = await freePort();
  const first = new UniversalRelayServer({ port, verbose: false });
  await first.start();
  const second = new UniversalRelayServer({ port, verbose: false });
  try {
    let rejected = false;
    try {
      await second.start();
    } catch {
      rejected = true;
    }
    assert(rejected, "occupied relay port did not reject start");
  } finally {
    first.stop();
    second.stop();
    await sleep(30);
  }
}

async function main(): Promise<void> {
  const tests: Array<[string, () => Promise<void>]> = [
    ["legacy relay behavior", testLegacyRelay],
    ["pending admission isolation", testPendingIsolation],
    ["fail-closed admission frames", testDeniedFirstFrames],
    ["admission gates and retained rate limits", testGateOrderingAndRateLimit],
    ["PeerConnection admission and reconnect", testPeerConnectionAdmission],
    ["stale socket events", testStaleSocketEvents],
    ["occupied-port start failure", testOccupiedPortStartFailure],
  ];
  let passed = 0;
  for (const [name, fn] of tests) {
    process.stdout.write(`  ${name}\n`);
    await fn();
    passed++;
    process.stdout.write("    passed\n");
  }
  process.stdout.write(`Relay admission tests passed: ${passed}/${tests.length}\n`);
}

main().catch(error => {
  process.stderr.write(`Relay admission tests failed: ${error instanceof Error ? error.message : "unknown failure"}\n`);
  process.exitCode = 1;
});
