const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------------- Scroll reveal ----------------
const io = new IntersectionObserver(
  (entries) => {
    entries.forEach((e) => {
      if (e.isIntersecting) {
        e.target.classList.add('in');
        io.unobserve(e.target);
      }
    });
  },
  { threshold: 0.12 }
);
document.querySelectorAll('.reveal').forEach((el) => io.observe(el));

// ---------------- Live typewriter demo ----------------
const examples = [
  {
    mode: 'Fix Grammar',
    before: 'hey so i was thinkin maybe we could like reschedule the thing for tmrw if thats cool??',
    after: 'Hi! Could we possibly reschedule our meeting to tomorrow? Let me know if that works.',
  },
  {
    mode: 'Make Professional',
    before: 'yo the report is kinda done but theres a few bugs lol ill fix em later',
    after: 'The report is largely complete. A few outstanding issues remain, which I will address shortly.',
  },
  {
    mode: 'Make Concise',
    before: 'In my personal opinion, I really do think that we should probably consider maybe trying it out.',
    after: "Let's try it.",
  },
  {
    mode: 'Make Friendly',
    before: 'Your request has been received and will be processed in due course.',
    after: "Got it — thanks so much! We're on it and will get back to you super soon. 🙌",
  },
];

const elMode = document.getElementById('demoMode');
const elBefore = document.getElementById('demoBefore');
const elAfter = document.getElementById('demoAfter');
const elZap = document.getElementById('demoZap');
const keys = document.querySelectorAll('kbd[data-key]');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------- Self-correcting headline ----------------
async function fixHeadline() {
  const l1 = document.getElementById('heroLine1');
  const l2 = document.getElementById('heroLine2');
  if (!l1 || !l2 || prefersReduced) return;

  // start messy & uninspired
  l1.textContent = 'Yuor wrods,';
  l2.textContent = 'meh';
  await sleep(1100);

  // fix the typos
  l1.classList.add('fixing');
  await sleep(380);
  l1.textContent = 'Your words,';
  await sleep(220);
  l1.classList.remove('fixing');
  await sleep(520);

  // glow up the ending
  l2.classList.add('fixing');
  spawnSparkles(l2, 12);
  await sleep(380);
  l2.textContent = 'way better';
  await sleep(220);
  l2.classList.remove('fixing');
}
fixHeadline();

// ---------------- Floating "messy -> polished" word chips ----------------
const WORD_PAIRS = [
  ['gonna', 'going to'],
  ['u', 'you'],
  ['thx', 'thank you'],
  ['cant', "can't"],
  ['alot', 'a lot'],
  ['tmrw', 'tomorrow'],
  ['def', 'definitely'],
  ['kinda', 'somewhat'],
  ['lol idk', "I'm not sure"],
  ['asap', 'as soon as possible'],
  ['ttyl', 'talk soon'],
  ['imo', 'in my opinion'],
  ['wanna', 'want to'],
  ['rly', 'really'],
  ['btw', 'by the way'],
];

const wordStream = document.getElementById('wordStream');

function spawnWordChip() {
  if (!wordStream || prefersReduced) return;
  const [bad, good] = WORD_PAIRS[Math.floor(Math.random() * WORD_PAIRS.length)];
  const chip = document.createElement('div');
  chip.className = 'word-chip';
  chip.innerHTML = `<span class="bad">${bad}</span><span class="arrow">→</span><span class="good">${good}</span>`;
  chip.style.left = 4 + Math.random() * 88 + '%';
  chip.style.setProperty('--dur', 10 + Math.random() * 7 + 's');
  wordStream.appendChild(chip);
  setTimeout(() => chip.remove(), 18000);
}

if (!prefersReduced) {
  // a gentle, sparse stream so it stays tasteful
  spawnWordChip();
  setInterval(spawnWordChip, 2600);
}

async function typeInto(el, text, speed = 18) {
  el.classList.add('type-caret');
  el.textContent = '';
  for (let i = 0; i < text.length; i++) {
    el.textContent += text[i];
    await sleep(speed + Math.random() * 22);
  }
  el.classList.remove('type-caret');
}

