/*
 * test/testWebRTC.ts
 * Basic tests for WebRTC implementation
 */
import * as wrtcModule from '@roamhq/wrtc';

const wrtc = (wrtcModule as any).default ?? wrtcModule;
const globals = globalThis as Record<string, any>;
globals.RTCPeerConnection = wrtc.RTCPeerConnection;
globals.RTCSessionDescription = wrtc.RTCSessionDescription;
globals.RTCIceCandidate = wrtc.RTCIceCandidate;

const [
  { WebRTCConnection, DEFAULT_RTC_CONFIG },
  { SignalingService },
  { HybridPeerManager },
  { PeerConnection },
] = await Promise.all([
  import('../network/WebRTCConnection.js'),
  import('../network/SignalingService.js'),
  import('../network/HybridPeerManager.js'),
  import('../network/PeerConnection.js'),
]);

console.log('🧪 Testing WebRTC Implementation\n');

let passed = 0;
let failed = 0;

function test(name: string, fn: () => boolean | Promise<boolean>) {
  return async () => {
    try {
      const result = await fn();
      if (result) {
        console.log(`✅ ${name}`);
        passed++;
      } else {
        console.log(`❌ ${name}`);
        failed++;
      }
    } catch (err: any) {
      console.log(`❌ ${name}: ${err.message}`);
      failed++;
    }
  };
}

// Test 1: WebRTCConnection can be instantiated
await test('WebRTCConnection instantiation', () => {
  const conn = new WebRTCConnection('test-peer', DEFAULT_RTC_CONFIG);
  return conn !== null && conn.getRemotePeerId() === 'test-peer';
})();

// Test 2: WebRTCConnection initial state
await test('WebRTCConnection initial state', () => {
  const conn = new WebRTCConnection('test-peer', DEFAULT_RTC_CONFIG);
  return !conn.isConnected() && conn.getConnectionState() === 'new';
})();

// Test 3: SignalingService can be instantiated
await test('SignalingService instantiation', () => {
  const wsConn = new PeerConnection('ws://localhost:8080');
  const signaling = new SignalingService(wsConn);
  return signaling !== null && signaling.getWebSocketConnection() === wsConn;
})();

// Test 4: HybridPeerManager can be instantiated
await test('HybridPeerManager instantiation', () => {
  const manager = new HybridPeerManager({
    url: 'ws://localhost:8080',
    autoUpgrade: true
  });
  return manager !== null && manager.getPeerId() === null; // Not connected yet
})();

// Test 5: HybridPeerManager has correct initial state
await test('HybridPeerManager initial state', () => {
  const manager = new HybridPeerManager({
    url: 'ws://localhost:8080',
    autoUpgrade: false
  });
  return manager.getPeers().size === 0;
})();

// Test 6: WebRTCConnection event emitter works
await test('WebRTCConnection event emitter', () => {
  const conn = new WebRTCConnection('test-peer', DEFAULT_RTC_CONFIG);
  let eventFired = false;

  conn.on('rtc:error', () => {
    eventFired = true;
  });

  conn.emit('rtc:error', { error: 'test' });
  return eventFired;
})();

// Test 7: HybridPeerManager provides WebSocket connection
await test('HybridPeerManager WebSocket access', () => {
  const manager = new HybridPeerManager({
    url: 'ws://localhost:8080'
  });
  const wsConn = manager.getWebSocketConnection();
  return wsConn instanceof PeerConnection;
})();

// Test 8: DEFAULT_RTC_CONFIG has STUN servers
await test('DEFAULT_RTC_CONFIG has STUN servers', () => {
  return DEFAULT_RTC_CONFIG.iceServers.length > 0 &&
         DEFAULT_RTC_CONFIG.iceServers[0].urls === 'stun:stun.l.google.com:19302';
})();

// Test 9: delayed upgrades are cancelled when a peer leaves
await test('HybridPeerManager cancels delayed upgrade after peer leave', async () => {
  const manager = new HybridPeerManager({
    url: 'ws://localhost:8080',
    autoUpgrade: true,
    upgradeDelay: 10,
    rtcConfig: { ...DEFAULT_RTC_CONFIG, connectionTimeout: 1000 },
    reconnect: false,
  });
  const websocket = manager.getWebSocketConnection();
  websocket.peerId = 'peer-a';
  websocket.peers.add('peer-b');
  websocket.emit('net:peer:connected', { peerId: 'peer-b' });
  websocket.peers.delete('peer-b');
  websocket.emit('net:peer:disconnected', { peerId: 'peer-b' });
  await new Promise(resolve => setTimeout(resolve, 25));
  const internals = manager as any;
  manager.disconnect();
  return internals.rtcConnections.size === 0 && internals.upgradeTimers.size === 0;
})();

