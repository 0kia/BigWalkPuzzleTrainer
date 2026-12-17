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
let streak = 0;
let peeking = false;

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

// Clear the setting left behind by the old "Numpad Layout" toggle.
localStorage.removeItem('numpadLayout');

// --- Preload cache ---
// imageCache[setName][n] = an <img> Image object whose decode() has resolved
const imageCache = {};
const preloadPromises = {}; // setName -> Promise that resolves when the whole set is ready

function urlFor(setName, n) {
  return setName + '/' + n + '.png';
}

function srcFor(setName, n) {
  const cached = imageCache[setName] && imageCache[setName][n];
  // Using the already-decoded image's src reuses the decoded bitmap;
  // falls back to a normal load if for some reason it isn't cached yet.
  return cached ? cached.src : urlFor(setName, n);
}

function preloadSet(setName) {
  if (preloadPromises[setName]) return preloadPromises[setName];

  imageCache[setName] = {};
  const loads = [];
  for (let i = 1; i <= TOTAL_SYMBOLS; i++) {
    const img = new Image();
    img.src = urlFor(setName, i);
    const p = (img.decode ? img.decode() : new Promise((res) => { img.onload = res; img.onerror = res; }))
      .catch(() => {}) // don't let one bad decode kill the rest
      .then(() => { imageCache[setName][i] = img; });
    loads.push(p);
  }
  preloadPromises[setName] = Promise.all(loads);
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
    btn.querySelector('.peek').src = srcFor(currentSet, Number(btn.dataset.value));
  });
}

// --- Hold to show ---
function startPeek() {
  if (peeking) return;
  peeking = true;
  document.body.classList.add('peeking');
  holdEl.setAttribute('aria-pressed', 'true');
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

  currentAnswer = null;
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

function pickRandomSymbol(excludeCurrent) {
  let next;
  if (TOTAL_SYMBOLS > 1 && excludeCurrent !== null) {
    do {
      next = Math.floor(Math.random() * TOTAL_SYMBOLS) + 1;
    } while (next === excludeCurrent);
  } else {
    next = Math.floor(Math.random() * TOTAL_SYMBOLS) + 1;
  }
  return next;
}

function showNewSymbol() {
  currentAnswer = pickRandomSymbol(currentAnswer);
  imageEl.src = srcFor(currentSet, currentAnswer);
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
    streak++;
    if (streak > loadBest(currentSet)) saveBest(currentSet, streak);
    renderScores();
    setTimeout(showNewSymbol, FEEDBACK_DELAY_MS);
  } else {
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

  const btn = [...buttonsEl.children].find(b => b.dataset.value === String(num));
  if (btn && !btn.disabled) btn.click();
});

document.addEventListener('keyup', (e) => {
  if (e.code === 'Space') {
    e.preventDefault();
    stopPeek();
  }
});
