import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import StudyBoard, { type StudyBoardHandle } from '@/components/chess/StudyBoard';
import { GamesList, type GameRow } from '@/study/GamesList';
import { useEngine } from '@/engine/StockfishProvider';
import { Chess } from 'chess.js';
import {
  BLANK_EVENT,
  blankGamePgn,
  fenAfterMoves,
  hashPgn,
  parsePgnHeaders,
  parsePgnText,
  STARTING_FEN,
  type PgnHeaders,
  type PgnLoadResult,
} from '@/chess/pgn';
import { type StoredEval } from '@/study/analysisCache';
import {
  addBlankGame,
  addPgnFile,
  getEval,
  getEvals,
  isBlankBoardId,
  listFiles,
  positionKey,
  listGames,
  PLAYED_FILE_ID,
  PLAYED_FILE_NAME,
  putEval,
  persistenceError,
  removePgnFile,
  saveLibraryEntry,
  setGameFinalFen,
  STUDY_FILE_ID,
  STUDY_FILE_NAME,
  type LibraryFile,
} from '@/study/db';
import { StudySettingsSheet } from '@/study/StudySettingsSheet';
import { useStudyAnalysis } from '@/study/useStudyAnalysis';
import { useStudyTree } from '@/study/useStudyTree';
import { MAX_VARIATIONS_PER_NODE, pruneMainline, toPgn } from '@/study/tree';
import {
  SaveSheet,
  todayPgnDate,
  type SaveDefaults,
  type SavePayload,
} from '@/study/SaveSheet';
import { savePgnToDevice, sharePgn } from '@/study/sharePgn';
import { gameTitle } from '@/study/gameTitle';
import { ANALYSIS_DEPTH, useStudySettings } from '@/study/useStudySettings';
import { C, F } from '@/theme';

// Pastel green for the "load a game" button — the one action that adds content,
// so it gets its own colour rather than the muted grey the gear uses. Distinct
// from the orange accent (selection) and the red/orange/yellow move glyphs.
const ADD_GREEN = '#8FD9A8';
const ADD_GREEN_PRESSED = '#7AC594';

// Stable empty array for the no-game case. StudyBoard remounts the board when
// its `moves` prop changes IDENTITY, so passing a fresh `[]` on every render
// would remount (and visibly flash) the board each time this screen re-renders —
// which it does repeatedly at startup as engine results arrive.
const NO_MOVES: string[] = [];

// Every position of a line: index 0 is the start, i is after move i.
function fensOf(initialFen: string | undefined, moves: readonly string[]): string[] {
  const c = new Chess(initialFen ?? STARTING_FEN);
  const fens = [c.fen()];
  for (const uci of moves) {
    try {
      c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.slice(4) || undefined });
      fens.push(c.fen());
    } catch {
      break;
    }
  }
  return fens;
}

// A readable label for a single pasted game, since there's no filename to use.
function pgnDisplayName(headers: PgnHeaders, fallback: string): string {
  const w = headers.white;
  const b = headers.black;
  return w || b ? `${w ?? 'White'} vs ${b ?? 'Black'}` : fallback;
}

type StudyGame = {
  id: string;
  fileId: string;
  pgn: string;
  headers: PgnHeaders;
  // Stored final position, so the games scan can look up an eval without
  // parsing the game's moves (by far its most expensive step).
  finalFen: string | null;
  // Carried so a study copy inherits whatever work was already on the original.
  tree: string | null;
  notes: string | null;
};
type StudyTab = 'board' | 'games';

