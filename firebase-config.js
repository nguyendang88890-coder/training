// ===== FIREBASE CONFIG =====
// Replace the values below with your actual Firebase project credentials.
// Get them from: Firebase Console → Project Settings → Your apps → Config
// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
  apiKey: "AIzaSyDWRWgJk2JR2ZWkgZUO4PEaBR61f60pr5M",
  authDomain: "wmt-training-portal.firebaseapp.com",
  databaseURL: "https://wmt-training-portal-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "wmt-training-portal",
  storageBucket: "wmt-training-portal.firebasestorage.app",
  messagingSenderId: "629464411536",
  appId: "1:629464411536:web:f6b73e3e121d3ba1ae9715",
  measurementId: "G-NZK3GJJQY2"
};

// ── Init ───────────────────────────────────────────────────────────────────
const _FB_READY = firebaseConfig.apiKey !== "your_API_key";

if (_FB_READY) {
  try {
    if (!firebase.apps || !firebase.apps.length) {
      firebase.initializeApp(firebaseConfig);
    }
    window.FDB = firebase.database();
  } catch (e) {
    console.warn("[Firebase] Init failed:", e.message);
    window.FDB = null;
  }
} else {
  window.FDB = null;
  console.info("[Firebase] Config not set — running in localStorage-only mode.");
}

// ── Path mapper ────────────────────────────────────────────────────────────
// Maps a localStorage key to a Firebase Realtime Database path.
function _fbPath(key) {
  // Global collections
  if (key === 'wmt_users_db')            return 'users';
  if (key === 'wmt_exam_qbank')          return 'exam_qbank';
  if (key === 'wmt_monthly_config')      return 'monthly_config';
  if (key === 'wmt_monthly_scores')      return 'monthly_scores';
  if (key === 'wmt_supp_schedules')      return 'supp_schedules';
  if (key === 'wmt_proposals')           return 'proposals';
  if (key === 'wmt_interviews_list')     return 'interviews_list';
  if (key === 'wmt_qbank_bdcs')          return 'qbank/bdcs';
  if (key === 'wmt_qbank_others')        return 'qbank/others';

  // Per-user: wmt_progress_{user}
  const progressMatch = key.match(/^wmt_progress_(.+)$/);
  if (progressMatch) return `progress/${progressMatch[1]}`;

  // Per-user: wmt_exam_{user}
  const examMatch = key.match(/^wmt_exam_(.+)$/);
  if (examMatch) return `exam/${examMatch[1]}`;

  // Per-user quiz: wmt_quiz_{user}_m{n}
  const quizMatch = key.match(/^wmt_quiz_(.+)_m(\d+)$/);
  if (quizMatch) return `quiz/${quizMatch[1]}/m${quizMatch[2]}`;

  // Per-user interview: wmt_interview_{user}
  const ivMatch = key.match(/^wmt_interview_(.+)$/);
  if (ivMatch) return `interview/${ivMatch[1]}`;

  // Per-user submission: wmt_sub_{user}_{month}
  const subMatch = key.match(/^wmt_sub_(.+)_(\d{4}-\d{2})$/);
  if (subMatch) return `submissions/${subMatch[1]}/${subMatch[2]}`;

  // Fixed tests per user: wmt_fixed_tests_{month}
  const fixedMatch = key.match(/^wmt_fixed_tests_(\d{4}-\d{2})$/);
  if (fixedMatch) return `fixed_tests/${fixedMatch[1]}`;

  // Generated test keys (admin/server only): wmt_gentest_keys_{group}_{month}
  const genKeyMatch = key.match(/^wmt_gentest_keys_(.+)_(\d{4}-\d{2})$/);
  if (genKeyMatch) return `gentest_keys/${genKeyMatch[1]}/${genKeyMatch[2]}`;

  // Generated test: wmt_gentest_{group}_{month}
  const genMatch = key.match(/^wmt_gentest_(.+)_(\d{4}-\d{2})$/);
  if (genMatch) return `gentest/${genMatch[1]}/${genMatch[2]}`;

  // Monthly reschedule: wmt_monthly_reschedule_{user}
  const rsMatch = key.match(/^wmt_monthly_reschedule_(.+)$/);
  if (rsMatch) return `reschedule/${rsMatch[1]}`;

  // Supplementary reschedule: wmt_supp_reschedule_{user}
  const suppRsMatch = key.match(/^wmt_supp_reschedule_(.+)$/);
  if (suppRsMatch) return `supp_reschedule/${suppRsMatch[1]}`;

  // Per-user evaluation: wmt_eval_{user}
  const evalMatch = key.match(/^wmt_eval_(.+)$/);
  if (evalMatch) return `evaluations/${evalMatch[1]}`;

  // Fallback: store under misc/
  return `misc/${key.replace(/^wmt_/, '')}`;
}

