import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useStockfish } from './useStockfish';

export type EngineApi = ReturnType<typeof useStockfish>;

type EngineContext = {
  engine: EngineApi;
  // Called by each consumer on mount; the returned function releases. The engine
  // WebView is only rendered while at least one consumer is alive.
  acquire: () => () => void;
};

const Ctx = createContext<EngineContext | null>(null);

/**
 * One Stockfish for the whole app.
 *
 * Every screen that analyses used to call useStockfish() itself, which was fine
 * while the Study tab was the only one. It isn't any more: the post-game
 * analysis screen lives in the same navigator, so the Study tab stays MOUNTED
 * underneath it and both screens instantiated their own engine — two hidden
 * WebViews each loading and initialising a 7 MB wasm build on a phone.
 *
 * Hoisting it here also serializes properly: `evaluate()` chains its searches so
 * two never overlap, and with a single instance that guarantee now spans both
 * screens rather than holding only within each one.
 *
 * Mounting is still lazy — the WebView is created the first time a screen
 * actually calls useEngine(), so the tabs a user never opens cost nothing.
 */
export function StockfishProvider({ children }: { children: React.ReactNode }) {
  const engine = useStockfish();
  const [consumers, setConsumers] = useState(0);

  const acquire = useCallback(() => {
    setConsumers((n) => n + 1);
    return () => setConsumers((n) => n - 1);
  }, []);

  const value = useMemo<EngineContext>(() => ({ engine, acquire }), [engine, acquire]);

  return (
    <Ctx.Provider value={value}>
      {/* Absolute, 0-size and clipped so the WebView can never take layout space
          (it used to push the board down and shrink it). */}
      {consumers > 0 ? (
        <View style={styles.host} pointerEvents="none">
          {engine.EngineView}
        </View>
      ) : null}
      {children}
    </Ctx.Provider>
  );
}

/**
 * The shared engine. Rendering the WebView is the provider's job — a consumer
 * only has to call this, and the engine stays alive as long as it's mounted.
 */
export function useEngine(): EngineApi {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useEngine must be used inside <StockfishProvider>');
  const { engine, acquire } = ctx;
  useEffect(() => acquire(), [acquire]);
  return engine;
}

const styles = StyleSheet.create({
  host: { position: 'absolute', width: 0, height: 0, overflow: 'hidden' },
});
