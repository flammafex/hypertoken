/*
 * test/testCuttleCrypto.ts
 *
 * Phase 3: Hidden-info model — encrypted hands in CRDT.
 *
 * Tests that:
 * 1. E2EEncryption key exchange works between two engines
 * 2. Host can encrypt hands for the client
 * 3. Client can decrypt own hand
 * 4. Client CANNOT decrypt opponent's hand
 * 5. Encrypted state syncs via CRDT
 * 6. Card commitments work (hash + verify)
 */
import { Engine } from "../engine/Engine.js";
import { UniversalRelayServer } from "../network/UniversalRelayServer.js";
import { E2EEncryption } from "../network/E2EEncryption.js";
import { CuttleE2ESessionController } from "../examples/cuttle/e2e-session-controller.js";
import {
  getCuttleSnapshot, snapshotActions,
  setupCuttleSync,
  configureEncryption,
  isCuttleGameplayReady,
  setCuttleGameplayReady,
} from "./fixtures/cuttleSnapshots.js";
import { hashCard, verifyCard, commitDeck, encryptHand, decryptHand } from "../examples/cuttle/crypto.js";

let passed = 0;
let failed = 0;

function assert(condition: any, message: string): void {
  if (!condition) throw new Error(message);
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

class FakeTransport {
  private listeners = new Map<string, Set<(event: any) => unknown>>();
  readonly sent: Array<{ peerId: string; payload: any }> = [];

  on(type: string, listener: (event: any) => unknown): this {
    let listeners = this.listeners.get(type);
    if (!listeners) {
      listeners = new Set();
      this.listeners.set(type, listeners);
    }
    listeners.add(listener);
    return this;
  }

  off(type: string, listener: (event: any) => unknown): this {
    this.listeners.get(type)?.delete(listener);
    return this;
  }

  emit(type: string, payload: any = {}): void {
    for (const listener of this.listeners.get(type) || []) listener({ payload });
  }

  sendToPeer(peerId: string, payload: any): void {
    this.sent.push({ peerId, payload });
  }
}

class DeferredControllerE2E extends E2EEncryption {
  initializeCalls = 0;
  private readonly releases: Array<() => void> = [];
  private currentPeerId: string | null = null;
  private readonly established = new Set<string>();

  async initialize(peerId: string): Promise<void> {
    this.initializeCalls++;
    this.currentPeerId = peerId;
    await new Promise<void>(resolve => this.releases.push(resolve));
  }

  releaseNextInitialization(): void {
    const release = this.releases.shift();
    if (!release) throw new Error("No deferred initialization is waiting");
    release();
  }

  createKeyExchangeMessage(): any {
    if (!this.currentPeerId) return null;
    return { type: "key-exchange", peerId: this.currentPeerId, publicKey: "AQ==" };
  }

  async handleKeyExchange(message: any, peerId: string): Promise<boolean> {
    if (message.peerId !== peerId) return false;
    this.established.add(peerId);
    return true;
  }

  hasSession(peerId: string): boolean {
    return this.established.has(peerId);
  }

  clearSessions(): void {
    super.clearSessions();
    this.established.clear();
  }

  removeSession(peerId: string): void {
    super.removeSession(peerId);
    this.established.delete(peerId);
  }
}

async function runTest(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ✗ ${name}`);
    console.error(`    ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function runTests(): Promise<void> {
  console.log("🔐 Phase 3: Hidden-Info Model (Encrypted Hands)\n");

  // --- Test 1: Card commitments (hash + verify) ---
  await runTest("Card commitments: hash and verify", async () => {
    const card = { rank: "A", suit: "spades", id: 0 };
    const commitment = await hashCard(card);
    assert(typeof commitment === "string", "Commitment should be a string");
    assert(commitment.length > 0, "Commitment should not be empty");

    // Verify correct card
    const valid = await verifyCard(card, commitment);
    assert(valid, "Correct card should verify");

    // Wrong card should fail
    const wrongCard = { rank: "K", suit: "hearts", id: 1 };
    const invalid = await verifyCard(wrongCard, commitment);
    assert(!invalid, "Wrong card should not verify");
  });

  // --- Test 2: Deck commitments ---
  await runTest("Deck commitments: hide order, verify reveals", async () => {
    const deck = [
      { rank: "A", suit: "spades", id: 0 },
      { rank: "K", suit: "hearts", id: 1 },
      { rank: "Q", suit: "diamonds", id: 2 },
    ];
    const commitments = await commitDeck(deck);
    assert(commitments.length === 3, "Should have 3 commitments");

    // Commitments don't reveal card values
    assert(!commitments[0].includes("spades"), "Commitment should not contain suit");
    assert(!commitments[0].includes("rank"), "Commitment should not contain 'rank'");

    // Verify each card against its commitment
    for (let i = 0; i < deck.length; i++) {
      const valid = await verifyCard(deck[i], commitments[i]);
      assert(valid, `Card ${i} should verify against commitment`);
    }
  });

  // --- Test 3: Hand encryption/decryption ---
  await runTest("Hand encryption: encrypt for recipient, decrypt as recipient", async () => {
    const e2eA = new E2EEncryption();
    await e2eA.initialize("host");
    const e2eB = new E2EEncryption();
    await e2eB.initialize("client");

    // Exchange keys
    const msgA = e2eA.createKeyExchangeMessage()!;
    const msgB = e2eB.createKeyExchangeMessage()!;
    assert(await e2eA.handleKeyExchange(msgB, "client"), "Host should accept client's key");
    assert(await e2eB.handleKeyExchange(msgA, "host"), "Client should accept host's key");

    const hand = [
      { rank: "A", suit: "spades", id: 0 },
      { rank: "K", suit: "hearts", id: 1 },
      { rank: "Q", suit: "diamonds", id: 2 },
    ];

    // Host encrypts hand for client
    const encrypted = await encryptHand(e2eA, "client", hand);
    assert(encrypted.length === 3, "Should have 3 encrypted cards");
    assert(!JSON.stringify(encrypted).includes("spades"), "Encrypted hand should not contain 'spades'");

    // Client decrypts
    const decrypted = await decryptHand(e2eB, "host", encrypted);
    assert(decrypted.length === 3, "Should decrypt 3 cards");
    assert(decrypted[0].rank === "A", `First card should be A, is ${decrypted[0].rank}`);
    assert(decrypted[0].suit === "spades", `First card suit should be spades, is ${decrypted[0].suit}`);

    // Host tries to decrypt own encryption (should work — symmetric key)
    const selfDecrypt = await decryptHand(e2eA, "client", encrypted);
    assert(selfDecrypt.length === 3, "Host should be able to decrypt own encryption");

    // Third party (no session) tries to decrypt (should fail)
    const e2eC = new E2EEncryption();
    await e2eC.initialize("eavesdropper");
    const eavesdrop = await decryptHand(e2eC, "host", encrypted);
    assert(eavesdrop.length === 0, "Eavesdropper should decrypt 0 cards");
  });

  // --- Test 4: Strict key-exchange validation ---
  await runTest("Key exchange: reject malformed, mismatched, and replacement keys", async () => {
    const e2eA = new E2EEncryption();
    await e2eA.initialize("host");
    const e2eB = new E2EEncryption();
    await e2eB.initialize("client");
    const e2eReplacement = new E2EEncryption();
    await e2eReplacement.initialize("client");

    const original = e2eB.createKeyExchangeMessage()!;
    assert(!(await e2eA.handleKeyExchange({ ...original, type: "wrong" } as any, "client")), "Wrong frame type should be rejected");
    assert(!(await e2eA.handleKeyExchange({ ...original, publicKey: "not-base64" }, "client")), "Malformed public key should be rejected");
    assert(!(await e2eA.handleKeyExchange({ ...original, peerId: "attacker" }, "client")), "Claimed peer mismatch should be rejected");

    assert(await e2eA.handleKeyExchange(original, "client"), "Original key should be accepted");
    assert(await e2eB.handleKeyExchange(e2eA.createKeyExchangeMessage()!, "host"), "Client should accept host's key");
    assert(await e2eA.handleKeyExchange(original, "client"), "The same key should be idempotent");

    const replacement = e2eReplacement.createKeyExchangeMessage()!;
    assert(!(await e2eA.handleKeyExchange(replacement, "client")), "A replacement key should be rejected");

    const encrypted = await e2eA.encryptString("client", "session remains intact");
    assert(encrypted !== null, "The original session should remain usable");
    assert(await e2eB.decryptString("host", encrypted!) === "session remains intact", "Replacement must not overwrite the original session");
  });

  await runTest("Key exchange cancellation cannot resurrect a removed session", async () => {
    const e2eA = new E2EEncryption();
    await e2eA.initialize("host");
    const e2eB = new E2EEncryption();
    await e2eB.initialize("client");

    let enteredImport!: () => void;
    let releaseImport!: () => void;
    const importEntered = new Promise<void>(resolve => { enteredImport = resolve; });
    const importGate = new Promise<void>(resolve => { releaseImport = resolve; });
    const subtle = crypto.subtle as any;
    const originalImportKey = subtle.importKey.bind(subtle);
    let establishedEvents = 0;
    e2eA.on("e2e:session-established", () => { establishedEvents++; });
    subtle.importKey = async (...args: any[]): Promise<CryptoKey> => {
      enteredImport();
      await importGate;
      return originalImportKey(...args);
    };

    try {
      const exchange = e2eA.handleKeyExchange(e2eB.createKeyExchangeMessage()!, "client");
      await importEntered;
      e2eA.removeSession("client");
      releaseImport();
      assert(!(await exchange), "Cancelled exchange should not report success");
      assert(!e2eA.hasSession("client"), "Cancelled exchange must not install a session");
      assert(establishedEvents === 0, "Cancelled exchange must not emit established");
    } finally {
      subtle.importKey = originalImportKey;
    }
  });

  await runTest("Concurrent E2E initialization commits a coherent key pair", async () => {
    const e2e = new E2EEncryption();
    const subtle = crypto.subtle as any;
    const originalGenerateKey = subtle.generateKey.bind(subtle);
    let generateCalls = 0;
    let enteredFirstGeneration!: () => void;
    let releaseFirstGeneration!: () => void;
    const firstGenerationEntered = new Promise<void>(resolve => { enteredFirstGeneration = resolve; });
    const firstGenerationGate = new Promise<void>(resolve => { releaseFirstGeneration = resolve; });

    subtle.generateKey = async (...args: any[]): Promise<CryptoKeyPair> => {
      generateCalls++;
      if (generateCalls === 1) {
        enteredFirstGeneration();
        await firstGenerationGate;
      }
      return originalGenerateKey(...args);
    };

    try {
      const staleInitialization = e2e.initialize("stale-peer");
      await firstGenerationEntered;
      const currentInitialization = e2e.initialize("current-peer");
      await currentInitialization;
      releaseFirstGeneration();
      await staleInitialization;

      const message = e2e.createKeyExchangeMessage();
      assert(message?.peerId === "current-peer", "The newest identity should win");
      assert(message?.publicKey, "The newest identity should publish a key");

      const remote = new E2EEncryption();
      await remote.initialize("remote-peer");
      assert(await remote.handleKeyExchange(message!, "current-peer"), "Remote should accept the committed public key");
      assert(await e2e.handleKeyExchange(remote.createKeyExchangeMessage()!, "remote-peer"), "Current key pair should establish a session");
    } finally {
      releaseFirstGeneration();
      subtle.generateKey = originalGenerateKey;
    }
  });

  await runTest("Cuttle E2E controller serializes initialization and reconnects with fresh identity", async () => {
    const e2e = new DeferredControllerE2E();
    const transport = new FakeTransport();
    const controller = new CuttleE2ESessionController(e2e, transport);

    const first = controller.initialize("relay-A");
    const same = controller.initialize("relay-A");
    assert(first === same, "Concurrent initialization should share one promise");
    assert(e2e.initializeCalls === 1, "Concurrent initialization must generate one key pair");
    e2e.releaseNextInitialization();
    await first;
    assert(controller.getPeerId() === "relay-A", "Initial identity should become ready");

    controller.detach();

    const reconnectE2E = new DeferredControllerE2E();
    const reconnectTransport = new FakeTransport();
    const reconnectController = new CuttleE2ESessionController(reconnectE2E, reconnectTransport);
    let establishedEvents = 0;
    reconnectController.on("e2e:session-established", () => { establishedEvents++; });

    const pending = reconnectController.initialize("relay-A");
    // This disconnect invalidates the in-flight initialization and clears the
    // old identity before the replacement is allowed to start.
    reconnectTransport.emit("net:disconnected");
    reconnectE2E.releaseNextInitialization();
    let cancelled = false;
    try {
      await pending;
    } catch {
      cancelled = true;
    }
    assert(cancelled, "Disconnect should cancel in-flight initialization");
    assert(reconnectController.getPeerId() === null, "Stale initialization must not restore readiness");

    reconnectTransport.emit("net:peer:connected", { peerId: "peer-1" });
    const replacement = reconnectController.initialize("relay-B");
    for (let i = 0; i < 10 && reconnectE2E.initializeCalls < 2; i++) await Promise.resolve();
    assert(reconnectE2E.initializeCalls === 2, "Replacement initialization should start after cancellation");

    let secondReplacementRejected = false;
    try {
      await reconnectController.initialize("relay-C");
    } catch {
      secondReplacementRejected = true;
    }
    assert(secondReplacementRejected, "A second identity must not queue without another disconnect");
    assert(reconnectE2E.initializeCalls === 2, "A rejected identity must not generate another key pair");

    reconnectE2E.releaseNextInitialization();
    await replacement;
    assert(reconnectController.getPeerId() === "relay-B", "Reconnect should accept the fresh relay ID");
    assert(reconnectTransport.sent.some(record => record.peerId === "peer-1" && record.payload.peerId === "relay-B"), "Reconnect should resend the local key");

    reconnectTransport.emit("net:message", {
      fromPeerId: "peer-1",
      type: "key-exchange",
      peerId: "peer-1",
      publicKey: "AQ==",
    });
    await Promise.resolve();
    assert(establishedEvents === 1, "Fresh peer mapping should establish once");
    reconnectController.detach();
  });

  await runTest("Cuttle republish preserves state and encrypts it for refreshed sessions", async () => {
    const engine = new Engine({ localActions: snapshotActions });
    const hostE2E = new E2EEncryption();
    const clientE2E = new E2EEncryption();
    await hostE2E.initialize("host-republish");
    await clientE2E.initialize("client-republish");

    const exchangeKeys = async (): Promise<void> => {
      const hostMessage = hostE2E.createKeyExchangeMessage()!;
      const clientMessage = clientE2E.createKeyExchangeMessage()!;
      assert(await hostE2E.handleKeyExchange(clientMessage, "client-republish"), "Host should establish the refreshed client session");
      assert(await clientE2E.handleKeyExchange(hostMessage, "host-republish"), "Client should establish the refreshed host session");
    };

    await exchangeKeys();
    setupCuttleSync(engine);
    configureEncryption(engine, hostE2E, {
      myPlayerIndex: 0,
      hostPeerId: "host-republish",
      peerIds: ["host-republish", "client-republish"],
      isHost: true,
    });

    await engine.dispatch("cuttle:init", { seed: 67890, variant: "classic" });
    const stateBeforeReconnect = getCuttleSnapshot(engine);

    await hostE2E.reset();
    await clientE2E.reset();
    await exchangeKeys();
    configureEncryption(engine, hostE2E, {
      myPlayerIndex: 0,
      hostPeerId: "host-republish",
      peerIds: ["host-republish", "client-republish"],
      isHost: true,
    });

    await engine.dispatch("cuttle:republish");

    assert(isCuttleGameplayReady(engine), "Host should be gameplay-ready only after republish commits");

    const stateAfterRepublish = getCuttleSnapshot(engine);
    assert(
      JSON.stringify(stateAfterRepublish) === JSON.stringify(stateBeforeReconnect),
      "Republish must not change the local game state",
    );
    assert(
      JSON.stringify(engine.history.map(action => action.type)) === JSON.stringify(["cuttle:init", "cuttle:republish"]),
      "Republish must not dispatch a second cuttle:init",
    );

    const snapshot = JSON.parse(JSON.stringify(engine.session.state.cuttle));
    assert(snapshot.players[1].handEncrypted === true, "Republish should write an encrypted client hand");
    const decryptedClientHand = await decryptHand(
      clientE2E,
      "host-republish",
      snapshot.players[1].hand,
    );
    assert(
      JSON.stringify(decryptedClientHand) === JSON.stringify(stateBeforeReconnect.players[1].hand),
      "The refreshed client session should decrypt the republished hand",
    );
  });

  await runTest("Cuttle gameplay stays disabled until refreshed state is confirmed", async () => {
    const engine = new Engine({ localActions: snapshotActions });
    const e2e = new E2EEncryption();
    await e2e.initialize("client-readiness");
    setupCuttleSync(engine);
    configureEncryption(engine, e2e, {
      myPlayerIndex: 1,
      hostPeerId: "host-readiness",
      peerIds: ["host-readiness", "client-readiness"],
      isHost: false,
    });

    await engine.dispatch("cuttle:init", { seed: 13579, variant: "classic" });
    assert(!isCuttleGameplayReady(engine), "A refreshed client must remain action-disabled before host control");

    let blocked = false;
    try {
      await engine.dispatch("cuttle:action", {
        action: "draw",
        playerIndex: 1,
        expectedTurnNumber: 0,
      });
    } catch {
      blocked = true;
    }
    assert(blocked, "Gameplay action must be rejected while the readiness gate is closed");

    setCuttleGameplayReady(engine, true);
    assert(isCuttleGameplayReady(engine), "Gameplay should enable after trusted state confirmation");
  });

  // --- Test 5: Full CRDT sync with encrypted hands ---
  await runTest("CRDT sync with encrypted hands (host → client)", async () => {
    const server = new UniversalRelayServer({ port: 9093, verbose: false });
    await server.start();

    const engineA = new Engine({ localActions: snapshotActions });
    const engineB = new Engine({ localActions: snapshotActions });

    // Set up encryption
    const e2eA = new E2EEncryption();
    await e2eA.initialize("host-A");
    const e2eB = new E2EEncryption();
    await e2eB.initialize("client-B");

    // Set up sync listeners
    setupCuttleSync(engineA);
    setupCuttleSync(engineB);

    // Connect and exchange keys
    engineA.connect("ws://localhost:9093");
    engineB.connect("ws://localhost:9093");
    await sleep(1000);

    // Exchange encryption keys via the relay
    // (In a real app, this would happen automatically via signaling)
    const msgA = e2eA.createKeyExchangeMessage()!;
    const msgB = e2eB.createKeyExchangeMessage()!;
    assert(await e2eA.handleKeyExchange(msgB, "client-B"), "Host should accept client's key");
    assert(await e2eB.handleKeyExchange(msgA, "host-A"), "Client should accept host's key");

    // Configure encryption on host (A)
    // A is player 0 (host), B is player 1 (client)
    configureEncryption(engineA, e2eA, {
      myPlayerIndex: 0,
      hostPeerId: "host-A",
      peerIds: ["host-A", "client-B"], // player 0 → host-A, player 1 → client-B
      isHost: true,
    });

    // Configure encryption on client (B)
    configureEncryption(engineB, e2eB, {
      myPlayerIndex: 1,
      hostPeerId: "host-A",
      peerIds: ["host-A", "client-B"],
      isHost: false,
    });

    // A initializes the game
    await engineA.dispatch("cuttle:init", { seed: 12345, variant: "classic" });

    // Wait for sync
    await sleep(2000);

    // A (host) has full state
    const stateA = getCuttleSnapshot(engineA);
    console.log(`    A (host): p0 hand=${stateA.players[0].hand.length}, p1 hand=${stateA.players[1].hand.length}`);
    assert(stateA.players[0].hand.length === 6, "Host should see own hand (6 cards)");
    assert(stateA.players[1].hand.length === 5, "Host should see opponent hand (5 cards)");

    // B (client) should have decrypted own hand, opponent's hand should be empty
    assert(getCuttleSnapshot(engineB) !== null, "Client should have a game snapshot");
    const stateB = getCuttleSnapshot(engineB);
    console.log(`    B (client): p0 hand=${stateB.players[0].hand.length}, p1 hand=${stateB.players[1].hand.length}`);
    assert(stateB.players[1].hand.length === 5, `Client should have own hand decrypted (5 cards), has ${stateB.players[1].hand.length}`);
    assert(stateB.players[0].hand.length === 0, `Client should NOT have opponent's hand (0 cards), has ${stateB.players[0].hand.length}`);

    // Verify client's decrypted hand matches host's view
    const hostP1Hand = stateA.players[1].hand;
    const clientP1Hand = stateB.players[1].hand;
    for (let i = 0; i < 5; i++) {
      assert(hostP1Hand[i].id === clientP1Hand[i].id, `Card ${i}: host sees id=${hostP1Hand[i].id}, client sees id=${clientP1Hand[i].id}`);
    }

    engineA.disconnect();
    engineB.disconnect();
    server.stop();
    await sleep(200);
  });

  // Summary
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
  process.exit(0);
}

runTests().catch(err => {
  console.error("Fatal error:", err);
  process.exit(1);
});
