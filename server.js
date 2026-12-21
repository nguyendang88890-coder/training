// WMT Training Portal — Server-side Quiz, Exam & Monthly Test Grader
// Run with: node server.js  (port 3001)
// Keep alive with: pm2 start server.js --name wmt-grader
const http  = require('http');
const https = require('https');

const FIREBASE_DB_URL = 'https://wmt-training-portal-default-rtdb.asia-southeast1.firebasedatabase.app';

// ===== MODULE QUIZ ANSWER KEYS (0-based index) =====
const MODULE_KEYS = {
  1: [0, 3, 0, 0, 1, 1, 3],
  2: [1, 2, 2, 2, 1],
  3: [2, 2, 1, 1, 0],
  4: [2, 2, 1, 2, 3],
  5: [0, 1, 2, 3, 2, 0, 2],
  6: [2, 2, 1, 2],
  7: [2, 0, 1, 2, 2]
};

// ===== EXAM QUESTION BANK ANSWER KEYS (0-based index) =====
// Index matches QUESTION_BANK array order in exam.html (68 questions)
const EXAM_KEYS = [
  1,2,2,2,2,1,1,3,  // Q0-7:  About WMT
  1,3,1,3,3,2,2,1,  // Q8-15: Module 1 (Products) part A
  2,3,2,1,1,0,1,2,  // Q16-23: Module 1 part B + Module 2 start
  2,1,2,2,0,1,0,2,  // Q24-31: Module 2 + Module 3
  2,1,1,2,1,2,1,0,  // Q32-39: Module 3 + Module 4
  1,1,3,1,2,2,2,3,  // Q40-47: Module 4 + Module 5
  2,1,2,3,2,2,2,2,  // Q48-55: Module 5 + Module 6
  0,1,1,2,2,2,2,0,  // Q56-63: Module 6 + Module 7
  1,1,2,2           // Q64-67: Module 7 continued
];

function sendJSON(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => { data += chunk; if (data.length > 200000) reject(new Error('too large')); });
    req.on('end', () => { try { resolve(JSON.parse(data)); } catch(e) { reject(e); } });
    req.on('error', reject);
  });
}

function fbGet(path) {
  return new Promise((resolve, reject) => {
    const req = https.get(`${FIREBASE_DB_URL}/${path}.json`, { timeout: 8000 }, res => {
      let raw = '';
      res.on('data', c => { raw += c; });
      res.on('end', () => {
        if (res.statusCode >= 400) return reject(new Error(`Firebase HTTP ${res.statusCode}`));
        try { resolve(JSON.parse(raw)); } catch(e) { reject(e); }
      });
    });
    req.on('timeout', () => { req.destroy(new Error('Firebase timeout')); });
    req.on('error', reject);
  });
}

async function fetchMonthlyKeys(group, month) {
  // Prefer dedicated gentest_keys/{group}/{month}; fall back to qbank/{group} for legacy months
  const keys = await fbGet(`gentest_keys/${group}/${month}`).catch(() => null);
  if (keys && typeof keys === 'object' && Object.keys(keys).length) return keys;

  const qb = await fbGet(`qbank/${group}`).catch(() => null);
  if (qb && qb.questions) {
    const arr = Array.isArray(qb.questions) ? qb.questions : Object.values(qb.questions);
    const map = {};
    arr.forEach(q => {
      if (!q) return;
      map[String(q.id)] = {
        type: q.type,
        points: Number(q.points) || 0,
        isLiet: !!q.isLiet,
        ...(q.type === 'MCQ' ? { correct: q.correct || '' } : {})
      };
    });
    return map;
  }
  return null;
}

const VALID_GROUP = g => g === 'bdcs' || g === 'others';
const VALID_MONTH = m => typeof m === 'string' && /^\d{4}-\d{2}$/.test(m);
const VALID_SAFE  = s => typeof s === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(s);

