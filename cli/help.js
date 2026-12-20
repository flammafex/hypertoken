#!/usr/bin/env node
/**
 * HyperToken CLI Help
 * Lists common checkout commands by category
 */

const COMMANDS = {
  'Getting Started': {
    'build': 'Build the Node and browser modules and prepare examples',
    'clean': 'Remove build artifacts and reset',
  },

  'Play Games': {
    'blackjack': 'Play Blackjack vs AI with betting',
    'cuttle': 'Play Cuttle card combat game',
    'poker': 'Play Texas Hold\'em poker',
    'prisoners-dilemma': 'Run a Prisoner\'s Dilemma simulation',
    'pd:tournament': 'Run a Prisoner\'s Dilemma strategy tournament',
  },

  'Multiplayer': {
    'blackjack:server': 'Start Blackjack multiplayer server',
    'blackjack:client': 'Connect to Blackjack server as client',
    'cuttle:server': 'Start Cuttle multiplayer server',
    'cuttle:client': 'Connect to Cuttle server as client',
  },

  'Infrastructure': {
    'relay': 'Start P2P relay server for matchmaking',
    'bridge': 'Start the WebSocket environment bridge for Python and RL',
    'mcp': 'Start Model Context Protocol server for LLMs',
  },

  'Testing': {
    'test': 'Run the functional suite, including game conformance',
    'test:quick': 'Check core and Engine basics',
    'test:unit': 'Check core, Engine and exporters',
    'test:network': 'Run network/sync tests',
    'test:package': 'Check the installed tarball with CHROME_BIN or use -- --node-only locally',
    'release:check': 'Check types, functional tests, and the package in Node and Chrome (requires CHROME_BIN)',
  },

  'Benchmarks': {
    'benchmark': 'Run performance benchmarks',
    'benchmark:memory': 'Run memory usage benchmarks',
    'benchmark:chronicle': 'Benchmark CRDT operations',
    'benchmark:all': 'Run the performance, memory and Chronicle benchmarks',
  },
};

const COLORS = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  dim: '\x1b[2m',
  cyan: '\x1b[36m',
  yellow: '\x1b[33m',
  green: '\x1b[32m',
  blue: '\x1b[34m',
};

function printHelp(filter) {
  console.log(`
${COLORS.bright}${COLORS.cyan}⚡ HyperToken checkout commands${COLORS.reset}
${COLORS.dim}Build a game: docs/quick-start.md   API: docs/api/game-api.md${COLORS.reset}

${COLORS.yellow}Usage:${COLORS.reset} npm run <command>
`);

  for (const [category, commands] of Object.entries(COMMANDS)) {
    // Filter by category if specified
    if (filter && !category.toLowerCase().includes(filter.toLowerCase())) {
      const hasMatch = Object.keys(commands).some(cmd =>
        cmd.toLowerCase().includes(filter.toLowerCase())
      );
      if (!hasMatch) continue;
    }

    console.log(`${COLORS.bright}${COLORS.blue}${category}${COLORS.reset}`);

    for (const [cmd, desc] of Object.entries(commands)) {
      // Filter by command name if specified
      if (filter && !cmd.toLowerCase().includes(filter.toLowerCase()) &&
          !category.toLowerCase().includes(filter.toLowerCase())) {
        continue;
      }
      console.log(`  ${COLORS.green}${cmd.padEnd(22)}${COLORS.reset} ${desc}`);
    }
    console.log();
  }

  console.log(`${COLORS.dim}Tip: npm run help <keyword> to filter commands${COLORS.reset}`);
  console.log(`${COLORS.dim}Example: npm run help test${COLORS.reset}`);
  console.log();
}

// Get filter from command line args
const filter = process.argv[2];
printHelp(filter);
