const TOTAL_SYMBOLS = 9;
const FEEDBACK_DELAY_MS = 500;
const WRONG_FLASH_MS = 400;
const SETS = ['Symbols', 'Squiggles', 'Poses'];
const SINGULAR = { Symbols: 'Symbol', Squiggles: 'Squiggle', Poses: 'Pose' };

const imageEl = document.getElementById('symbol');
const holdEl = document.getElementById('hold');
const hintEl = document.getElementById('hint');
const buttonsEl = document.getElementById('buttons');
const streakCountEl = document.getElementById('streak-count');
const bestCountEl = document.getElementById('best-count');
const setButtonEl = document.getElementById('set-button');
const setNameEl = document.getElementById('set-name');
const setListEl = document.getElementById('set-list');
const announceEl = document.getElementById('announce');

let currentSet = SETS[0];
let currentAnswer = null;
let locked = false;
let nextSymbolTimer = null; // pending move to the next symbol after a correct answer
let streak = 0;
let peeking = false;

// About the symbol on screen now: when it appeared, and whether it was missed or peeked at.
let shownAt = 0;
let missedThisTurn = false;
let peekedThisTurn = false;

// turnsSince[q - 1] = how many symbols have been shown since q was last on screen.
// Kept per visit to a set (not saved); everything starts equally "stale".
let turnsSince = new Array(TOTAL_SYMBOLS).fill(TOTAL_SYMBOLS);

// --- Saved state ---
// Best streak is kept per set; "hasHeld" records that the user has found the
// hold-to-show gesture, after which the hint is never shown again.
function bestKey(setName) {
  return 'best:' + setName;
}

function loadBest(setName) {
  return parseInt(localStorage.getItem(bestKey(setName)), 10) || 0;
}

function saveBest(setName, value) {
  localStorage.setItem(bestKey(setName), String(value));
}

function hasHeld() {
  return localStorage.getItem('hasHeld') === '1';
}

// --- Practice stats ---
// Each set keeps, in localStorage:
//   difficulty[q] - a moving average (0..1) of how badly symbol q went lately:
//                   1 for a wrong tap or a peek, up to 0.5 for a slow answer.
//   times         - recent "clean" answer times (first tap right, no peek), used
//                   to find the user's own typical speed for the set.
const DIFFICULTY_KEEP = 0.7;    // share of the old difficulty kept after each answer
const DIFFICULTY_STRENGTH = 2;  // hardest symbol is picked up to (1 + this)x as often
const STALENESS_POWER = 2;      // higher = closer to "every symbol once per round"
const TIMES_KEPT = 30;
const MIN_TIMES_FOR_TARGET = 5;
const IGNORE_TIME_OVER_MS = 10000; // longer than this, the user probably looked away
const SLOW_PENALTY = 0.5;          // added at 2x the typical time (scales up to that)

function statsKey(setName) {
  return 'stats:' + setName;
}

function loadStats(setName) {
  let stats = null;
  try { stats = JSON.parse(localStorage.getItem(statsKey(setName))); } catch (_) {}
  if (!stats || !Array.isArray(stats.difficulty) || stats.difficulty.length !== TOTAL_SYMBOLS) {
    stats = { difficulty: new Array(TOTAL_SYMBOLS).fill(0), times: [] };
  }
  if (!Array.isArray(stats.times)) stats.times = [];
  return stats;
}

