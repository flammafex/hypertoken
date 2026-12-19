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

/**
 * HyperToken Environment Server
 *
 * Hosts PettingZoo environments and exposes them via WebSocket.
 * Allows Python (and other) clients to interact with HyperToken games.
 *
 * Protocol: JSON messages with { cmd, ...args } structure.
 *
 * Usage:
 *   npm run bridge -- --env blackjack --port 9999
 *
 * Or programmatically:
 *   const server = new EnvServer({ envType: 'blackjack', port: 9999 });
 *   await server.start();
 */

import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";
import { WebSocketServer, WebSocket } from "ws";
import { AECEnvironment } from "../interface/PettingZoo.js";
import { BlackjackAEC, BlackjackAECConfig } from "../../examples/blackjack/BlackjackAEC.js";
import { PokerAEC, PokerAECConfig } from "../../examples/poker/PokerAEC.js";
import { HanabiAEC, HanabiAECConfig } from "../../examples/hanabi/HanabiAEC.js";
import { CoupAEC, CoupAECConfig } from "../../examples/coup/CoupAEC.js";
import { CuttleAEC, CuttleAECConfig } from "../../examples/cuttle/CuttleAEC.js";
import { LiarsDiceAEC, LiarsDiceAECConfig } from "../../examples/liars-dice/LiarsDiceAEC.js";
import { RateLimiter, RateLimitConfig } from "../../network/RateLimiter.js";
import type { Command, Response, EnvInfoResponse } from "./protocol.js";
import type { Space } from "../interface/Gym.js";

// ============================================================================
// Configuration
// ============================================================================

export interface EnvServerOptions {
  /** Port to listen on (default: 9999) */
  port?: number;
  /** Environment type to host */
  envType?: string;
  /** Environment-specific options */
  envOptions?: Record<string, unknown>;
  /** Enable verbose logging */
  verbose?: boolean;
  /** Host to bind to (default: 127.0.0.1) */
  host?: string;
  /** Rate limiting config (optional, enabled by default) */
  rateLimit?: Partial<RateLimitConfig> | false;
  /** API token for authentication (also reads HYPERTOKEN_API_KEY env var) */
  apiToken?: string;
  /** Max concurrent connections (default: 10, 0 = unlimited) */
  maxConnections?: number;
}

interface ResolvedOptions {
  port: number;
  envType: string;
  envOptions: Record<string, unknown>;
  verbose: boolean;
  host: string;
  apiToken: string | null;
  maxConnections: number;
}

// ============================================================================
// Environment Registry
// ============================================================================

type EnvFactory = (options: Record<string, unknown>) => AECEnvironment;

const ENV_REGISTRY: Record<string, EnvFactory> = {
  blackjack: (options) =>
    new BlackjackAEC(options as BlackjackAECConfig),
  poker: (options) =>
    new PokerAEC(options as PokerAECConfig),
  hanabi: (options) =>
    new HanabiAEC(options as HanabiAECConfig),
  coup: (options) =>
    new CoupAEC(options as CoupAECConfig),
  cuttle: (options) =>
    new CuttleAEC(options as CuttleAECConfig),
  "liars-dice": (options) =>
    new LiarsDiceAEC(options as LiarsDiceAECConfig),
  liarsdice: (options) =>
    new LiarsDiceAEC(options as LiarsDiceAECConfig),
};

// ============================================================================
// EnvServer Class
// ============================================================================

export class EnvServer {
  private httpServer: ReturnType<typeof createServer> | null = null;
  private wss: WebSocketServer | null = null;
  private options: ResolvedOptions;
  private clientCount: number = 0;
  private rateLimiter: RateLimiter | null = null;
  private readonly rateLimit: Partial<RateLimitConfig> | false;
  private clientIds: Map<WebSocket, string> = new Map();
  private startTime: number = Date.now();

  constructor(options: EnvServerOptions = {}) {
    // API token from option or environment variable
    const apiToken = options.apiToken ?? process.env.HYPERTOKEN_API_KEY ?? null;

    this.options = {
      port: options.port ?? 9999,
      envType: options.envType ?? "blackjack",
      envOptions: options.envOptions ?? {},
      verbose: options.verbose ?? false,
      host: options.host ?? "127.0.0.1",
      apiToken,
      maxConnections: options.maxConnections ?? 10,
    };

    this.rateLimit = options.rateLimit ?? {};
  }

