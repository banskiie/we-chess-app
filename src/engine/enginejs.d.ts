// The Stockfish loader + its wasm are bundled as assets (see metro.config.js).
// Importing one yields an asset module id usable with expo-asset's Asset.fromModule.
declare module '*.enginejs' {
  const asset: number;
  export default asset;
}
declare module '*.wasm' {
  const asset: number;
  export default asset;
}