function saveStats(setName, stats) {
  localStorage.setItem(statsKey(setName), JSON.stringify(stats));
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// The user's typical answer time for the set, or null until there's enough data.
function targetTime(stats) {
  return stats.times.length >= MIN_TIMES_FOR_TARGET ? median(stats.times) : null;
}

// Clear the setting left behind by the old "Numpad Layout" toggle.
localStorage.removeItem('numpadLayout');

// --- Preloading ---
// Fetch and decode a set's images ahead of time so the browser can serve them
// from its memory cache when an <img> is pointed at the same URL. The Image
// objects are kept referenced so the browser doesn't drop them from that cache.
const preloadedImages = [];
const preloadPromises = {}; // setName -> Promise that resolves when the whole set is ready

function urlFor(setName, n) {
  return setName + '/' + n + '.png';
}

function preloadSet(setName) {
  if (!preloadPromises[setName]) {
    const loads = [];
    for (let i = 1; i <= TOTAL_SYMBOLS; i++) {
      const img = new Image();
      img.src = urlFor(setName, i);
      preloadedImages.push(img);
      loads.push(img.decode().catch(() => {})); // one bad image shouldn't block the rest
    }
    preloadPromises[setName] = Promise.all(loads);
  }
  return preloadPromises[setName];
}

// --- Scores ---
function renderScores() {
  streakCountEl.textContent = streak;
  bestCountEl.textContent = loadBest(currentSet);
}

// --- Set menu ---
const CHECK_ICON = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5L20 7"/></svg>';

SETS.forEach(setName => {
  const item = document.createElement('button');
  item.type = 'button';
  item.setAttribute('role', 'menuitemradio');
  item.dataset.set = setName;
  item.innerHTML = '<span></span>' + CHECK_ICON;
  item.firstChild.textContent = setName;
  item.addEventListener('click', () => {
    closeMenu();
    switchSet(setName);
    setButtonEl.focus();
  });
  setListEl.appendChild(item);
});

function renderSetMenu() {
  setNameEl.textContent = currentSet;
  [...setListEl.children].forEach(item => {
    item.setAttribute('aria-checked', String(item.dataset.set === currentSet));
  });
}

function openMenu() {
  setListEl.hidden = false;
  setButtonEl.setAttribute('aria-expanded', 'true');
  const active = setListEl.querySelector('[aria-checked="true"]') || setListEl.firstChild;
  active.focus();
}

function closeMenu() {
  setListEl.hidden = true;
  setButtonEl.setAttribute('aria-expanded', 'false');
}

function menuIsOpen() {
  return !setListEl.hidden;
}

setButtonEl.addEventListener('click', () => {
  if (menuIsOpen()) closeMenu();
  else openMenu();
});

document.addEventListener('pointerdown', (e) => {
  if (menuIsOpen() && !e.target.closest('.set-menu')) closeMenu();
});

setListEl.addEventListener('keydown', (e) => {
  const items = [...setListEl.children];
  const i = items.indexOf(document.activeElement);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const step = e.key === 'ArrowDown' ? 1 : -1;
    items[(i + step + items.length) % items.length].focus();
  } else if (e.key === 'Escape') {
    closeMenu();
    setButtonEl.focus();
  } else if (e.key === 'Tab') {
    closeMenu();
  }
});

// --- Keypad ---
for (let i = 1; i <= TOTAL_SYMBOLS; i++) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'key';
  btn.dataset.value = i;
  btn.setAttribute('aria-label', String(i));

  const num = document.createElement('span');
  num.className = 'num';
  num.textContent = i;

  const peek = document.createElement('img');
  peek.className = 'peek';
  peek.alt = '';
  peek.draggable = false;

  btn.append(num, peek);
  btn.addEventListener('click', () => handleGuess(i, btn));
  buttonsEl.appendChild(btn);
}

function renderPeekImages() {
  [...buttonsEl.children].forEach(btn => {
    btn.querySelector('.peek').src = urlFor(currentSet, Number(btn.dataset.value));
  });
}

// --- Hold to show ---
function startPeek() {
  if (peeking) return;
  peeking = true;
  document.body.classList.add('peeking');
  holdEl.setAttribute('aria-pressed', 'true');
  // Looking at the answers costs the current streak (Best is kept).
  streak = 0;
  renderScores();
  if (!locked) peekedThisTurn = true;
  if (!hasHeld()) localStorage.setItem('hasHeld', '1');
  hintEl.classList.remove('visible');
}

function stopPeek() {
  if (!peeking) return;
  peeking = false;
  document.body.classList.remove('peeking');
  holdEl.setAttribute('aria-pressed', 'false');
}

holdEl.setAttribute('aria-pressed', 'false');

holdEl.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  e.preventDefault();
  try { holdEl.setPointerCapture(e.pointerId); } catch (_) {}
  startPeek();
});
holdEl.addEventListener('pointerup', stopPeek);
holdEl.addEventListener('pointercancel', stopPeek);
holdEl.addEventListener('lostpointercapture', stopPeek);
holdEl.addEventListener('contextmenu', (e) => e.preventDefault());
// Space/Enter on the focused picture are handled by the document listeners below.
holdEl.addEventListener('click', (e) => e.preventDefault());

window.addEventListener('blur', stopPeek);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopPeek();
});

// --- Game ---
function switchSet(setName) {
  if (setName === currentSet) return;
  currentSet = setName;

  // A correct answer may still be showing: drop its pending move to the next
  // symbol, or that symbol would replace the new set's first one.
  clearTimeout(nextSymbolTimer);
  nextSymbolTimer = null;
  currentAnswer = null;
  turnsSince = new Array(TOTAL_SYMBOLS).fill(TOTAL_SYMBOLS);
  streak = 0;
  renderScores();
  renderSetMenu();

  // Make sure this set's images are decoded before showing (usually instant,
  // since we preload every set in the background already)
  preloadSet(setName).then(() => {
    renderPeekImages();
    showNewSymbol();
  });
}

// Weighted random pick: symbols not seen for a while are pulled in strongly
// (staleness), and symbols that have been going badly come back sooner
// (difficulty). The symbol just shown has staleness 0, so it never repeats
// immediately however hard it is.
function symbolWeights() {
  const { difficulty } = loadStats(currentSet);
  return turnsSince.map((turns, i) =>
    Math.pow(turns, STALENESS_POWER) * (1 + DIFFICULTY_STRENGTH * difficulty[i]));
}