// ── Write ──────────────────────────────────────────────────────────────────
// Writes to localStorage synchronously and fires to Firebase in the background.
// value must be a JSON string (same as what you'd pass to localStorage.setItem).
window.dbWrite = function(key, value) {
  _lsSet(key, value);
  if (window.FDB) {
    try {
      const parsed = JSON.parse(value);
      return window.FDB.ref(_fbPath(key)).set(parsed)
        .then(() => true)
        .catch(err => {
          console.warn(`[Firebase] write failed (${key}):`, err.message);
          return false;
        });
    } catch (e) {
      console.warn(`[Firebase] dbWrite parse error (${key}):`, e.message);
      return Promise.resolve(false);
    }
  }
  return Promise.resolve(true);
};

// ── Remove ─────────────────────────────────────────────────────────────────
window.dbRemove = function(key) {
  localStorage.removeItem(key);
  if (window.FDB) {
    window.FDB.ref(_fbPath(key)).remove()
      .catch(err => console.warn(`[Firebase] remove failed (${key}):`, err.message));
  }
};

// ── Safe localStorage write ────────────────────────────────────────────────
function _lsSet(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch(e) {
    if (e.name === 'QuotaExceededError' || e.code === 22) {
      _lsClean(true); // force-purge then retry
      try { localStorage.setItem(key, value); } catch(e2) {
        console.warn('[localStorage] quota still exceeded after cleanup, skipping:', key);
      }
    }
  }
}

// ── Purge stale / oversized data ──────────────────────────────────────────
// Removes: other users' data (for trainees), gentest/draft older than 2 months,
// full question banks (trainees never need them — gentest is the subset).
// force=true (called on QuotaExceededError): also strips wmt_users_db to own record.
function _lsClean(force) {
  const usersDB = JSON.parse(localStorage.getItem('wmt_users_db') || '{}');
  const curUser = localStorage.getItem('wmt_user') || '';
  const curRole   = usersDB[curUser]?.role || '';
  const isPriv    = curRole === 'admin' || curRole === 'mod';
  const isTestMgr = curRole === 'test_manager';
  const hasBank   = isPriv || isTestMgr;

  // Aggressive: trim wmt_users_db to current user only (saves 200-500 KB for trainees)
  if (force && curUser && !hasBank && Object.keys(usersDB).length > 1) {
    const myData = usersDB[curUser];
    if (myData) {
      try { localStorage.setItem('wmt_users_db', JSON.stringify({ [curUser]: myData })); } catch(e) {}
    }
  }

  // YYYY-MM two months ago
  const now  = new Date();
  const cut  = new Date(now.getFullYear(), now.getMonth() - 1, 1)
                 .toISOString().slice(0, 7);

  const remove = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k || !k.startsWith('wmt_')) continue;

    // Trainees: remove other users' personal data left over from old sync
    if (!hasBank && curUser) {
      if (/^wmt_(sub|quiz|progress|exam|interview|monthly_reschedule|supp_reschedule|eval)_/.test(k)) {
        const mine = k.startsWith(`wmt_sub_${curUser}_`)          ||
                     k.startsWith(`wmt_quiz_${curUser}_`)          ||
                     k === `wmt_progress_${curUser}`               ||
                     k === `wmt_exam_${curUser}`                   ||
                     k === `wmt_interview_${curUser}`              ||
                     k === `wmt_monthly_reschedule_${curUser}`     ||
                     k === `wmt_supp_reschedule_${curUser}`        ||
                     k === `wmt_eval_${curUser}`;
        if (!mine) { remove.push(k); continue; }
      }
      // Full question banks and answer keys are admin/mod only — trainees must never cache them
      if (k === 'wmt_qbank_bdcs' || k === 'wmt_qbank_others' || k.startsWith('wmt_gentest_keys_')) {
        remove.push(k); continue;
      }
    }

    // Admins/mods: remove old gentest only (keep recent months for status display)
    if (isPriv && /^wmt_gentest_/.test(k)) {
      const gm = k.match(/^wmt_gentest_\w+_(\d{4}-\d{2})$/);
      if (!gm || gm[1] < cut) { remove.push(k); continue; }
    }

    // Admins/mods: remove all quiz data (fetched on-demand via syncQuizOnly)
    if (isPriv && /^wmt_quiz_/.test(k)) { remove.push(k); continue; }

    // Admins/mods: remove submissions older than 2 months (huge data, not needed)
    const subM = k.match(/^wmt_sub_(.+?)_(\d{4}-\d{2})$/);
    if (isPriv && subM && subM[2] < cut) { remove.push(k); continue; }

    // Everyone: remove gentest and test drafts older than 2 months
    const genM   = k.match(/^wmt_gentest_\w+_(\d{4}-\d{2})$/);
    const draftM = k.match(/^wmt_test_draft_(.+?)_(\d{4}-\d{2})$/);
    if ((genM   && genM[1]   < cut) ||
        (draftM && draftM[2] < cut)) {
      remove.push(k);
    }
  }

  if (remove.length) {
    remove.forEach(k => localStorage.removeItem(k));
    console.info(`[lsClean] removed ${remove.length} stale keys`);
  }
}