// Test 9b: both disconnect paths invalidate pending upgrade work
await test('HybridPeerManager cancels delayed upgrade on disconnect', async () => {
  const makeManager = (): InstanceType<typeof HybridPeerManager> => new HybridPeerManager({
    url: 'ws://localhost:8080',
    autoUpgrade: true,
    upgradeDelay: 10,
    rtcConfig: { ...DEFAULT_RTC_CONFIG, connectionTimeout: 1000 },
    reconnect: false,
  });

  const websocketManager = makeManager();
  const websocket = websocketManager.getWebSocketConnection();
  websocket.peerId = 'peer-a';
  websocket.peers.add('peer-b');
  websocket.emit('net:peer:connected', { peerId: 'peer-b' });
  websocket.emit('net:disconnected', { intentional: false });

  const managerDisconnect = makeManager();
  const managerWebsocket = managerDisconnect.getWebSocketConnection();
  managerWebsocket.peerId = 'peer-a';
  managerWebsocket.peers.add('peer-b');
  managerWebsocket.emit('net:peer:connected', { peerId: 'peer-b' });
  managerDisconnect.disconnect();

  await new Promise(resolve => setTimeout(resolve, 25));
  const websocketInternals = websocketManager as any;
  const managerInternals = managerDisconnect as any;
  websocketManager.disconnect();
  return websocketInternals.upgradeTimers.size === 0 &&
    managerInternals.upgradeTimers.size === 0 &&
    websocketInternals.rtcConnections.size === 0 &&
    managerInternals.rtcConnections.size === 0;
})();

// Test 10: an offer that completes after a leave is never signalled
await test('HybridPeerManager drops stale async offer', async () => {
  const manager = new HybridPeerManager({
    url: 'ws://localhost:8080',
    autoUpgrade: false,
    rtcConfig: { ...DEFAULT_RTC_CONFIG, connectionTimeout: 1000 },
    reconnect: false,
  });
  const websocket = manager.getWebSocketConnection();
  websocket.peers.add('peer-b');
  const signaling = (manager as any).signalingService;
  let offersSent = 0;
  signaling.sendOffer = () => { offersSent++; };

  let resolveOffer!: (offer: RTCSessionDescriptionInit) => void;
  const originalCreateOffer = (WebRTCConnection.prototype as any).createOffer;
  (WebRTCConnection.prototype as any).createOffer = () => new Promise(resolve => {
    resolveOffer = resolve;
  });
  try {
    const upgrade = manager.upgradeToWebRTC('peer-b');
    await Promise.resolve();
    websocket.peers.delete('peer-b');
    websocket.emit('net:peer:disconnected', { peerId: 'peer-b' });
    resolveOffer({ type: 'offer', sdp: 'stale' });
    await upgrade;
    const internals = manager as any;
    return offersSent === 0 && !internals.rtcConnections.has('peer-b');
  } finally {
    (WebRTCConnection.prototype as any).createOffer = originalCreateOffer;
    manager.disconnect();
  }
})();

// Test 11: events from an old connection cannot remove its replacement
await test('HybridPeerManager ignores stale RTC disconnect', () => {
  const manager = new HybridPeerManager({
    url: 'ws://localhost:8080',
    autoUpgrade: false,
    rtcConfig: { ...DEFAULT_RTC_CONFIG, connectionTimeout: 1000 },
    reconnect: false,
  });
  const websocket = manager.getWebSocketConnection();
  websocket.peers.add('peer-b');
  const oldConnection = new WebRTCConnection('peer-b', { ...DEFAULT_RTC_CONFIG, connectionTimeout: 1000 });
  const replacement = new WebRTCConnection('peer-b', { ...DEFAULT_RTC_CONFIG, connectionTimeout: 1000 });
  const internals = manager as any;
  internals.rtcConnections.set('peer-b', replacement);
  internals.setupWebRTCHandlers(oldConnection, 'peer-b');
  internals.setupWebRTCHandlers(replacement, 'peer-b');
  let downgraded = 0;
  manager.on('rtc:downgraded', () => { downgraded++; });
  oldConnection.emit('rtc:disconnected', { peerId: 'peer-b' });
  const keptReplacement = internals.rtcConnections.get('peer-b') === replacement;
  oldConnection.close();
  manager.disconnect();
  return keptReplacement && downgraded === 0;
})();

// Test 12: failure is terminal and does not perform the old fake TURN retry
await test('WebRTCConnection uses one terminal failure with maxRetries zero', () => {
  const conn = new WebRTCConnection('test-peer', {
    iceServers: [],
    enableTurnFallback: true,
    maxRetries: 0,
    connectionTimeout: 1000,
  });
  let failures = 0;
  let retries = 0;
  let errors = 0;
  let failurePayload: any;
  conn.on('rtc:connection-failed', event => {
    failures++;
    failurePayload = event.payload;
  });
  conn.on('rtc:retrying', () => { retries++; });
  conn.on('rtc:error', () => { errors++; });
  (conn as any).handleConnectionFailure();
  (conn as any).handleConnectionFailure();
  conn.close();
  return failures === 1 && retries === 0 && errors === 1 &&
    failurePayload?.willRetry === false && failurePayload?.maxRetries === 0;
})();

console.log(`\n📊 Test Results: ${passed} passed, ${failed} failed`);

if (failed > 0) {
  process.exit(1);
} else {
  console.log('✅ All tests passed!');
  process.exit(0);
}
