/**
 * The source of truth for every translatable string.
 *
 * Every other locale file mirrors these keys exactly; `Translation` below is
 * derived from this object, so a locale that misses a key or invents one fails
 * to typecheck rather than silently rendering a key name on someone's screen.
 *
 * Keys are grouped by where they appear, not by meaning, because that is how
 * they get looked up when a screen changes. `{{name}}` placeholders are filled
 * by i18n-js interpolation.
 */
export const en = {
  common: {
    cancel: 'Cancel',
    save: 'Save',
    close: 'Close',
    done: 'Done',
    retry: 'Please try again.',
    somethingWentWrong: 'Something went wrong',
    anonymous: 'Anonymous',
    white: 'White',
    black: 'Black',
  },

  auth: {
    agreeToTerms: 'By registering you agree to our Terms of Service and Privacy Policy.',
    username: 'Username',
    email: 'Email',
    password: 'Password',
    passwordHint: 'Password (min. 6 characters)',
    login: 'Log in',
    register: 'Register',
    loginFailed: 'Login failed.',
    registrationFailed: 'Registration failed.',
    haveAccount: 'Already have an account? Log in',
    noAccount: "Don't have an account? Register",
    pinField: 'Quick-unlock PIN ({{count}} digits)',
    pinFieldHint: 'This is how you reopen We Chess Live without typing your password.',
  },

  unlock: {
    welcomeBack: 'Welcome back, {{name}}',
    enterPin: 'Enter your PIN',
    subtitle: 'Your {{count}}-digit PIN gets you straight in',
    wrong: 'Not quite — {{left}} tries left',
    wrongOne: 'Not quite — 1 try left',
    notYou: 'Not {{name}}? Sign in with a password',
    usePassword: 'Use my password instead',
    tooManyTitle: 'Too many attempts',
    tooManyBody: 'Sign in with your password to set a new PIN.',
  },

  setPin: {
    title: 'Choose a PIN',
    subtitle: '{{count}} digits. This is how you reopen We Chess Live.',
    failed: 'Could not save that. Please sign in again.',
    signOutInstead: 'Sign out instead',
  },

  welcome: {
    question: 'What would you like to do?',
    playTitle: 'Play a game',
    playBody: 'Find a match, start a custom room, or play on one device.',
    studyTitle: 'Study',
    studyBody: 'Load a PGN and go through it with the engine.',
    resumeTitle: 'Back to your game',
    resumeWaiting: 'Your room is still waiting for an opponent.',
    resumeOngoing: 'You have a game in progress. Your clock is running.',
    resignInstead: 'Resign it instead',
    resignTitle: 'Resign this game?',
    resignBody: 'Your opponent wins. This cannot be undone.',
    resignAction: 'Resign',
    resignFailed: 'Could not resign',
  },

  tabs: {
    home: 'Home',
    live: 'Live',
    study: 'Study',
    profile: 'Profile',
    settings: 'Settings',
  },

  game: {
    yourTurn: 'Your turn',
    opponentTurn: "Opponent's turn",
    resign: 'Resign',
    offerDraw: 'Offer draw',
    drawOffered: 'Draw offered',
    abandonTitle: 'Abandon game?',
    abandonBody: 'Leaving now counts as a loss if your opponent stays.',
    waitingOpponent: 'Waiting for an opponent…',
    reconnecting: 'Reconnecting…',
    youWin: 'You win',
    youLose: 'You lose',
    draw: 'Draw',
    byTimeout: 'on time',
    byResignation: 'by resignation',
    byCheckmate: 'by checkmate',
    byAbandonment: 'by abandonment',
  },

  study: {
    title: 'Study',
    board: 'Board',
    games: 'Games',
    analyse: 'Analyse',
    analysing: 'Analysing…',
    analysed: 'Analysed',
    sharePgn: 'Share PGN',
    sharePgnHint: 'Send it as it stands, variations included, without saving.',
    downloadPgn: 'Download PGN',
    downloadPgnHint: 'Save the file to a folder on this phone, openable from your file manager.',
    notSavedTitle: 'Not saved',
    notSavedAndroid:
      'We Chess Live needs a folder to save into. Choose one when asked, and every later download goes there without asking again.',
    notSavedIos: 'Use Share to save this PGN with the Files app.',
    couldNotShare: 'Could not share',
    couldNotShareBody:
      'The PGN could not be handed to the share sheet. Your game is unchanged.',
    couldNotOpenFile: 'Could not open that file',
    couldNotReadPgn: 'It could not be read as a PGN.',
    notAPgnTitle: 'Not a PGN',
  },

  settings: {
    terms: 'Terms of service',
    termsBody: 'The rules for using We Chess Live, including fair play.',
    title: 'Settings',
    privacy: 'Privacy',
    allowLiveTitle: 'Let others watch and save my games',
    allowLiveBody:
      'Your pass-and-play games appear on the spectator website while you play, and you can share a link to them. Your finished online matches can also be downloaded as PGN by other players. Turn this off and neither happens.',
    hideNameTitle: 'Hide my name',
    hideNameBody: 'You appear as "Anonymous" to anyone watching.',
    account: 'Account',
    accountDetails: 'Account details',
    about: 'About',
    privacyPolicy: 'Privacy policy',
    language: 'Language',
    languageBody: 'Used everywhere in the app. Remembered on this device.',
    logout: 'Log out',
    logoutTitle: 'Log out?',
    logoutBody:
      '{{name}} will be signed out of this device. Your PIN is removed too — sign back in with your password.',
    logoutBodyNoName:
      'You will be signed out of this device. Your PIN is removed too — sign back in with your password.',
    restartTitle: 'Restart to finish',
    restartBody:
      'Arabic reads right to left, so the whole layout has to be rebuilt. Close We Chess Live and open it again to finish switching.',
  },

  account: {
    title: 'Account',
    yourDetails: 'Your details',
    saveDetails: 'Save details',
    saved: 'Saved',
    savedBody: 'Your details have been updated.',
    couldNotSave: 'Could not save',
    passwordSection: 'Password',
    currentPassword: 'Current password',
    newPassword: 'New password',
    confirmPassword: 'Confirm new password',
    changePassword: 'Change password',
    passwordChanged: 'Password changed',
    passwordChangedBody: 'Use your new password next time you sign in.',
    couldNotChangePassword: 'Could not change password',
    quickUnlock: 'Quick unlock',
    pinLabel: 'PIN ({{count}} digits)',
    newPinLabel: 'New PIN ({{count}} digits)',
    pinHintSet:
      'Your PIN opens We Chess Live after it has been closed. Enter a new one to replace it.',
    pinHintUnset:
      'Your PIN opens We Chess Live after it has been closed. It unlocks the session already on this phone — it is not a second password, and it only works on this device.',
    setPin: 'Set PIN',
    changePin: 'Change PIN',
    pinSet: 'PIN set',
    pinSetBody: 'Next time you open We Chess Live, your PIN gets you straight in.',
    couldNotSetPin: 'Could not set a PIN',
    couldNotSetPinBody: 'Please sign in again and try once more.',
    dangerZone: 'Danger zone',
    deleteAccount: 'Delete account',
    deleteTitle: 'Delete your account?',
    deleteBody:
      'This cannot be undone. Your games stay on record for the people you played them with, but everything tied to this account is removed.',
    deleteConfirm: 'Delete for good',
    couldNotDelete: 'Could not delete your account',
  },

  home: {
    title: 'Games',
    bullet: 'Bullet',
    blitz: 'Blitz',
    rapid: 'Rapid',
    custom: 'Custom',
    createCustom: 'Create Custom',
    joinByCode: 'Join Room by Code',
    customTimeControl: 'Custom Time Control',
    noTimeLimit: 'No time limit',
    timePerSide: 'Time per side',
    incrementPerMove: 'Increment per move',
    playLocal: 'Play Local',
    createOnlineRoom: 'Create Online Room',
    findMatch: 'Find Match',
    joinRoom: 'Join Room',
    couldNotCreateRoom: 'Could not create room.',
    couldNotJoinRoom: 'Could not join room.',
  },

  live: {
    loadFailed: "Couldn't load live games",
    title: 'Live',
    empty: 'No games are being played right now.',
    watching: 'Watching',
    liveNow: 'LIVE',
    offAir: 'OFF AIR',
  },

  profile: {
    noGames: 'No games yet',
    title: 'Profile',
    rating: 'Rating',
    played: 'Played',
    won: 'Won',
    lost: 'Lost',
    drawn: 'Drawn',
    recentGames: 'Recent games',
  },
};

/**
 * The shape every locale must provide. Derived from the English file above, so
 * a locale that misses a key — or invents one — fails to typecheck rather than
 * rendering a key name on someone's screen.
 *
 * Deliberately NOT `as const`. That would give every value its own literal
 * type, so a translation would have to equal the English string exactly to
 * satisfy it, which is precisely backwards.
 */
export type Translation = typeof en;