// ── Sync from Firebase → localStorage ─────────────────────────────────────
// Strategy:
//  • Global  : users, config, scores, schedules — all roles
//  • qbanks  : admin/mod only (large; trainees use gentest subset)
//  • Per-user: trainees → only themselves; admin/mod → all users
//  • Quiz    : trainees only in global sync; admin uses syncQuizOnly() on demand
//  • Gentest : only current + previous month (not the full history)
//  • Submissions for admin: strip questionSnapshot (saves ~70 % space)
// Hard 10-second timeout so a slow Firebase never blocks page render.
// Throttle: skip re-sync if last sync was < 3 minutes ago (prevents redundant
// syncs on tab switches in admin panel).
let _lastSyncAt = 0;

window.syncFromFirebase = async function(force) {
  if (!window.FDB) return;
  const _now = Date.now();
  if (!force && _lastSyncAt > 0 && (_now - _lastSyncAt) < 3 * 60 * 1000) {
    console.info('[Firebase] sync throttled — skipping (< 3 min since last sync)');
    return;
  }
  _lastSyncAt = _now;
  _lsClean();   // purge stale data before syncing fresh
  await Promise.race([_syncCore(), new Promise(r => setTimeout(r, 10000))]);
};

// Admin-only: fetch quiz results for all users on demand (called by quiz tab).
// Kept separate so the global sync stays under 5 MB localStorage quota.
window.syncQuizOnly = async function() {
  if (!window.FDB) return;
  const usersDB  = JSON.parse(localStorage.getItem('wmt_users_db') || '{}');
  const allUsers = Object.keys(usersDB);
  if (!allUsers.length) return;
  await Promise.race([
    Promise.all(allUsers.map(async u => {
      try {
        const snap = await window.FDB.ref(`quiz/${u}`).once('value');
        for (let m = 1; m <= 8; m++) localStorage.removeItem(`wmt_quiz_${u}_m${m}`);
        if (snap.exists()) {
          Object.keys(snap.val()).forEach(mk => {
            // strip correctAnswers — large array, not needed for admin display
            const { correctAnswers: _ca, ...rest } = snap.val()[mk] || {};
            _lsSet(`wmt_quiz_${u}_m${mk.replace('m','')}`, JSON.stringify(rest));
          });
        }
      } catch(e) { console.warn(`[Firebase] quiz sync failed (${u}):`, e.message); }
    })),
    new Promise(r => setTimeout(r, 10000))
  ]);
};