  /** Actual TCP port after start(), including when port: 0 was requested. */
  get port(): number | undefined {
    const address = this.httpServer?.address();
    return address && typeof address === "object" ? address.port : undefined;
  }

  /**
   * Start the WebSocket server with HTTP health endpoint.
   */
  async start(): Promise<void> {
    if (this.httpServer) throw new Error("Environment bridge is already started");
    this.startTime = Date.now();
    if (!Object.hasOwn(ENV_REGISTRY, this.options.envType)) {
      throw new Error(`Unknown environment type: "${this.options.envType}". Available: ${Object.keys(ENV_REGISTRY).join(", ")}`);
    }
    const { backend } = this.options.envOptions;
    if (backend !== undefined && backend !== "memory" && backend !== "document") {
      throw new Error('Expected episode backend "memory" or "document".');
    }
    if (this.rateLimit !== false) this.rateLimiter = new RateLimiter(this.rateLimit);

    // Create HTTP server with health check endpoint
    this.httpServer = createServer((req, res) => this.handleHttpRequest(req, res));

    // Attach WebSocket server to HTTP server
    this.wss = new WebSocketServer({ server: this.httpServer, maxPayload: 16 * 1024 });
    this.wss.on("connection", (ws, req) => this.handleConnection(ws, req));
    this.wss.on("error", (error) => console.error("[EnvServer] Server error:", error));

    const server = this.httpServer;
    try {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(this.options.port, this.options.host, () => {
          server.off("error", reject);
          resolve();
        });
      });
    } catch (error) {
      this.stop();
      throw error;
    }

    console.log(`[EnvServer] ${this.options.envType} listening on ${this.options.host}:${this.port}`);
  }

  /**
   * Handle HTTP requests (health check endpoint).
   */
  private handleHttpRequest(req: IncomingMessage, res: ServerResponse): void {
    if (req.url === "/health" || req.url === "/health/") {
      const health = {
        status: "healthy",
        uptime: Math.floor((Date.now() - this.startTime) / 1000),
        environment: this.options.envType,
        connections: this.clientIds.size,
        rateLimit: this.rateLimiter?.getStats() ?? null,
      };

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(health));
      return;
    }

    if (req.url === "/ready" || req.url === "/ready/") {
      const ready = this.port !== undefined;
      res.writeHead(ready ? 200 : 503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ready }));
      return;
    }

    // For any other HTTP request, return 426 Upgrade Required
    res.writeHead(426, { "Content-Type": "text/plain" });
    res.end("WebSocket connection required. Use ws:// protocol.");
  }

  /**
   * Stop the server and cleanup.
   */
  stop(): void {
    if (this.options.verbose) {
      console.log("[EnvServer] Shutting down...");
    }

    for (const ws of this.wss?.clients ?? []) ws.terminate();
    this.wss?.close();
    this.httpServer?.close();
    this.rateLimiter?.destroy();

    this.rateLimiter = null;
    this.wss = null;
    this.httpServer = null;
    this.clientIds.clear();

    console.log("[EnvServer] Server stopped.");
  }

  /**
   * Create an environment instance from the registry.
   */
  private createEnvironment(
    type: string,
    options: Record<string, unknown>
  ): AECEnvironment {
    if (!Object.hasOwn(ENV_REGISTRY, type)) {
      const available = Object.keys(ENV_REGISTRY).join(", ");
      throw new Error(
        `Unknown environment type: "${type}". Available: ${available}`
      );
    }
    return ENV_REGISTRY[type](options);
  }

  /**
   * Handle a new WebSocket connection.
   */
  private handleConnection(ws: WebSocket, req: IncomingMessage): void {
    const addr = req.socket.remoteAddress;
    ws.on("error", (error) => console.error("[EnvServer] WebSocket error:", error.message));

    // Check connection limit
    if (this.options.maxConnections > 0 && this.clientIds.size >= this.options.maxConnections) {
      console.warn(`[EnvServer] Connection limit reached (${this.options.maxConnections}), rejecting ${addr}`);
      ws.close(1013, "Max connections reached");
      return;
    }

    // Check API token if configured
    if (this.options.apiToken) {
      const url = new URL(req.url || "/", "http://localhost");
      const providedToken = url.searchParams.get("token") || req.headers["x-api-token"];

      if (providedToken !== this.options.apiToken) {
        console.warn(`[EnvServer] Invalid or missing API token from ${addr}`);
        ws.close(4001, "Unauthorized: Invalid API token");
        return;
      }
    }

    let env: AECEnvironment;
    try {
      env = this.createEnvironment(this.options.envType, this.options.envOptions);
    } catch (error) {
      console.error("[EnvServer] Could not create environment:", error);
      ws.close(1011, "Could not create environment");
      return;
    }

    this.clientCount++;
    const clientId = `client-${this.clientCount}`;
    this.clientIds.set(ws, clientId);

    if (this.options.verbose) {
      console.log(`[EnvServer] ${clientId} connected from ${addr}`);
    }

    let pending = Promise.resolve();
    let initialized = false;
    ws.on("message", (data, isBinary) => {
      // Rate limiting check
      if (this.rateLimiter && !this.rateLimiter.check(clientId)) {
        console.warn(`[EnvServer] ${clientId} rate limited, closing connection`);
        ws.close(1008, "Rate limit exceeded");
        return;
      }

      pending = pending.then(async () => {
        if (ws.readyState !== WebSocket.OPEN) return;
        try {
          if (isBinary) throw new Error("Expected a JSON text message");
          const msg = JSON.parse(data.toString()) as Command;
          if (!msg || typeof msg.cmd !== "string") throw new Error("Expected a command object");
          if (!initialized && ["step", "observe", "last", "action_mask", "render"].includes(msg.cmd)) {
            throw new Error("Reset the environment before playing");
          }
          const response = await this.handleCommand(env, msg);
          if (msg.cmd === "reset") initialized = true;
          if (msg.cmd === "close") initialized = false;
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(response));
        } catch (error) {
          const message = error instanceof Error ? error.message : "Unknown error";
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ error: message }));
        }
      });
    });

    ws.on("close", () => {
      this.clientIds.delete(ws);
      this.rateLimiter?.remove(clientId);
      void pending.then(() => {
        if (initialized) return env.close();
      }).catch(error => console.error("[EnvServer] Environment cleanup failed:", error));

      if (this.options.verbose) {
        console.log(`[EnvServer] ${clientId} disconnected`);
      }
    });

  }

  /**
   * Handle a command from the client.
   */
  private async handleCommand(env: AECEnvironment, cmd: Command): Promise<Response> {
    if (["observe", "action_mask", "action_space", "observation_space"].includes(cmd.cmd) ||
        (cmd.cmd === "last" && cmd.agent !== undefined)) {
      if (!("agent" in cmd) || typeof cmd.agent !== "string" || !env.possibleAgents.includes(cmd.agent)) {
        throw new Error("Unknown agent");
      }
    }

    switch (cmd.cmd) {
      case "reset":
        if (cmd.seed !== undefined && !Number.isSafeInteger(cmd.seed)) throw new Error("Expected an integer seed");
        await env.reset(cmd.seed);
        return { ok: true };

      case "step":
        if (!env.agents.length) throw new Error("Episode has ended; reset before stepping");
        if (!Number.isSafeInteger(cmd.action)) throw new Error("Expected an integer action");
        if (env.actionMask(env.agentSelection())?.[cmd.action] === false) throw new Error("Illegal action");
        if (cmd.action < 0 || cmd.action >= env.actionSpace(env.agentSelection()).n!) throw new Error("Illegal action");
        await env.step(cmd.action);
        return { ok: true };

      case "observe":
        return { observation: env.observe(cmd.agent) };

      case "last": {
        const result = env.last(cmd.agent);
        return {
          observation: result.observation,
          reward: result.reward,
          terminated: result.terminated,
          truncated: result.truncated,
          info: result.info,
        };
      }

      case "agents":
        return { agents: env.agents };

      case "possible_agents":
        return { possible_agents: env.possibleAgents };

      case "agent_selection":
        return { agent: env.agentSelection() };

      case "observation_space":
        return { space: env.observationSpace(cmd.agent) };

      case "action_space":
        return { space: env.actionSpace(cmd.agent) };

      case "rewards":
        return { rewards: env.rewards() };

      case "terminations":
        return { terminations: env.terminations() };

      case "truncations":
        return { truncations: env.truncations() };

      case "infos":
        return { infos: env.infos() };

      case "action_mask": {
        const mask = env.actionMask(cmd.agent);
        return { mask: mask ?? null };
      }

      case "render":
        env.render();
        return { ok: true };

      case "close":
        await env.close();
        return { ok: true };

      case "ping":
        return { pong: Date.now() };

      case "env_info": {
        // Return full environment info for initial setup
        const possibleAgents = env.possibleAgents;
        const observationSpaces: Record<string, Space> = {};
        const actionSpaces: Record<string, Space> = {};

        for (const agent of possibleAgents) {
          observationSpaces[agent] = env.observationSpace(agent);
          actionSpaces[agent] = env.actionSpace(agent);
        }

        return {
          env_type: this.options.envType,
          env_options: this.options.envOptions,
          possible_agents: possibleAgents,
          observation_spaces: observationSpaces,
          action_spaces: actionSpaces,
        } as EnvInfoResponse;
      }

      default:
        throw new Error(`Unknown command: ${(cmd as { cmd: string }).cmd}`);
    }
  }
}

