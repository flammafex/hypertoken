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

export {
  ConsensusCore, DEFAULT_SYNC_LIMITS, type ConsensusCoreOptions, type SyncLimits,
  type SyncViolation, type SyncViolationCode,
} from "../core/ConsensusCore.js";
export {
  createSyncPeerRef, type SyncFrameListener, type SyncPeerListener, type SyncPeerRef, type SyncTransport,
} from "../core/SyncTransport.js";
export {
  PeerConnection, ConnectionState, type NetworkMessage, type PeerConnectionOptions, type ReconnectConfig,
} from "./PeerConnection.js";
export { HybridPeerManager, type HybridPeerManagerOptions } from "./HybridPeerManager.js";
export { WebRTCConnection, type WebRTCConfig } from "./WebRTCConnection.js";
export { MessageCodec, type CodecConfig, type CodecFormat, type CompressionConfig } from "./MessageCodec.js";
export {
  UniversalRelayServer, type UniversalRelayServerOptions, type RelayAdmissionContext,
  type RelayAdmissionDecision, type RelayAdmissionProvider,
} from "./UniversalRelayServer.js";
export {
  AuthoritativeServer, type AuthoritativeServerOptions, type OutboundPrincipal, type OutboundMessageCategory,
} from "./AuthoritativeServer.js";
export {
  RoomAuthoritativeServer, type RoomAuthoritativeServerOptions, type RoomInfo,
} from "./RoomAuthoritativeServer.js";
export { RoomManager, Room, type RoomConfig, type RoomManagerConfig, type RoomMember } from "./RoomManager.js";
