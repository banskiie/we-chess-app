const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// The local Stockfish engine ships as a bundled asset, not JS that Metro should
// transform. `enginejs` is the single-file engine build (see
// assets/engine/README.md); `wasm` covers a separate wasm binary if a build
// needs one. Both are loaded at runtime via expo-asset (see useStockfish).
config.resolver.assetExts.push('enginejs', 'wasm');

module.exports = config;