// ============================================================================
// CLI Entry Point
// ============================================================================

function parseArgs(): EnvServerOptions {
  const args = process.argv.slice(2);
  const options: EnvServerOptions = {};

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    switch (arg) {
      case "--port":
      case "-p":
        options.port = parseInt(args[++i], 10);
        break;

      case "--env":
      case "-e":
        options.envType = args[++i];
        break;

      case "--backend":
        options.envOptions ??= {};
        options.envOptions.backend = args[++i] ?? "";
        break;

      case "--verbose":
      case "-v":
        options.verbose = true;
        break;

      case "--host":
      case "-h":
        options.host = args[++i];
        break;

      case "--agents":
      case "-a":
        options.envOptions = options.envOptions || {};
        options.envOptions.numAgents = parseInt(args[++i], 10);
        break;

      case "--decks":
      case "-d":
        options.envOptions = options.envOptions || {};
        options.envOptions.numDecks = parseInt(args[++i], 10);
        break;

      case "--seed":
      case "-s":
        options.envOptions = options.envOptions || {};
        options.envOptions.seed = parseInt(args[++i], 10);
        break;

      case "--help":
        printHelp();
        process.exit(0);

      default:
        if (arg.startsWith("-")) {
          console.error(`Unknown option: ${arg}`);
          printHelp();
          process.exit(1);
        }
    }
  }

  return options;
}

