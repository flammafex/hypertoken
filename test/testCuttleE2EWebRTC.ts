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

import assert from "node:assert/strict";
import * as wrtcModule from "@roamhq/wrtc";

const wrtc = (wrtcModule as any).default ?? wrtcModule;

type EventSource = {
  on(type: string, listener: (event: any) => unknown): unknown;
  off?(type: string, listener: (event: any) => unknown): unknown;
};

function eventPayload(event: any): any {
  return event?.payload !== undefined ? event.payload : event;
}

function waitForEvent(
  emitter: EventSource,
  type: string,
  predicate: (event: any) => boolean,
  timeoutMs = 20_000,
): Promise<any> {
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout>;

    const cleanup = (): void => {
      clearTimeout(timer);
      emitter.off?.(type, listener);
    };

    const listener = (event: any): void => {
      try {
        if (!predicate(event)) return;
        cleanup();
        resolve(event);
      } catch (error) {
        cleanup();
        reject(error);
      }
    };

    timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for ${type}`));
    }, timeoutMs);
    emitter.on(type, listener);
  });
}

async function run(): Promise<void> {
  const globals = globalThis as Record<string, any>;
  const previousGlobals = {
    RTCPeerConnection: globals.RTCPeerConnection,
    RTCSessionDescription: globals.RTCSessionDescription,
    RTCIceCandidate: globals.RTCIceCandidate,
  };

  // WebRTCConnection reads these constructors at runtime. Install the actual
  // native implementation before loading the networking classes.
  globals.RTCPeerConnection = wrtc.RTCPeerConnection;
  globals.RTCSessionDescription = wrtc.RTCSessionDescription;
  globals.RTCIceCandidate = wrtc.RTCIceCandidate;

  try {
    const [{ HybridPeerManager }, { WebRTCConnection }, { UniversalRelayServer }, { E2EEncryption }, { CuttleE2ESessionController }] = await Promise.all([
      import("../network/HybridPeerManager.js"),
      import("../network/WebRTCConnection.js"),
      import("../network/UniversalRelayServer.js"),
      import("../network/E2EEncryption.js"),
      import("../examples/cuttle/e2e-session-controller.js"),
    ]);

    // Keep the explicit import live so this test verifies the same class that
    // HybridPeerManager constructs, rather than only testing module loading.
    assert.equal(typeof WebRTCConnection, "function");

    const port = 19142;
    const relay = new UniversalRelayServer({ port, verbose: false });
    const managerA = new HybridPeerManager({
      url: `ws://localhost:${port}`,
      rtcConfig: {
        iceServers: [],
        ordered: true,
        enableTurnFallback: false,
        connectionTimeout: 10_000,
        maxRetries: 0,
      },
      autoUpgrade: true,
      reconnect: false,
    });
    const managerB = new HybridPeerManager({
      url: `ws://localhost:${port}`,
      rtcConfig: {
        iceServers: [],
        ordered: true,
        enableTurnFallback: false,
        connectionTimeout: 10_000,
        maxRetries: 0,
      },
      autoUpgrade: true,
      reconnect: false,
    });

    const controllerA = new CuttleE2ESessionController(new E2EEncryption(), managerA);
    const controllerB = new CuttleE2ESessionController(new E2EEncryption(), managerB);

    // The controllers are intentionally attached before transport startup,
    // but their local E2E initialization is delayed until RTC is open.
    try {
      await relay.start();

      const readyA = waitForEvent(managerA, "net:ready", (event) => typeof eventPayload(event)?.peerId === "string");
      const readyB = waitForEvent(managerB, "net:ready", (event) => typeof eventPayload(event)?.peerId === "string");
      const rtcA = waitForEvent(managerA, "rtc:upgraded", (event) => typeof eventPayload(event)?.peerId === "string");
      const rtcB = waitForEvent(managerB, "rtc:upgraded", (event) => typeof eventPayload(event)?.peerId === "string");

      managerA.connect();
      managerB.connect();

      await Promise.all([readyA, readyB, rtcA, rtcB]);

      const peerA = managerA.getPeerId();
      const peerB = managerB.getPeerId();
      if (typeof peerA !== "string" || typeof peerB !== "string") {
        throw new Error("Both managers must receive relay peer IDs");
      }
      assert.notEqual(peerA, peerB);

      // Instrument only application sends after RTC has opened. Signaling
      // messages are deliberately excluded from this fallback counter.
      const fallbackCalls: Array<{ from: string; to: string; payload: unknown }> = [];
      for (const [name, manager] of [["A", managerA], ["B", managerB]] as const) {
        const websocket = manager.getWebSocketConnection();
        const originalSendToPeer = websocket.sendToPeer.bind(websocket);
        websocket.sendToPeer = ((targetPeerId: string, payload: any): void => {
          const signaling = ["webrtc-offer", "webrtc-answer", "webrtc-ice-candidate"].includes(payload?.type);
          if (!signaling) fallbackCalls.push({ from: name, to: targetPeerId, payload });
          originalSendToPeer(targetPeerId, payload);
        }) as typeof websocket.sendToPeer;
      }

      const sessionA = waitForEvent(
        controllerA,
        "e2e:session-established",
        (event) => eventPayload(event)?.peerId === peerB,
      );
      const sessionB = waitForEvent(
        controllerB,
        "e2e:session-established",
        (event) => eventPayload(event)?.peerId === peerA,
      );

      await Promise.all([
        controllerA.initialize(peerA),
        controllerB.initialize(peerB),
      ]);
      await Promise.all([sessionA, sessionB]);

      assert(controllerA.hasSession(peerB), "A should have an established E2E session with B");
      assert(controllerB.hasSession(peerA), "B should have an established E2E session with A");

      const encryptedRecord = await controllerA.e2e.encryptJSON(peerB, {
        message: "actual WebRTC transport",
        nonce: 17,
      });
      assert(encryptedRecord, "A should encrypt after the E2E session is established");
      assert.deepEqual(Object.keys(encryptedRecord).sort(), ["data", "iv"]);

      const receivedRecord = waitForEvent(
        managerB,
        "net:message",
        (event) => {
          const message = eventPayload(event);
          return message?.fromPeerId === peerA
            && typeof message?.iv === "string"
            && typeof message?.data === "string";
        },
      );
      managerA.sendToPeer(peerB, encryptedRecord);
      const received = eventPayload(await receivedRecord);
      const decrypted = await controllerB.e2e.decryptJSON(peerA, {
        iv: received.iv,
        data: received.data,
      });
      assert.deepEqual(decrypted, { message: "actual WebRTC transport", nonce: 17 });
      assert.equal(fallbackCalls.length, 0, "Encrypted application traffic must not use WebSocket fallback");

      const keyExchange = controllerA.e2e.createKeyExchangeMessage();
      assert(keyExchange, "A should have a key-exchange message");

      const malformedFailure = waitForEvent(
        controllerB.e2e,
        "e2e:session-failed",
        (event) => eventPayload(event)?.peerId === peerA
          && String(eventPayload(event)?.error?.message).includes("not valid base64"),
      );
      managerA.sendToPeer(peerB, { ...keyExchange, publicKey: "not-base64" });
      await malformedFailure;

      const mismatchedFailure = waitForEvent(
        controllerB.e2e,
        "e2e:session-failed",
        (event) => eventPayload(event)?.peerId === peerA
          && String(eventPayload(event)?.error?.message).includes("does not match the transport peer"),
      );
      managerA.sendToPeer(peerB, { ...keyExchange, peerId: "claimed-attacker" });
      await mismatchedFailure;

      assert.equal(fallbackCalls.length, 0, "Key-exchange validation traffic must not use WebSocket fallback");
      console.log("✓ Cuttle E2E sessions converge over native WebRTC with encrypted transport");
      console.log("✓ Malformed and transport-identity-mismatched key exchanges are rejected");
    } finally {
      controllerA.detach();
      controllerB.detach();
      managerA.disconnect();
      managerB.disconnect();
      relay.stop();
    }
  } finally {
    if (previousGlobals.RTCPeerConnection === undefined) delete globals.RTCPeerConnection;
    else globals.RTCPeerConnection = previousGlobals.RTCPeerConnection;
    if (previousGlobals.RTCSessionDescription === undefined) delete globals.RTCSessionDescription;
    else globals.RTCSessionDescription = previousGlobals.RTCSessionDescription;
    if (previousGlobals.RTCIceCandidate === undefined) delete globals.RTCIceCandidate;
    else globals.RTCIceCandidate = previousGlobals.RTCIceCandidate;
  }
}

run().catch((error) => {
  console.error(`✗ ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  process.exitCode = 1;
});