function fbPost(path, payload) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const url = new URL(`${FIREBASE_DB_URL}/${path}.json`);
    const req = https.request({
      hostname: url.hostname,
      path: url.pathname + url.search,
      method: 'POST',
      timeout: 8000,
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
    }, res => {
      let raw = '';
      res.on('data', c => { raw += c; });
      res.on('end', () => {
        if (res.statusCode >= 400) return reject(new Error(`Firebase HTTP ${res.statusCode}`));
        try { resolve(JSON.parse(raw)); } catch(e) { resolve({}); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('Firebase timeout')));
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

function getClientIP(req) {
  const xff = req.headers['x-forwarded-for'];
  let ip = xff ? String(xff).split(',')[0].trim() : (req.headers['x-real-ip'] || req.socket?.remoteAddress || '');
  ip = String(ip).replace(/^::ffff:/, '').trim();
  return ip || 'unknown';
}

function lookupGeoIP(ip) {
  return new Promise(resolve => {
    if (!ip || ip === 'unknown' || ip === '127.0.0.1' || ip === '::1' || /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)) {
      return resolve({ city: 'Local / Private', region: '', country: 'Local', isp: 'Local Network' });
    }
    const req = http.get(`http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,country,regionName,city,isp,org`, { timeout: 4000 }, res => {
      let raw = '';
      res.on('data', c => { raw += c; });
      res.on('end', () => {
        try {
          const d = JSON.parse(raw);
          if (d.status === 'success') {
            return resolve({
              city: d.city || '',
              region: d.regionName || '',
              country: d.country || '',
              isp: d.isp || d.org || ''
            });
          }
        } catch(e) {}
        resolve({ city: '', region: '', country: '', isp: '' });
      });
    });
    req.on('timeout', () => { req.destroy(); resolve({ city: '', region: '', country: '', isp: '' }); });
    req.on('error', () => resolve({ city: '', region: '', country: '', isp: '' }));
  });
}

const server = http.createServer(async (req, res) => {
  // CORS preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    res.end();
    return;
  }

  const url = req.url.split('?')[0];

  // ===== Grade module quiz =====
  if (req.method === 'POST' && url === '/api/grade/module') {
    let body;
    try { body = await readBody(req); } catch(e) { sendJSON(res, 400, { error: 'bad request' }); return; }

    const { moduleId, answers } = body;
    const keys = MODULE_KEYS[moduleId];
    if (!keys) { sendJSON(res, 400, { error: 'unknown module' }); return; }
    if (!Array.isArray(answers) || answers.length !== keys.length) {
      sendJSON(res, 400, { error: 'answer count mismatch' });
      return;
    }

    const correct = keys.map((k, i) => answers[i] === k);
    const correctCount = correct.filter(Boolean).length;
    const score = Math.round((correctCount / keys.length) * 100);

    sendJSON(res, 200, {
      correct,
      correctAnswers: keys,
      correctCount,
      total: keys.length,
      score,
      pass: score >= 60
    });
    return;
  }

  // ===== Grade final exam =====
  if (req.method === 'POST' && url === '/api/grade/exam') {
    let body;
    try { body = await readBody(req); } catch(e) { sendJSON(res, 400, { error: 'bad request' }); return; }

    const { questionIndices, answers, attemptNumber } = body;
    if (!Array.isArray(questionIndices) || !Array.isArray(answers) || questionIndices.length !== answers.length) {
      sendJSON(res, 400, { error: 'invalid payload' });
      return;
    }

    const correct = questionIndices.map((qi, i) => {
      if (qi < 0 || qi >= EXAM_KEYS.length) return false;
      return answers[i] === EXAM_KEYS[qi];
    });
    const correctCount = correct.filter(Boolean).length;
    const score = answers.length ? Math.round((correctCount / answers.length) * 100) : 0;
    const passThreshold = (attemptNumber || 1) === 1 ? 60 : 80;
    const passed = score >= passThreshold;

    sendJSON(res, 200, {
      correct,
      correctAnswers: questionIndices.map(qi => EXAM_KEYS[qi] ?? -1),
      correctCount,
      total: answers.length,
      score,
      passThreshold,
      passed
    });
    return;
  }

  // ===== Grade monthly test MCQ (server-side, never exposes correct letters) =====
  if (req.method === 'POST' && url === '/api/grade/monthly') {
    let body;
    try { body = await readBody(req); } catch(e) { sendJSON(res, 400, { error: 'bad request' }); return; }

    const { group, month, answers, questionIds } = body;
    if (!VALID_GROUP(group) || !VALID_MONTH(month) || !answers || typeof answers !== 'object' || !Array.isArray(questionIds)) {
      sendJSON(res, 400, { error: 'invalid payload' });
      return;
    }

    let keysMap;
    try {
      keysMap = await fetchMonthlyKeys(group, month);
    } catch(e) {
      sendJSON(res, 502, { error: 'could not fetch answer keys' });
      return;
    }
    if (!keysMap) {
      sendJSON(res, 404, { error: 'answer keys not found for this month/group' });
      return;
    }

    let mcqScore = 0;
    let lietWrong = 0;
    const mcqResults = {};

    questionIds.forEach(rawId => {
      const qid = String(rawId);
      const k = keysMap[qid];
      if (!k || k.type !== 'MCQ') return;
      const ans = answers[qid] ? String(answers[qid]).toUpperCase().trim().charAt(0) : null;
      const expected = k.correct ? String(k.correct).toUpperCase().trim().charAt(0) : '';
      const isCorrect = !!(ans && expected && ans === expected);
      mcqResults[qid] = { ans, correct: isCorrect };
      if (isCorrect) mcqScore += Number(k.points) || 0;
      else if (k.isLiet) lietWrong++;
    });

    sendJSON(res, 200, {
      mcqScore,
      lietWrong,
      mcqResults,
      gradedByServer: true
    });
    return;
  }

  // ===== Reveal monthly test correct answers ONLY after effective deadline =====
  if (req.method === 'POST' && url === '/api/monthly/reveal') {
    let body;
    try { body = await readBody(req); } catch(e) { sendJSON(res, 400, { error: 'bad request' }); return; }

    const { group, month, username, suppId } = body;
    if (!VALID_GROUP(group) || !VALID_MONTH(month)) {
      sendJSON(res, 400, { error: 'invalid payload' });
      return;
    }

    try {
      const isBDCS = group === 'bdcs';
      let deadline = null;

      if (suppId && VALID_SAFE(suppId)) {
        const supp = await fbGet(`supp_schedules/${suppId}`).catch(() => null);
        if (supp) deadline = isBDCS ? supp.deadlineBDCS : supp.deadlineOthers;
        if (username && VALID_SAFE(username)) {
          const srs = await fbGet(`supp_reschedule/${username}/${suppId}`).catch(() => null);
          if (srs && srs.status === 'approved' && srs.rsDeadline) deadline = srs.rsDeadline;
        }
      } else {
        const cfg = await fbGet(`monthly_config/${month}`).catch(() => null);
        if (cfg) deadline = isBDCS ? cfg.deadlineBDCS : cfg.deadlineOthers;
        if (username && VALID_SAFE(username)) {
          const rs = await fbGet(`reschedule/${username}/${month}`).catch(() => null);
          if (rs && rs.status === 'approved' && rs.rsDeadline) deadline = rs.rsDeadline;
        }
      }

      const deadlinePassed = !deadline || Date.now() > new Date(deadline).getTime();
      if (!deadlinePassed) {
        sendJSON(res, 200, { allowed: false, deadline });
        return;
      }

      const keysMap = await fetchMonthlyKeys(group, month);
      const correctAnswers = {};
      if (keysMap) {
        Object.entries(keysMap).forEach(([qid, k]) => {
          if (k && k.type === 'MCQ' && k.correct) correctAnswers[qid] = k.correct;
        });
      }
      sendJSON(res, 200, { allowed: true, correctAnswers });
    } catch(e) {
      sendJSON(res, 502, { error: 'reveal failed' });
    }
    return;
  }

  // ===== Record login / access IP & GeoIP audit log =====
  if (req.method === 'POST' && url === '/api/audit/login') {
    let body;
    try { body = await readBody(req); } catch(e) { sendJSON(res, 400, { error: 'bad request' }); return; }

    const { username, role, page, userAgent } = body;
    if (!VALID_SAFE(username)) { sendJSON(res, 400, { error: 'invalid username' }); return; }

    const ip  = getClientIP(req);
    const geo = await lookupGeoIP(ip);
    const entry = {
      ip,
      city:      geo.city || '',
      region:    geo.region || '',
      country:   geo.country || '',
      isp:       geo.isp || '',
      role:      String(role || 'trainee').slice(0, 32),
      page:      String(page || 'login').slice(0, 64),
      userAgent: String(userAgent || req.headers['user-agent'] || '').slice(0, 240),
      timestamp: new Date().toISOString()
    };

    try {
      await fbPost(`login_logs/${username}`, entry);
    } catch(e) {
      // Non-fatal: still return entry
    }
    sendJSON(res, 200, { ok: true, entry });
    return;
  }

  sendJSON(res, 404, { error: 'not found' });
});

server.listen(3001, () => console.log('[WMT Grader] Running on port 3001'));
