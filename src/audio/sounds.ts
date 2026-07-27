import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';

// Move sound effects, preloaded once and replayed on each move. createAudioPlayer
// keeps the decoded clip resident so playback is instant; we rewind to the start
// and play again for every move (moves are far enough apart that a single player
// per sound is fine — no need to spawn a player each time).
//
// Three sounds (from assets/sounds/):
//   move-self  — a normal, non-capturing move
//   capture    — a move that takes a piece (incl. en passant)
//   wrong      — an illegal / rejected move attempt

let movePlayer: AudioPlayer | null = null;
let capturePlayer: AudioPlayer | null = null;
let invalidPlayer: AudioPlayer | null = null;
let started = false;

// Call once at app start (see app/_layout.tsx). Safe to call more than once.
export function initSounds() {
  if (started) return;
  started = true;
  // Short SFX should still play when the iOS ringer is on silent, and must not
  // interrupt/duck other audio the user has going.
  setAudioModeAsync({
    playsInSilentMode: true,
    interruptionMode: 'mixWithOthers',
  }).catch(() => {});
  try {
    movePlayer = createAudioPlayer(require('../../assets/sounds/move-self.mp3'));
    capturePlayer = createAudioPlayer(require('../../assets/sounds/capture.mp3'));
    invalidPlayer = createAudioPlayer(require('../../assets/sounds/wrong.mp3'));
  } catch {
    // If audio can't initialise (e.g. web), sounds are simply disabled — the
    // game plays fine without them.
  }
}

function fire(player: AudioPlayer | null) {
  if (!player) return;
  try {
    // Rewind then play so rapid successive moves each retrigger the clip.
    player.seekTo(0);
    player.play();
  } catch {
    // Ignore playback hiccups — sound is non-essential.
  }
}

// Play the sound for a completed move: capture clip if a piece was taken,
// otherwise the normal move clip.
export function playMoveSound(isCapture: boolean) {
  fire(isCapture ? capturePlayer : movePlayer);
}

// Play the illegal/rejected-move sound.
export function playInvalidSound() {
  fire(invalidPlayer);
}