async function _syncCore() {
  try {
    const curUser = localStorage.getItem('wmt_user') || '';

    // ── Step 1: fetch users ──
    // Security: NEVER download all users (and plaintext passwords) before login.
    // Pre-login (curUser empty): login verifies users/{username} on-demand.
    // Admin/mod/leader: fetch all users (leaders need team members' info).
    // Trainees: only fetch own record.
    try {
      if (curUser) {
        const mySnap = await window.FDB.ref(`users/${curUser}`).once('value');
        if (mySnap.exists()) {
          const myData    = mySnap.val();
          const myRole    = myData.role || '';
          const mePriv    = myRole === 'admin' || myRole === 'mod';
          const meTestMgr = myRole === 'test_manager';
          const meLeader  = myData.isLeader === true;
          if (mePriv) {
            const allSnap = await window.FDB.ref('users').once('value');
            if (allSnap.exists()) _lsSet('wmt_users_db', JSON.stringify(allSnap.val()));
          } else if (meLeader || meTestMgr) {
            // Leaders & Test Managers need user roster without other users' passwords
            const allSnap = await window.FDB.ref('users').once('value');
            if (allSnap.exists()) {
              const sanitized = {};
              Object.entries(allSnap.val()).forEach(([un, ud]) => {
                if (un === curUser) { sanitized[un] = ud; return; }
                const { password: _pw, ...safe } = ud || {};
                sanitized[un] = safe;
              });
              _lsSet('wmt_users_db', JSON.stringify(sanitized));
            }
          } else {
            // Trainees: store ONLY own record (prevents leaking other users' passwords)
            _lsSet('wmt_users_db', JSON.stringify({ [curUser]: myData }));
          }
        }
      }
    } catch(e) { console.warn('[Firebase] users sync failed:', e.message); }

    const usersDB   = JSON.parse(localStorage.getItem('wmt_users_db') || '{}');
    const allUsers  = Object.keys(usersDB);
    const curRole   = usersDB[curUser]?.role || '';
    const isPriv    = curRole === 'admin' || curRole === 'mod';
    const isTestMgr = curRole === 'test_manager';
    const hasBank   = isPriv || isTestMgr;

    // ── Step 2: global data ──
    // monthly_scores handled separately below (trimmed to 6 months for admins)
    const globalKeys = [
      { fb: 'exam_qbank',      ls: 'wmt_exam_qbank' },
      { fb: 'monthly_config',  ls: 'wmt_monthly_config' },
      { fb: 'supp_schedules',  ls: 'wmt_supp_schedules' },
      { fb: 'proposals',       ls: 'wmt_proposals' },
      { fb: 'interviews_list', ls: 'wmt_interviews_list' },
      // qbanks only for admin/mod/test_manager (large & contain answers — trainees use sanitized gentest)
      ...(hasBank ? [
        { fb: 'qbank/bdcs',   ls: 'wmt_qbank_bdcs' },
        { fb: 'qbank/others', ls: 'wmt_qbank_others' },
      ] : []),
    ];

    await Promise.all(globalKeys.map(async ({ fb, ls }) => {
      try {
        const snap = await window.FDB.ref(fb).once('value');
        if (snap.exists()) _lsSet(ls, JSON.stringify(snap.val()));
      } catch(e) { console.warn(`[Firebase] sync failed (${fb}):`, e.message); }
    }));

    // ── monthly_scores: fetch and trim to last 6 months to cap size ──
    try {
      const msSnap = await window.FDB.ref('monthly_scores').once('value');
      if (msSnap.exists()) {
        const msAll = msSnap.val();
        const msNow = new Date();
        const msCut = new Date(msNow.getFullYear(), msNow.getMonth() - 3, 1)
                        .toISOString().slice(0, 7); // keep 4 months
        const msTrimmed = Object.fromEntries(
          Object.entries(msAll).filter(([m]) => m >= msCut)
        );
        _lsSet('wmt_monthly_scores', JSON.stringify(msTrimmed));
      }
    } catch(e) { console.warn('[Firebase] monthly_scores sync failed:', e.message); }

    if (!allUsers.length) return;

    // ── Step 3: per-user data ──
    const syncUsers = isPriv ? allUsers : (curUser ? [curUser] : []);

    const perUserPaths = [];
    syncUsers.forEach(u => {
      perUserPaths.push({ fb: `progress/${u}`,       ls: `wmt_progress_${u}`,           clearable: false });
      perUserPaths.push({ fb: `exam/${u}`,            ls: `wmt_exam_${u}`,               clearable: false });
      perUserPaths.push({ fb: `interview/${u}`,       ls: `wmt_interview_${u}`,          clearable: true  });
      perUserPaths.push({ fb: `reschedule/${u}`,      ls: `wmt_monthly_reschedule_${u}`, clearable: true  });
      perUserPaths.push({ fb: `supp_reschedule/${u}`, ls: `wmt_supp_reschedule_${u}`,    clearable: true  });
      perUserPaths.push({ fb: `evaluations/${u}`,     ls: `wmt_eval_${u}`,               clearable: false });
    });

    await Promise.all(perUserPaths.map(async ({ fb, ls, clearable }) => {
      try {
        const snap = await window.FDB.ref(fb).once('value');
        if (snap.exists()) { _lsSet(ls, JSON.stringify(snap.val())); }
        else if (clearable) { localStorage.removeItem(ls); }
      } catch(e) { console.warn(`[Firebase] sync failed (${fb}):`, e.message); }
    }));

    // ── Step 4: quiz results (trainees only) ──
    // Admin/mod skips this step — quiz data for 100+ users can be ~1 MB.
    // Admin quiz tab calls syncQuizOnly() instead to fetch on demand.
    if (!isPriv) {
      await Promise.all(syncUsers.map(async u => {
        try {
          const snap = await window.FDB.ref(`quiz/${u}`).once('value');
          for (let m = 1; m <= 8; m++) localStorage.removeItem(`wmt_quiz_${u}_m${m}`);
          if (snap.exists()) {
            Object.keys(snap.val()).forEach(mk => {
              _lsSet(`wmt_quiz_${u}_m${mk.replace('m','')}`, JSON.stringify(snap.val()[mk]));
            });
          }
        } catch(e) { console.warn(`[Firebase] quiz sync failed (${u}):`, e.message); }
      }));
    }

    // ── Step 5: submissions ──
    // Admin/mod: only current + previous month, strip questionSnapshot only.
    //   essayAnswers is kept — admins need it for essay grading in monthlytest.html.
    // Trainees: only their own current + previous month, keep full submission.
    const _subNow  = new Date();
    const _subPrev = new Date(_subNow.getFullYear(), _subNow.getMonth() - 1, 1);
    const _subKeep = new Set([
      `${_subNow.getFullYear()}-${String(_subNow.getMonth()+1).padStart(2,'0')}`,
      `${_subPrev.getFullYear()}-${String(_subPrev.getMonth()+1).padStart(2,'0')}`,
    ]);
    await Promise.all(syncUsers.map(async u => {
      try {
        // Remove ALL existing submission keys for this user first to free space
        for (let i = localStorage.length - 1; i >= 0; i--) {
          const k = localStorage.key(i);
          if (k && k.startsWith(`wmt_sub_${u}_`)) localStorage.removeItem(k);
        }
        const snap = await window.FDB.ref(`submissions/${u}`).once('value');
        if (!snap.exists()) return;
        Object.entries(snap.val()).forEach(([month, sub]) => {
          if (!_subKeep.has(month)) return; // skip old months
          // strip questionSnapshot (large) and defensively strip correct answers for trainees
          const cleanSub = { ...sub, questionSnapshot: undefined };
          if (!isPriv && Array.isArray(cleanSub.questions)) {
            cleanSub.questions = cleanSub.questions.map(q => {
              const { correct: _c, keywords: _kw, keywordsRequired: _kwr, ...pub } = q || {};
              return pub;
            });
          }
          _lsSet(`wmt_sub_${u}_${month}`, JSON.stringify(cleanSub));
        });
      } catch(e) { console.warn(`[Firebase] submissions sync failed (${u}):`, e.message); }
    }));

    // ── Step 6: gentest — current + previous month for all roles ──
    // Trainees get their group only; admins/mods get both groups (for status display in Setup tab).
    {
      const now      = new Date();
      const prevDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const months   = [
        `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`,
        `${prevDate.getFullYear()}-${String(prevDate.getMonth()+1).padStart(2,'0')}`,
      ];
      const _udata  = JSON.parse(localStorage.getItem('wmt_users_db') || '{}')?.[curUser] || {};
      const _d      = (_udata.department || '').toLowerCase();
      const _dBDCS  = _d === 'bd' || _d === 'cs' || _d.includes('business dev') || _d.includes('customer serv') || _d.includes('sales');
      const myGroup = _udata.testGroup === 'bdcs' ? 'bdcs' : _udata.testGroup === 'others' ? 'others' : (_dBDCS ? 'bdcs' : 'others');
      const groups  = hasBank ? ['bdcs', 'others'] : (myGroup === 'bdcs' ? ['bdcs'] : ['others']);
      await Promise.all(groups.flatMap(g =>
        months.map(async m => {
          try {
            const snap = await window.FDB.ref(`gentest/${g}/${m}`).once('value');
            if (snap.exists()) {
              let val = snap.val();
              // Defensively strip answers for trainees (handles legacy gentests)
              if (!hasBank && val) {
                const stripArr = arr => (Array.isArray(arr) ? arr : Object.values(arr || {})).map(q => {
                  const { correct: _c, keywords: _kw, keywordsRequired: _kwr, ...pub } = q || {};
                  return pub;
                });
                val = {
                  ...val,
                  ...(val.questions      ? { questions:      stripArr(val.questions) }      : {}),
                  ...(val.mcqPool        ? { mcqPool:        stripArr(val.mcqPool) }        : {}),
                  ...(val.essayQuestions ? { essayQuestions: stripArr(val.essayQuestions) } : {}),
                };
              }
              _lsSet(`wmt_gentest_${g}_${m}`, JSON.stringify(val));
            }
            // Admin/mod/test_manager also syncs separate answer keys
            if (hasBank) {
              const kSnap = await window.FDB.ref(`gentest_keys/${g}/${m}`).once('value');
              if (kSnap.exists()) _lsSet(`wmt_gentest_keys_${g}_${m}`, JSON.stringify(kSnap.val()));
            }
          } catch(e) { console.warn(`[Firebase] gentest sync failed (${g}/${m}):`, e.message); }
        })
      ));
    }

  } catch(e) { console.warn('[Firebase] syncFromFirebase error:', e.message); }
}

