/*
 * Node-only WebRTC construction shim for test/testWebRTC.ts.
 *
 * The functional test exercises wrapper construction and initial state, not a
 * browser/WebRTC negotiation. Keep the production network implementation
 * untouched while supplying the minimal platform globals those constructors
 * require in Node.
 */
if (!globalThis.RTCPeerConnection) {
  class TestRTCPeerConnection {
    connectionState = "new";
    iceConnectionState = "new";
    onicecandidate = null;
    onconnectionstatechange = null;
    oniceconnectionstatechange = null;
    ondatachannel = null;

    constructor(_configuration) {}

    close() {
      this.connectionState = "closed";
      this.onconnectionstatechange?.();
    }
  }

  globalThis.RTCPeerConnection = TestRTCPeerConnection;
}

if (!globalThis.RTCSessionDescription) {
  globalThis.RTCSessionDescription = class TestRTCSessionDescription {
    constructor(init) {
      Object.assign(this, init);
    }
  };
}

if (!globalThis.RTCIceCandidate) {
  globalThis.RTCIceCandidate = class TestRTCIceCandidate {
    constructor(init) {
      Object.assign(this, init);
    }
  };
}