// The Study tab: a persistent PGN library plus a board. Imported files and
// their games live in SQLite (src/study/db.ts) so a PGN is picked once rather
// than re-uploaded every session; analysis is cached by POSITION, so re-opening
// a game costs nothing. The open game is analyzed per-move by the on-device
// Stockfish to drive the eval bar; the Games tab lists the library with one
// eval per game.
export default function Reader() {
  const [files, setFiles] = useState<LibraryFile[]>([]);
  const [games, setGames] = useState<StudyGame[]>([]);
  // The open game is tracked by ID, not by list index: adding or removing a
  // file shifts every index, which would silently switch the board's game.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<StudyTab>('board');
  const [evals, setEvals] = useState<Record<string, StoredEval>>({});
  const [scanId, setScanId] = useState<string | null>(null); // game being analyzed
  // Set when the study database could not be opened. Checked after each library
  // read rather than once at startup: the first read is what actually tries to
  // open it, so asking before that would always say "fine".
  const [storageError, setStorageError] = useState<string | null>(null);

  // Board settings, reachable from the gear in the header. Shared with the
  // post-game analysis screen, so depth carries between the two.
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settings = useStudySettings();
  // Hiding the engine means withholding its results from the board — that is
  // what blanks the eval bar, the move-quality marks and the lines panel. The
  // sweep itself is untouched and keeps storing, so switching it back on shows
  // what was found while it was off.
  const { showArrows, showEngine, bestLines } = settings;
  const boardRef = useRef<StudyBoardHandle>(null);

  // The sheet stays open so orientation can be toggled repeatedly (and other
  // settings changed) without reopening it — the board sits above the sheet, so
  // the flip is still visible behind the backdrop.
  const handleFlipBoard = useCallback(() => {
    boardRef.current?.flip();
  }, []);

  // The editor lives INSIDE StudyBoard, which is display:none on the Games tab —
  // opening it from there would set the state but show nothing. Switch to the
  // board first so the editor is actually on screen.
  const handleOpenEditor = useCallback(() => {
    setTab('board');
    boardRef.current?.openEditor();
  }, []);

  // Arriving from the welcome screen’s "Study" choice, which means "I want to
  // load a game". Fires once per navigation: the ref stops a re-render from
  // reopening the editor after the viewer has closed it.
  const { openEditor, gameId: gameIdParam } = useLocalSearchParams<{ openEditor?: string; gameId?: string }>();
  const openedFromParamRef = useRef(false);
  useEffect(() => {
    if (!openEditor || openedFromParamRef.current) return;
    openedFromParamRef.current = true;
    handleOpenEditor();
  }, [openEditor, handleOpenEditor]);

  // Arriving from a game in your history, which has just been put in the
  // library. Waits for the library read so the selection is not overwritten by
  // the "open the first game" default below.
  const reloadedForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!gameIdParam) return;
    if (!games.some((g) => g.id === gameIdParam)) {
      // This tab stays mounted, so its library was read before the game was
      // added. Re-read once for this id rather than waiting for a relaunch.
      if (reloadedForRef.current === gameIdParam) return;
      reloadedForRef.current = gameIdParam;
      void reloadLibrary();
      return;
    }
    setSelectedId(gameIdParam);
    setTab('board');
    // Consume the param rather than remembering which ids we have handled.
    // Remembering meant opening a game, browsing to another, then tapping the
    // FIRST one again did nothing — the id had already been "handled" and the
    // effect skipped it.
    reloadedForRef.current = null;
    router.setParams({ gameId: undefined });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameIdParam, games]);

  // The app's single on-device engine, shared by the board (live eval), the
  // games scan and the post-game analysis screen.
  const engine = useEngine();

  // Latest evals, readable inside the async scan loop without re-subscribing.
  const evalsRef = useRef(evals);
  useEffect(() => {
    evalsRef.current = evals;
  }, [evals]);

  // Restore the library. On a client without expo-sqlite these return empty and
  // the tab simply starts blank, as it did before persistence existed.
  const reloadLibrary = useCallback(async () => {
    const [f, g] = await Promise.all([listFiles(), listGames()]);
    // Both of those swallow their errors and return empty, which is right per
    // call and misleading in aggregate — so ask why, and say so if there is a
    // reason. Otherwise a device that cannot save anything looks like a device
    // with nothing saved.
    setStorageError(persistenceError());
    setFiles(f);
    setGames(
      g.map((row) => ({
        id: row.id,
        fileId: row.fileId,
        pgn: row.pgn,
        headers: row.headers as PgnHeaders,
        finalFen: row.finalFen,
        tree: row.tree,
        notes: row.notes,
      })),
    );

    // Pull every already-known overall eval up front, in ONE read, keyed on the
    // final positions we stored earlier. Without this the Games tab walked the
    // library game-by-game on every visit, flashing "Analyzing 3/40" through
    // rows that were only ever cache hits — indistinguishable from a re-scan.
    const withFen = g.filter((r) => r.finalFen);
    if (withFen.length > 0) {
      const cached = await getEvals(withFen.map((r) => r.finalFen as string));
      if (cached.size > 0) {
        setEvals((prev) => {
          const next = { ...prev };
          for (const r of withFen) {
            const hit = cached.get(positionKey(r.finalFen as string));
            // ply isn't stored with the eval and nothing in the list renders it.
            if (hit) next[r.id] = { cp: hit.cp, mate: hit.mate, depth: hit.depth, ply: 0 };
          }
          return next;
        });
      }
    }
    return g;
  }, []);

  useEffect(() => {
    let cancelled = false;
    reloadLibrary().then((g) => {
      // Open the first game so the board isn't empty on a restart — but NOT
      // when this screen was opened to show a particular game. A .pgn opened
      // from a file manager arrives exactly that way, on a cold start, and this
      // default used to claim the selection first: the board showed whatever
      // happened to be first in the library, started analysing it, and only
      // then switched to the file that was actually opened.
      if (cancelled || g.length === 0 || gameIdParam) return;
      setSelectedId((prev) => prev ?? g[0].id);
    });
    return () => {
      cancelled = true;
    };
    // Mount-time only: gameIdParam is read as it was when the screen opened,
    // which is the one moment the question applies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadLibrary]);

  // The library row for the open game — needed whole (not just its moves) so a
  // study copy can inherit its tree and notes.
  const selectedGame = useMemo(
    () => games.find((x) => x.id === selectedId) ?? null,
    [games, selectedId],
  );

  // The currently-open game, fully parsed for the board.
  const current = useMemo<PgnLoadResult | null>(() => {
    const g = games.find((x) => x.id === selectedId);
    if (!g) return null;
    try {
      return parsePgnText(g.pgn);
    } catch {
      return null;
    }
  }, [games, selectedId]);

  // The variation tree for the open game, and the ONE line projected out of it.
  // StudyBoard stays linear — it receives that line as a flat `moves` array — so
  // its positions, SAN, glyphs, navigation and board pump are untouched by any
  // of this.
  const mainline = current?.moves ?? NO_MOVES;
  const tree = useStudyTree({
    gameId: selectedId,
    mainline,
    initialFen: current?.initialFen,
  });
  // Before the stored tree is read back, show the game as recorded rather than
  // an empty board for a frame.
  const line = tree.ready ? tree.line : mainline;

  // Whether the board is showing the game itself rather than a branch off it.
  //
  // Compared by CONTENT, not by identity: the projection rebuilds the array even
  // when it reproduces the game exactly, so a reference check would report every
  // game as a variation and nothing would ever be marked analysed.
  //
  // A board started from scratch has no mainline to compare against — its game
  // IS the principal line through the tree, so that is what it compares to.
  // Without this such a board is permanently "in a variation": never swept,
  // never marked, and reporting itself un-analysed however much work it holds.
  const onMainline = useMemo(() => {
    const game = mainline.length > 0 ? mainline : tree.principalLine;
    return line.length === game.length && line.every((m, i) => m === game[i]);
  }, [line, mainline, tree.principalLine]);

  // Every position of the CURRENT LINE (0 = initial, i = after move i) — the
  // per-move analysis evaluates each of these to fill the eval bar. With no game
  // loaded, this is just the starting position, so the empty-state board still
  // shows the start eval (matching move 0 of a loaded game) instead of a flat bar.
  const positions = useMemo(
    () => fensOf(current?.initialFen, line),
    [current?.initialFen, line],
  );

  // Moves play straight onto the open board — nothing is copied, and nothing is
  // asked. The imported PGN is never rewritten (the tree is a column of its
  // own), so there is no decision to force at the moment a piece moves. Keeping
  // what you played is the Save button's job, and the viewer's choice.
  const handlePlayMove = useCallback(
    (uci: string, atPly: number) => {
      const { ply, atLimit } = tree.playMove(uci, atPly);
      if (!atLimit) return;
      boardRef.current?.goToPly(ply);
      Alert.alert(
        'Variation limit reached',
        `A position can hold ${MAX_VARIATIONS_PER_NODE} variations. Long-press one in the move list to delete it, then try again.`,
      );
    },
    [tree],
  );

  // Tapping a move on a DIFFERENT line: re-project, then jump the board to that
  // move. The jump has to wait for the new `moves` prop to land, so it runs in
  // an effect rather than inline.
  const pendingPlyRef = useRef<number | null>(null);
  const handleSelectPath = useCallback(
    (path: string[]) => {
      pendingPlyRef.current = path.length;
      tree.selectPath(path);
    },
    [tree],
  );

  // The ply the board is showing, so the position you are LOOKING AT can be
  // searched first.
  const [boardIndex, setBoardIndex] = useState(0);

  // The position on the board, handed over separately from the node list below.
  //
  // It deliberately does NOT go into ensureFens: putting it there rebuilt that
  // array on every step, which restarted the background pass each tap —
  // cancelling in-flight work and queueing a fresh search per ply against an
  // engine that runs them one at a time. The hook debounces this one instead.
  const focusFen = positions[boardIndex] ?? null;

  // Back to the game as played, landing on the position where the current line
  // diverged — jumping to move 1 instead would lose your place entirely.
  const handleExitVariation = useCallback(() => {
    let branch = 0;
    while (branch < line.length && line[branch] === mainline[branch]) branch++;
    pendingPlyRef.current = branch;
    tree.selectPath([]);
  }, [tree, line, mainline]);
  useEffect(() => {
    const ply = pendingPlyRef.current;
    if (ply == null) return;
    pendingPlyRef.current = null;
    boardRef.current?.goToPly(ply);
  }, [line]);

  // The Board/Games tabs are always shown, even for a single game or none at
  // all, so the reader's shape doesn't change under you as files are loaded.
  const boardVisible = tab === 'board';

  // This tab stays MOUNTED when another screen (the post-game analysis screen)
  // is pushed on top of it, and that screen runs a Stockfish of its own. Without
  // this gate both would sweep at once, over one WebView's worth of CPU each.
  const focused = useIsFocused();

  // ── loading ────────────────────────────────────────────────────────────────

  // Import into the library. The board is deliberately left alone: adding a file
  // shouldn't yank you away from the game you were studying. Only an empty
  // board adopts the new file's first game, so a first import isn't a no-op.
  const importGames = useCallback(
    async (name: string, loaded: { pgn: string; headers: PgnHeaders }[]) => {
      if (loaded.length === 0) return;
      // File id is derived from its contents, so re-importing the same file
      // updates it in place rather than duplicating every game.
      const fileId = hashPgn(loaded.map((g) => g.pgn).join('\n'));
      const rows = loaded.map((g, i) => ({
        id: hashPgn(g.pgn),
        idx: i,
        headers: g.headers,
        pgn: g.pgn,
      }));
      try {
        await addPgnFile({ id: fileId, name }, rows);
      } catch {
        // No persistence available (old dev client). Fall back to showing the
        // import for this session only, so the Study tab still works.
        setFiles((prev) =>
          prev.some((f) => f.id === fileId)
            ? prev
            : [{ id: fileId, name, addedAt: Date.now(), gameCount: rows.length }, ...prev],
        );
        setGames((prev) => {
          const seen = new Set(prev.map((g) => g.id));
          const added = rows
            .filter((r) => !seen.has(r.id))
            .map((r) => ({
              id: r.id,
              fileId,
              pgn: r.pgn,
              headers: r.headers as PgnHeaders,
              // Not yet derived — the scan fills it the first time it runs.
              finalFen: null,
              tree: null,
              notes: null,
            }));
          return [...prev, ...added];
        });
        setSelectedId((prev) => prev ?? rows[0].id);
        return;
      }
      await reloadLibrary();
      setSelectedId((prev) => prev ?? rows[0].id);
    },
    [reloadLibrary],
  );

  const handlePgnLoad = useCallback(
    (result: PgnLoadResult) => {
      const headers = parsePgnHeaders(result.pgn);
      const name = pgnDisplayName(headers, 'Pasted game');
      void importGames(name, [{ pgn: result.pgn, headers }]);
      // A single game is what you asked to look at, so this one does open it.
      setSelectedId(hashPgn(result.pgn));
      setTab('board');
    },
    [importGames],
  );

  const handleGamesLoad = useCallback(
    (loaded: { pgn: string; headers: PgnHeaders }[], name?: string) => {
      void importGames(name ?? 'Imported games', loaded);
      setTab('games'); // show where it landed, without changing the board
    },
    [importGames],
  );

  const handleSelect = useCallback((id: string) => {
    setSelectedId(id);
    setTab('board');
  }, []);

  const handleRemoveFile = useCallback(
    async (fileId: string) => {
      await removePgnFile(fileId);
      const remaining = await reloadLibrary();
      // If the open game lived in that file, fall back to whatever is left.
      setSelectedId((prev) =>
        prev && remaining.some((g) => g.id === prev) ? prev : (remaining[0]?.id ?? null),
      );
    },
    [reloadLibrary],
  );

  // Start a game from nothing: an empty board in "For Study", where every move
  // is the viewer's own and the Save button is what gives it a name.
  const handleNewBlankBoard = useCallback(async () => {
    // Already sitting on an untouched one? That IS a new blank board — show it
    // rather than adding a second identical empty row, since the library has no
    // per-game delete and repeated taps would leave litter nobody can clear
    // without removing the whole group.
    //
    // Deliberately a LIVE check, and only on the OPEN game: a stored tree lags
    // behind by the save debounce, so judging some other board "untouched" from
    // storage could hand back one full of moves to someone who asked for an
    // empty one.
    if (
      selectedId &&
      isBlankBoardId(selectedId) &&
      tree.loadedGameId === selectedId &&
      !tree.hasVariations
    ) {
      setTab('board');
      return;
    }

    const pgn = blankGamePgn();
    try {
      const id = await addBlankGame({
        headers: parsePgnHeaders(pgn),
        pgn,
        finalFen: STARTING_FEN,
      });
      await reloadLibrary();
      setSelectedId(id);
      setTab('board');
    } catch {
      Alert.alert(
        'Could not create the board',
        'Nothing was changed. If this keeps happening, the study database may not be writable.',
      );
    }
  }, [selectedId, tree.loadedGameId, tree.hasVariations, reloadLibrary]);

  // ── save & share ─────────────────────────────────────────────────────────

  const [saveOpen, setSaveOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  // "Blank board" is the placeholder a scratch board is created with, not a
  // name anyone chose. Offering it back as the study name is exactly how every
  // row in the library ends up called the same thing.
  const eventName =
    selectedGame?.headers.event && selectedGame.headers.event !== BLANK_EVENT
      ? selectedGame.headers.event
      : undefined;

  // Whether saving COULD update what is open, which is what decides whether the
  // Save window offers the choice at all. Anything open can be: a board you
  // started, a game you saved earlier, an imported PGN, or one off your online
  // history. Working on a game and saving it should change THAT game, not leave
  // a second copy beside it every time.
  //
  // Rewriting an imported game only touches the library's copy. The file it was
  // read from is untouched, and re-importing it makes a fresh row rather than
  // contradicting this one.
  const overwritable = !!selectedGame;

  const saveDefaults = useMemo<SaveDefaults>(() => {
    const h = selectedGame?.headers ?? {};
    return {
      existingName: overwritable && selectedGame ? gameTitle(h, selectedGame.fileId) : undefined,
      white: h.white,
      black: h.black,
      date: h.date,
      result: h.result,
      // Only a row that is already titled by its NAME gets that name offered
      // back — matching how the Games list decides what to call it.
      name:
        selectedGame?.fileId === STUDY_FILE_ID || (!h.white && !h.black)
          ? eventName
          : undefined,
    };
  }, [selectedGame, eventName, overwritable]);

  // What goes into the file. A game that was IMPORTED keeps the mainline it
  // came with — the headers you type describe that game, not the branch you
  // happen to be standing in. A board with nothing recorded (one you started
  // from scratch) has its current line promoted to the mainline instead, which
  // is the only way what you played reaches the PGN at all.
  const buildPgn = useCallback(
    (headers: Record<string, string | undefined>) => {
      const promote = mainline.length === 0;
      const nextMainline = promote ? line : mainline;
      // Promoted moves are recorded in the PGN now, so they must leave the
      // tree — left there they are invisible but still count against the
      // per-position variation cap.
      const nextTree = promote ? pruneMainline(tree.tree, nextMainline) : tree.tree;
      return {
        nextMainline,
        nextTree,
        pgn: toPgn(nextTree, nextMainline, current?.initialFen, headers),
      };
    },
    [mainline, line, tree.tree, current?.initialFen],
  );

  const handleSave = useCallback(
    async (p: SavePayload) => {
      setSaving(true);
      try {
        const h = selectedGame?.headers ?? {};
        const { nextMainline, nextTree, pgn } = buildPgn(
          p.kind === 'game'
            ? {
                Event: eventName ?? 'Saved game',
                Site: h.site,
                Date: p.date,
                White: p.white,
                Black: p.black,
                Result: p.result,
              }
            : {
                Event: p.name,
                Site: h.site,
                Date: h.date || todayPgnDate(),
                White: h.white,
                Black: h.black,
                Result: h.result,
              },
        );
        const initialFen = current?.initialFen ?? STARTING_FEN;
        const rewriteId = overwritable && p.overwrite ? selectedGame!.id : null;
        // Updating in place leaves the row in the file it already lives in, so
        // an imported game stays under the PGN it came from instead of being
        // pulled out into a reserved file by the act of editing it. Saving as a
        // NEW entry is what files it by kind.
        const existingFile = rewriteId
          ? files.find((x) => x.id === selectedGame!.fileId)
          : undefined;
        const target =
          existingFile ??
          (p.kind === 'game'
            ? { id: PLAYED_FILE_ID, name: PLAYED_FILE_NAME }
            : { id: STUDY_FILE_ID, name: STUDY_FILE_NAME });
        const id = await saveLibraryEntry({
          id: rewriteId,
          fileId: target.id,
          fileName: target.name,
          // Read back off the PGN we just wrote, so the row and the file can
          // never disagree about who played or how it ended.
          headers: parsePgnHeaders(pgn),
          pgn,
          finalFen: fenAfterMoves(initialFen, nextMainline, nextMainline.length),
          tree: Object.keys(nextTree).length > 0 ? JSON.stringify(nextTree) : null,
          notes: Object.keys(tree.notes).length > 0 ? JSON.stringify(tree.notes) : null,
        });
        await reloadLibrary();
        setSelectedId(id);
        setTab('board');
        setSaveOpen(false);
      } catch {
        Alert.alert(
          'Could not save',
          'Nothing was changed. If this keeps happening, the study database may not be writable.',
        );
      } finally {
        setSaving(false);
      }
    },
    [
      selectedGame,
      eventName,
      buildPgn,
      current?.initialFen,
      tree.notes,
      reloadLibrary,
      overwritable,
      files,
    ],
  );

  // The board as it stands, as a named PGN. Shared by the two export actions so
  // a downloaded file and a shared one can never differ.
  const currentPgn = useCallback(() => {
    const h = selectedGame?.headers ?? {};
    const { pgn } = buildPgn({
      Event: eventName,
      Site: h.site,
      Date: h.date,
      Round: h.round,
      White: h.white,
      Black: h.black,
      Result: h.result,
    });
    // The same rule the Games list titles by, so the file that arrives is
    // called what you saw on screen.
    return { pgn, name: gameTitle(h, selectedGame?.fileId) };
  }, [selectedGame, eventName, buildPgn]);

  /**
   * Write the PGN straight into a folder on the phone.
   *
   * Distinct from sharing on purpose. Sharing hands the file to another app;
   * this puts it where the file manager can see it, which is what someone means
   * by "download" — and until now the only way to get a file on disk was to open
   * the share sheet and send it somewhere, which is a detour if the file was
   * always meant to stay on the phone.
   *
   * Any game on the study board qualifies, imported or built move by move.
   */
  const handleDownload = useCallback(async () => {
    const { pgn, name } = currentPgn();
    const saved = await savePgnToDevice(pgn, name);
    if (saved) {
      setSaveOpen(false);
      return;
    }
    Alert.alert(
      'Not saved',
      Platform.OS === 'android'
        ? 'We Chess Live needs a folder to save into. Choose one when asked, and every later download goes there without asking again.'
        : 'Use Share to save this PGN with the Files app.',
    );
  }, [currentPgn]);

  const handleShare = useCallback(async () => {
    const { pgn, name } = currentPgn();
    try {
      await sharePgn(pgn, name);
      setSaveOpen(false);
    } catch {
      Alert.alert(
        'Could not share',
        'The PGN could not be handed to the share sheet. Your game is unchanged.',
      );
    }
  }, [currentPgn]);

  // ── games-list overview scan ─────────────────────────────────────────────
  // One quick eval per game (final position) for the Games list. Runs only while
  // the Games tab is open, so it never competes with the open game's per-move
  // analysis (below) for the single shared engine. One search at a time.
  useEffect(() => {
    // Runs for a single game too now that the Games tab is always reachable —
    // otherwise a one-game file would sit there showing a permanent "–".
    if (tab !== 'games' || !focused || !engine.ready || games.length === 0) {
      setScanId(null);
      return;
    }
    let cancelled = false;
    (async () => {
      for (let i = 0; i < games.length; i++) {
        if (cancelled) return;
        const g = games[i];
        // Depth-aware: an eval from earlier this session is only good enough if
        // it was searched at least as deep as the current setting, otherwise
        // raising the depth would leave the list showing shallow numbers.
        const known = evalsRef.current[g.id];
        if (known && known.depth >= ANALYSIS_DEPTH) continue;

        // The scored position: normally the game's last one, but if it ended in
        // checkmate or stalemate the engine has nothing to search there, so back
        // up one ply to the last real position.
        //
        // Prefer the stored final position — deriving it means parsing the
        // game's MOVES, by far the most expensive part of the scan. Parsing is
        // therefore lazy: only when there is no stored position, or when the
        // stored one turns out to be terminal and we need the previous ply.
        let parsed: PgnLoadResult | null | undefined;
        const parseOnce = () => {
          if (parsed === undefined) {
            try {
              parsed = parsePgnText(g.pgn);
            } catch {
              parsed = null;
            }
          }
          return parsed;
        };

        let fen = g.finalFen ?? null;
        let ply = 0;
        if (!fen) {
          const p = parseOnce();
          if (!p) continue;
          fen = p.finalFen;
          ply = p.moves.length;
        }

        // The terminal check runs for a STORED position too, which it did not
        // used to. Games added by addPlayedGame / addBlankGame bank the raw
        // final position, and when that is a mate the engine returns nothing —
        // so those games sat at "–" permanently, no matter how often the scan
        // ran over them. Checking here fixes them on the next pass and banks the
        // corrected position, so it is self-healing for rows already stored.
        let terminal = false;
        try {
          terminal = new Chess(fen).moves().length === 0;
        } catch {
          terminal = true; // unparseable position — treat as unsearchable
        }
        if (terminal) {
          const p = parseOnce();
          if (p && p.moves.length > 0) {
            try {
              fen = fenAfterMoves(p.initialFen, p.moves, p.moves.length - 1);
              ply = p.moves.length;
            } catch {
              // keep what we had; the search below simply won't find anything
            }
          }
        }

        // Bank the ADJUSTED position, so the next scan skips both the parse and
        // the back-up. Only on a change — otherwise this is a write per game per
        // pass for a library that is already correct.
        if (fen !== g.finalFen) void setGameFinalFen(g.id, fen);

        // Anything cached from a previous session shows straight away, whatever
        // depth it was searched at — a shallower number beats a dash while the
        // engine works. Only when it's below the current setting do we search
        // again, and the row updates in place when that lands.
        const hit = await getEval(fen);
        if (cancelled) return;
        if (hit) {
          setEvals((prev) => ({
            ...prev,
            [g.id]: { cp: hit.cp, mate: hit.mate, depth: hit.depth, ply },
          }));
          if (hit.depth >= ANALYSIS_DEPTH) continue;
        }

        // Only now does this game actually cost anything, so only now does the
        // header claim to be analysing it.
        setScanId(g.id);
        const res = await engine.evaluate(fen, { depth: ANALYSIS_DEPTH });
        if (cancelled) return;
        if (res) {
          const stored: StoredEval = {
            cp: res.whiteCp,
            mate: res.mate,
            depth: res.depth,
            ply,
          };
          setEvals((prev) => ({ ...prev, [g.id]: stored }));
          void putEval(fen, {
            cp: res.whiteCp,
            mate: res.mate,
            depth: res.depth,
            lines: res.lines.map((l) => ({ pv: l.pv, cp: l.whiteCp, mate: l.mate })),
          });
        }
      }
      if (!cancelled) setScanId(null);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, engine.ready, games]);

  // ── open-game per-move analysis ──────────────────────────────────────────
  // Explicit, not automatic: this loads a previously FINISHED analysis if the
  // game has one and otherwise waits for the depth button. Shared with the
  // post-game analysis screen so both boards behave identically and draw on the
  // same position cache.
  const {
    moveEvals,
    moveLines,
    analyzing: analyzingMoves,
    progress: analysisProgress,
    analyzed,
    nodeEvals,
    pendingFens,
    analyze,
  } = useStudyAnalysis({
    gameId: selectedId,
    positions,
    active: boardVisible && focused,
    engine,
    // Only the game as played gets analysed unasked. Landing in a variation of
    // a never-analysed game would otherwise sweep the variation automatically,
    // which is not what "analyse this game on open" means.
    autoAnalyze: onMainline,
    // Sweeping a variation covers a different position set, so it must not flag
    // the GAME analysed.
    isMainline: onMainline,
    // What "analysed" is measured against, so the badge keeps reporting the
    // game while you are standing in one of its variations.
    gamePositionCount: (mainline.length > 0 ? mainline.length : tree.principalLine.length) + 1,
    // Keep every position the move list shows analysed, so variation moves get
    // quality glyphs and stepping into one has an eval bar waiting.
    ensureFens: tree.nodeFens,
    focusFen,
  });

  const gameRows = useMemo<GameRow[]>(
    () =>
      games.map((g) => ({
        id: g.id,
        fileId: g.fileId,
        headers: g.headers,
        eval: evals[g.id] ?? null,
      })),
    [games, evals],
  );
  const scannedCount = useMemo(
    () => games.reduce((n, g) => (evals[g.id] ? n + 1 : n), 0),
    [games, evals],
  );

  return (
    <SafeAreaView style={s.container} edges={['top']}>
      <View style={s.content}>
        <View style={s.tabbar}>
          <Pressable
            style={({ pressed }) => [s.iconBtn, s.addBtn, pressed && s.addBtnPressed]}
            onPress={handleOpenEditor}
            accessibilityLabel="Load a PGN or FEN"
          >
            <Ionicons name="add-circle-outline" size={19} color="#1C1C1E" />
          </Pressable>
          <TabBtn label="Board" active={tab === 'board'} onPress={() => setTab('board')} />
          <TabBtn
            label={`Games (${games.length})`}
            active={tab === 'games'}
            onPress={() => setTab('games')}
          />
          <Pressable
            style={({ pressed }) => [s.iconBtn, pressed && s.iconBtnPressed]}
            onPress={() => setSettingsOpen(true)}
            accessibilityLabel="Board settings"
          >
            <Ionicons name="settings-outline" size={18} color={C.subtext} />
          </Pressable>
        </View>

        {/* Board pane — kept mounted (state preserved) and toggled via display. */}
        <View style={[s.pane, { display: boardVisible ? 'flex' : 'none' }]}>
          <StudyBoard
            ref={boardRef}
            showArrows={showArrows && showEngine}
            moves={line}
            gameKey={selectedId}
            interactive
            onPlayMove={handlePlayMove}
            treeLines={tree.lines}
            onSelectPath={handleSelectPath}
            onDeleteVariation={tree.removeAt}
            onPromoteVariation={tree.promoteAt}
            nodeEvals={nodeEvals}
            pendingFens={pendingFens}
            onIndexChange={setBoardIndex}
            panelsOpen={settings.panelsOpen}
            onTogglePanels={settings.setPanelsOpen}
            notes={tree.notes}
            onSaveNote={tree.setNote}
            onVariationLine={!onMainline && mainline.length > 0}
            onExitVariation={handleExitVariation}
            initialFen={current?.initialFen}
            whiteLabel={current?.whiteLabel}
            blackLabel={current?.blackLabel}
            onPgnLoad={handlePgnLoad}
            onGamesLoad={handleGamesLoad}
            onRequestSave={() => setSaveOpen(true)}
            onShare={handleShare}

            onDownload={handleDownload}
            onNewBlankBoard={handleNewBlankBoard}
            moveEvals={showEngine ? moveEvals : undefined}
            moveLines={showEngine ? moveLines : undefined}
            analyzing={analyzingMoves}
            visibleLines={bestLines}
            showAnalysis
            analyzed={analyzed}
            analysisProgress={analysisProgress}
            onAnalyze={analyze}
          />
        </View>

        <View style={[s.pane, { display: tab === 'games' ? 'flex' : 'none' }]}>
          <GamesList
            files={files}
            games={gameRows}
            onRemoveFile={handleRemoveFile}
            selectedId={selectedId}
            scanId={scanId}
            scanning={scanId !== null}
            scannedCount={scannedCount}
            engineStatus={engine.status}
            engineError={engine.errorMsg}
            onSelect={handleSelect}
            onNewBlankBoard={handleNewBlankBoard}
            storageError={storageError}
          />
        </View>

        <SaveSheet
          visible={saveOpen}
          defaults={saveDefaults}
          busy={saving}
          canShare
          onSave={handleSave}
          onShare={handleShare}

          onDownload={handleDownload}
          onClose={() => setSaveOpen(false)}
        />

        <StudySettingsSheet
          visible={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          onFlip={handleFlipBoard}
          settings={settings}
        />
      </View>
    </SafeAreaView>
  );
}

function TabBtn({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable style={[s.tabBtn, active && s.tabBtnActive]} onPress={onPress}>
      <Text style={[s.tabBtnText, active && s.tabBtnTextActive]}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },
  content: { flex: 1 },
  pane: { flex: 1 },
  tabbar: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  tabBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: C.card,
  },
  tabBtnActive: { backgroundColor: C.accent },
  tabBtnText: { fontFamily: F.bold, fontSize: 13, color: C.subtext },
  tabBtnTextActive: { color: '#1C1C1E' },

  // The load and settings buttons bracket the two flexed tabs, so they keep a
  // fixed width rather than competing for space with them.
  iconBtn: {
    width: 34,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    backgroundColor: C.card,
  },
  iconBtnPressed: { backgroundColor: C.border },
  // Solid pastel green with dark ink — the same treatment as the active tab
  // beside it, so the header reads as one set of filled controls rather than
  // mixing an outlined button in among them.
  addBtn: { backgroundColor: ADD_GREEN },
  addBtnPressed: { backgroundColor: ADD_GREEN_PRESSED },
});