function pickNextSymbol() {
  const weights = symbolWeights();
  const total = weights.reduce((a, b) => a + b, 0);
  let roll = Math.random() * total;
  for (let i = 0; i < weights.length; i++) {
    roll -= weights[i];
    if (roll < 0 && weights[i] > 0) return i + 1;
  }
  // Floating-point leftovers: fall back to the heaviest symbol.
  return weights.indexOf(Math.max(...weights)) + 1;
}

// Called once the symbol on screen has been answered correctly.
function recordResult(symbol, elapsedMs) {
  const stats = loadStats(currentSet);
  const target = targetTime(stats);
  let outcome;
  if (missedThisTurn || peekedThisTurn) {
    outcome = 1;
  } else {
    outcome = 0;
    if (elapsedMs <= IGNORE_TIME_OVER_MS) {
      if (target) {
        const slowness = Math.min(Math.max(elapsedMs / target - 1, 0), 1);
        outcome = slowness * SLOW_PENALTY;
      }
      stats.times.push(Math.round(elapsedMs));
      if (stats.times.length > TIMES_KEPT) stats.times.shift();
    }
  }
  const i = symbol - 1;
  stats.difficulty[i] = DIFFICULTY_KEEP * stats.difficulty[i] + (1 - DIFFICULTY_KEEP) * outcome;
  saveStats(currentSet, stats);
}

function showNewSymbol() {
  nextSymbolTimer = null;
  currentAnswer = pickNextSymbol();
  turnsSince = turnsSince.map((turns, i) => (i === currentAnswer - 1 ? 0 : turns + 1));
  missedThisTurn = false;
  peekedThisTurn = peeking;
  shownAt = performance.now();
  imageEl.src = urlFor(currentSet, currentAnswer);
  imageEl.alt = SINGULAR[currentSet] + ' to identify';
  locked = false;
  document.body.classList.remove('correct');
  announceEl.textContent = '';
  clearButtonStates();
}

function clearButtonStates() {
  [...buttonsEl.children].forEach(btn => {
    btn.classList.remove('correct', 'wrong');
    btn.disabled = false;
  });
}

function handleGuess(value, btn) {
  if (locked) return;

  if (value === currentAnswer) {
    locked = true;
    [...buttonsEl.children].forEach(b => b.disabled = true);
    btn.classList.add('correct');
    document.body.classList.add('correct');
    announceEl.textContent = 'Correct';
    recordResult(currentAnswer, performance.now() - shownAt);
    streak++;
    if (streak > loadBest(currentSet)) saveBest(currentSet, streak);
    renderScores();
    nextSymbolTimer = setTimeout(showNewSymbol, FEEDBACK_DELAY_MS);
  } else {
    missedThisTurn = true;
    streak = 0;
    renderScores();
    btn.classList.add('wrong');
    setTimeout(() => btn.classList.remove('wrong'), WRONG_FLASH_MS);
    if (!hasHeld()) hintEl.classList.add('visible');
  }
}

// --- Kick things off ---
renderScores();
renderSetMenu();

// Preload the starting set first so the very first symbol is fast, then
// preload the other sets in the background so switching sets is fast too.
preloadSet(currentSet).then(() => {
  renderPeekImages();
  showNewSymbol();
});

SETS.forEach(setName => {
  if (setName === currentSet) return;
  const idle = window.requestIdleCallback || ((cb) => setTimeout(cb, 200));
  idle(() => preloadSet(setName));
});

// --- Keyboard ---
// Holding Space shows the answers, like holding the picture.
// Number keys 1-9 trigger the corresponding guess button. Top-row digits map as-is.
// Numpad keys map by position: the numpad's top row (7 8 9) hits the grid's top row
// (1 2 3) and vice versa, so Numpad7 -> 1, Numpad1 -> 7, and the middle row is unchanged.
// Use e.code for the numpad so this works even with NumLock off (e.key is then
// "End"/"ArrowDown" etc., but e.code is always "Numpad1".."Numpad9").
function isTyping(target) {
  return target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
}

document.addEventListener('keydown', (e) => {
  if (isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;

  if (e.code === 'Space' && !menuIsOpen()) {
    e.preventDefault(); // no page scroll, and no click on a focused button
    if (!e.repeat) startPeek();
    return;
  }

  if (menuIsOpen()) return;

  const numpadMatch = /^Numpad([1-9])$/.exec(e.code);
  let num;
  if (numpadMatch) {
    const n = parseInt(numpadMatch[1], 10);
    num = n <= 3 ? n + 6 : n >= 7 ? n - 6 : n;
  } else {
    num = parseInt(e.key, 10);
  }
  if (!Number.isInteger(num) || num < 1 || num > TOTAL_SYMBOLS) return;
  // A held key's auto-repeat would guess again on the next symbol.
  if (e.repeat) return;

  const btn = [...buttonsEl.children].find(b => b.dataset.value === String(num));
  if (btn && !btn.disabled) btn.click();
});

document.addEventListener('keyup', (e) => {
  if (e.code === 'Space') {
    e.preventDefault();
    stopPeek();
  }
});