async function pressKeys() {
  for (const k of keys) {
    k.classList.add('press');
    await sleep(110);
  }
  await sleep(250);
  keys.forEach((k) => k.classList.remove('press'));
}

async function runDemo() {
  let i = 0;
  while (true) {
    const ex = examples[i % examples.length];
    elMode.textContent = ex.mode;
    elAfter.textContent = '';
    await typeInto(elBefore, ex.before, 16);
    await sleep(500);
    await pressKeys();
    elZap.classList.add('zap');
    spawnSparkles(elZap);
    await sleep(450);
    elZap.classList.remove('zap');
    await typeInto(elAfter, ex.after, 14);
    await sleep(2600);
    i++;
  }
}

// kick off demo only when it scrolls into view
const demoEl = document.querySelector('.demo-window');
if (demoEl) {
  const demoObs = new IntersectionObserver(
    (entries, obs) => {
      if (entries[0].isIntersecting) {
        runDemo();
        obs.disconnect();
      }
    },
    { threshold: 0.3 }
  );
  demoObs.observe(demoEl);
}

// ---------------- Sparkles ----------------
const SPARKLE_CHARS = ['✨', '⭐', '💫', '🌟', '✦'];
const sparkleLayer = document.getElementById('sparkles');

function spawnSparkles(anchor, count = 14) {
  const rect = anchor.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  for (let i = 0; i < count; i++) {
    const s = document.createElement('span');
    s.className = 'sparkle';
    s.textContent = SPARKLE_CHARS[Math.floor(Math.random() * SPARKLE_CHARS.length)];
    const angle = Math.random() * Math.PI * 2;
    const dist = 40 + Math.random() * 90;
    s.style.left = cx + 'px';
    s.style.top = cy + 'px';
    s.style.setProperty('--dx', Math.cos(angle) * dist + 'px');
    s.style.setProperty('--dy', Math.sin(angle) * dist + 'px');
    s.style.setProperty('--rot', (Math.random() * 360 - 180) + 'deg');
    s.style.fontSize = 12 + Math.random() * 16 + 'px';
    sparkleLayer.appendChild(s);
    setTimeout(() => s.remove(), 1000);
  }
}

// burst sparkles from the download button on click
const dl = document.getElementById('downloadBtn');
if (dl) {
  dl.addEventListener('click', () => spawnSparkles(dl, 24));
}

// ---------------- Magnetic buttons ----------------
document.querySelectorAll('.magnetic').forEach((btn) => {
  btn.addEventListener('mousemove', (e) => {
    const r = btn.getBoundingClientRect();
    const x = e.clientX - r.left - r.width / 2;
    const y = e.clientY - r.top - r.height / 2;
    btn.style.transform = `translate(${x * 0.18}px, ${y * 0.28}px) scale(1.04)`;
  });
  btn.addEventListener('mouseleave', () => {
    btn.style.transform = '';
  });
});

// ---------------- Occasional ambient sparkle on the hero icon ----------------
const brandIcon = document.querySelector('.brand img');
if (brandIcon) {
  setInterval(() => {
    if (Math.random() > 0.6) spawnSparkles(brandIcon, 4);
  }, 4000);
}

// ---------------- Download links → latest release DMG ----------------
// The buttons fall back to the latest release page; once GitHub answers, they
// point straight at that release's .dmg so the click starts the download.
const downloadLinks = document.querySelectorAll('[data-download]');
if (downloadLinks.length) {
  fetch('https://api.github.com/repos/sagivo/textsnap/releases/latest', {
    headers: { Accept: 'application/vnd.github+json' },
  })
    .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
    .then((release) => {
      const dmg = (release.assets || []).find(
        (asset) => asset.name.toLowerCase().endsWith('.dmg') && asset.state === 'uploaded',
      );
      if (!dmg) return;
      downloadLinks.forEach((link) => {
        link.href = dmg.browser_download_url;
        link.title = `TextSnap ${release.tag_name} for Apple Silicon Macs`;
        link.removeAttribute('target');
      });
    })
    .catch(() => {}); // keep the release-page fallback
}