// ── Login & Access Audit Logger (IP + GeoIP) ───────────────────────────────
// Primary: server-side POST /api/audit/login (captures real IP from Nginx/server).
// Fallback (e.g. local static dev): client fetches https://ipwho.is/ and writes to Firebase.
window.logUserAccess = async function(username, role, page) {
  if (!username) return;
  const payload = {
    username,
    role: role || 'trainee',
    page: page || 'login',
    userAgent: (navigator.userAgent || '').slice(0, 240)
  };
  try {
    const r = await fetch('/api/audit/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (r.ok) return;
  } catch(e) {
    // Grader server not reachable — use client GeoIP fallback
  }
  if (!window.FDB) return;
  try {
    let geo = {};
    try {
      const gr = await fetch('https://ipwho.is/');
      if (gr.ok) geo = await gr.json();
    } catch(_) {}
    await window.FDB.ref(`login_logs/${username}`).push({
      ip:        geo.ip || 'unknown',
      city:      geo.city || '',
      region:    geo.region || '',
      country:   geo.country || '',
      isp:       geo.connection?.isp || geo.connection?.org || '',
      role:      payload.role,
      page:      payload.page,
      userAgent: payload.userAgent,
      timestamp: new Date().toISOString()
    });
  } catch(e) {
    console.warn('[Audit] logUserAccess fallback failed:', e.message);
  }
};

// ── Storage usage monitor ──────────────────────────────────────────────────
// Usage: getStorageStats() in the browser console.
window.getStorageStats = function() {
  const cats = {
    'Question Banks':  /^wmt_(qbank_|exam_qbank)/,
    'Quiz Results':    /^wmt_quiz_/,
    'Submissions':     /^wmt_sub_/,
    'Monthly Scores':  /^wmt_monthly_scores$/,
    'Generated Tests': /^wmt_gentest_/,
    'Progress':        /^wmt_progress_/,
    'Exam Results':    /^wmt_exam_(?!qbank)/,
    'Reschedule':      /^wmt_(monthly_reschedule|supp_reschedule)_/,
    'Config & Admin':  /^wmt_(monthly_config|supp_schedules|proposals|interviews_list)/,
    'Users DB':        /^wmt_users_db$/,
    'Other':           null,
  };
  const counts = {}, sizes = {};
  Object.keys(cats).forEach(c => { counts[c] = 0; sizes[c] = 0; });
  let total = 0;
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    const v = localStorage.getItem(k) || '';
    const bytes = (k.length + v.length) * 2;
    total += bytes;
    if (!k.startsWith('wmt_')) { sizes['Other'] += bytes; counts['Other']++; continue; }
    let matched = false;
    for (const [cat, re] of Object.entries(cats)) {
      if (re && re.test(k)) { sizes[cat] += bytes; counts[cat]++; matched = true; break; }
    }
    if (!matched) { sizes['Other'] += bytes; counts['Other']++; }
  }
  const KB = n => (n / 1024).toFixed(1) + ' KB';
  const QUOTA = 5 * 1024 * 1024;
  console.group(`📦 localStorage — ${KB(total)} / 5120 KB (${(total/QUOTA*100).toFixed(1)}% used)`);
  Object.entries(sizes)
    .filter(([, b]) => b > 0)
    .sort(([, a], [, b]) => b - a)
    .forEach(([cat, bytes]) => console.log(`  ${cat.padEnd(20)} ${KB(bytes).padStart(9)}  (${counts[cat]} keys)`));
  console.groupEnd();
  return { totalKB: (total/1024).toFixed(1), pct: (total/QUOTA*100).toFixed(1) };
};