function printHelp(): void {
  console.log(`
HyperToken Environment Server

Usage: npx tsx ai/bridge/server.ts [options]

Options:
  --port, -p <port>     Port to listen on (default: 9999)
  --env, -e <type>      Environment type (default: blackjack)
  --backend <type>      Episode backend: memory (default) or document
  --host, -h <host>     Host to bind to (default: 127.0.0.1)
  --verbose, -v         Enable verbose logging
  --agents, -a <num>    Number of agents (blackjack)
  --decks, -d <num>     Number of decks (blackjack)
  --seed, -s <num>      Random seed
  --help                Show this help message

Available Environments:
  blackjack             Multi-agent blackjack (AEC)
  poker                 Heads-up Texas Hold'em (AEC)
  hanabi, coup, cuttle, liars-dice

Examples:
  npm run bridge -- --env blackjack --port 9999
  npm run bridge -- -e blackjack -a 3 -v
  `);
}

// Run if executed directly
const isMainModule = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  const options = parseArgs();
  const server = new EnvServer(options);

  // Handle shutdown signals
  process.on("SIGINT", () => {
    console.log("\n[EnvServer] Received SIGINT, shutting down...");
    server.stop();
    process.exit(0);
  });

  process.on("SIGTERM", () => {
    console.log("[EnvServer] Received SIGTERM, shutting down...");
    server.stop();
    process.exit(0);
  });

  server.start().catch((error) => {
    console.error("[EnvServer] Failed to start:", error);
    process.exit(1);
  });
}
