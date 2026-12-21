// ===== SHARED MODULE LOGIC =====

// Apply saved theme immediately (before render) to prevent flash
(function(){ try { var t=localStorage.getItem('wmt_theme')||'dark'; document.documentElement.setAttribute('data-theme',t); } catch(e){} })();

function _lsSafe(key, value) {
  try { localStorage.setItem(key, value); } catch(e) {
    if (e.name === 'QuotaExceededError' || e.code === 22) {
      // Try to free space: remove old gentest and draft entries
      const rem = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k) continue;
        if (/^wmt_gentest_/.test(k) || /^wmt_test_draft_/.test(k)) rem.push(k);
      }
      rem.forEach(k => localStorage.removeItem(k));
      try { localStorage.setItem(key, value); } catch(e2) {
        console.warn('[localStorage] quota exceeded, skipping:', key);
      }
    }
  }
}

function getUsersDB() {
  let users = JSON.parse(localStorage.getItem('wmt_users_db') || 'null');
  if (!users) {
    // Only seed offline defaults when Firebase is not connected
    if (!window.FDB) {
      users = {
        admin:   { password: 'wmt2026',  role: 'admin',   createdAt: new Date().toISOString() },
        trainee: { password: 'train123', role: 'trainee', createdAt: new Date().toISOString() }
      };
      _lsSafe('wmt_users_db', JSON.stringify(users));
    } else {
      users = {};
    }
  }

  // ── Field migration: add new fields to existing accounts (local only) ───────
  const FIELD_DEFAULTS = { isLeader: false, leaderName: '', testGroup: 'auto' };
  let migrated = false;
  Object.values(users).forEach(u => {
    Object.entries(FIELD_DEFAULTS).forEach(([field, def]) => {
      if (!(field in u)) { u[field] = def; migrated = true; }
    });
  });
  if (migrated) _lsSafe('wmt_users_db', JSON.stringify(users));

  return users;
}

// ── Admin-only: patch missing fields per-user on Firebase ────────────────────
// Uses FDB.ref('users/{uname}').update({field: default}) for each user that
// is missing a field — NEVER calls set() on the entire users node, so existing
// data on Firebase is never overwritten or deleted.
function adminPushUserMigration() {
  if (!window.FDB) return;
  const FIELD_DEFAULTS = { isLeader: false, leaderName: '', testGroup: 'auto' };
  const users = JSON.parse(localStorage.getItem('wmt_users_db') || '{}');
  if (!Object.keys(users).length) return;

  Object.entries(users).forEach(([uname, u]) => {
    const patch = {};
    Object.entries(FIELD_DEFAULTS).forEach(([field, def]) => {
      if (!(field in u)) { patch[field] = def; u[field] = def; }
    });
    if (Object.keys(patch).length) {
      // update() merges — does NOT replace the whole user object
      window.FDB.ref('users/' + uname).update(patch)
        .catch(err => console.warn('[WMT] migration patch failed for', uname, err.message));
    }
  });

  // Reflect patched defaults in localStorage as well
  _lsSafe('wmt_users_db', JSON.stringify(users));
  console.info('[WMT] adminPushUserMigration: patched missing fields via per-user update().');
}

// Auth guard
(function() {
  const user = localStorage.getItem('wmt_user');
  const users = getUsersDB();
  if (!user || !users[user]) {
    window.location.href = 'index.html';
    return;
  }
  // Test Manager is strictly restricted to monthlytest.html (test setup & questions only)
  if (users[user].role === 'test_manager') {
    const page = (window.location.pathname.split('/').pop() || '').toLowerCase();
    if (page !== 'monthlytest.html') {
      window.location.replace('monthlytest.html');
    }
  }
})();

function getProgress() {
  const user = localStorage.getItem('wmt_user') || 'guest';
  return JSON.parse(localStorage.getItem('wmt_progress_' + user) || '{}');
}

function saveProgress(data) {
  const user = localStorage.getItem('wmt_user') || 'guest';
  dbWrite('wmt_progress_' + user, JSON.stringify(data));
}

function getQuizResult(username, moduleId) {
  return JSON.parse(localStorage.getItem(`wmt_quiz_${username}_m${moduleId}`) || 'null');
}
function saveQuizResult(username, moduleId, data) {
  dbWrite(`wmt_quiz_${username}_m${moduleId}`, JSON.stringify(data));
}
function resetQuizResult(username, moduleId) {
  dbRemove(`wmt_quiz_${username}_m${moduleId}`);
}

function markModuleComplete(moduleId) {
  const user   = localStorage.getItem('wmt_user') || '';
  const result = getQuizResult(user, moduleId);
  const p      = getProgress();
  const score  = result ? result.score : p[`module${moduleId}_score`];

  if (score === undefined || score === null) {
    alert('⚠️ You must complete the module quiz before marking this module as complete.');
    return;
  }
  if (score < 60) {
    alert(`⚠️ You need to score at least 60% on the quiz to complete this module.\nYour score: ${score}%\n\nPlease contact Admin web - Ralph (Training Dept) to retake the quiz.`);
    return;
  }

  p[`module${moduleId}_done`] = true;
  saveProgress(p);
  document.getElementById('markCompleteBtn').style.display = 'none';
  document.getElementById('completedCheck').style.display = 'flex';
}

function checkCompleted(moduleId) {
  const p = getProgress();
  if (p[`module${moduleId}_done`]) {
    const btn = document.getElementById('markCompleteBtn');
    const chk = document.getElementById('completedCheck');
    if (btn) btn.style.display = 'none';
    if (chk) chk.style.display = 'flex';
  }
}

function doLogout() {
  localStorage.removeItem('wmt_user');
  window.location.href = 'index.html';
}

function openProfileModal() {
  const existing = document.getElementById('profileModal');
  if (existing) { existing.classList.add('show'); return; }
  const user  = localStorage.getItem('wmt_user') || '';
  const users = getUsersDB();
  const u     = users[user] || {};
  const modal = document.createElement('div');
  modal.id        = 'profileModal';
  modal.className = 'modal-overlay show';
  modal.innerHTML = `
    <div class="modal-box" style="max-width:400px;">
      <h3>👤 My Profile</h3>
      <div class="form-group">
        <label>Username</label>
        <input type="text" value="${user}" disabled style="opacity:.45;cursor:not-allowed;">
      </div>
      <div class="form-group">
        <label>Email</label>
        <input type="email" id="pmEmail" value="${u.email||''}" placeholder="your@email.com">
      </div>
      <div class="form-group">
        <label>Full Name</label>
        <input type="text" id="pmFullName" value="${u.fullName||''}" placeholder="Your full name">
      </div>
      <div class="success-msg" id="pmSuccess" style="display:none;margin-top:6px;">✓ Saved!</div>
      <div class="modal-footer">
        <button class="btn btn-secondary" onclick="document.getElementById('profileModal').classList.remove('show')">Close</button>
        <button class="btn btn-primary"   onclick="saveProfileModal()">Save</button>
      </div>
    </div>`;
  modal.addEventListener('click', e => { if (e.target === modal) modal.classList.remove('show'); });
  document.body.appendChild(modal);
  setTimeout(() => document.getElementById('pmEmail').focus(), 100);
}

function saveProfileModal() {
  const user  = localStorage.getItem('wmt_user');
  const users = getUsersDB();
  if (!users[user]) return;
  const email    = document.getElementById('pmEmail').value.trim();
  const fullName = document.getElementById('pmFullName').value.trim();
  users[user].email    = email;
  users[user].fullName = fullName;
  // Per-user update — never overwrites other users' data
  _lsSafe('wmt_users_db', JSON.stringify(users));
  if (window.FDB) {
    window.FDB.ref('users/' + user).update({ email, fullName })
      .catch(e => console.warn('[WMT] saveProfileModal Firebase error:', e.message));
  }
  const s = document.getElementById('pmSuccess');
  s.style.display = 'block';
  setTimeout(() => { s.style.display = 'none'; }, 2000);
}

function toggleSidebar() {
  const sidebar = document.getElementById('sidebar');
  const overlay = document.getElementById('sidebarOverlay');
  sidebar.classList.toggle('open');
  overlay.classList.toggle('show');
}

function updateSidebarProgress() {
  const p = getProgress();
  for (let i = 1; i <= 9; i++) {
    const badge = document.getElementById(`badge-m${i}`);
    const navItem = document.getElementById(`nav-m${i}`);
    if (badge && p[`module${i}_done`]) {
      badge.textContent = '✓';
      badge.style.background = 'rgba(0,214,143,0.15)';
      badge.style.color = 'var(--success)';
      if (navItem) navItem.classList.add('completed');
    }
  }
  // HubSpot module
  const hsBadge = document.getElementById('badge-mHS');
  const hsNav   = document.getElementById('nav-mHS');
  if (hsBadge && p['moduleHS_done']) {
    hsBadge.textContent = '✓';
    hsBadge.style.background = 'rgba(0,214,143,0.15)';
    hsBadge.style.color = 'var(--success)';
    if (hsNav) hsNav.classList.add('completed');
  }
}

// ===== GRADING API =====
const WMT_GRADER = '';

async function gradeModule(moduleId, answers) {
  const r = await fetch(`${WMT_GRADER}/api/grade/module`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ moduleId, answers })
  });
  if (!r.ok) throw new Error('grader error ' + r.status);
  return r.json();
}

// ===== QUIZ ENGINE =====
class ModuleQuiz {
  constructor(moduleId, questions) {
    this.moduleId = moduleId;
    this.questions = questions;
    this.current = 0;
    this.answers = new Array(questions.length).fill(null);
    this._correctness = null;  // set after server grades
    this._correctAnswers = null;
    this.p = getProgress();
  }

  render() {
    const user  = localStorage.getItem('wmt_user') || '';
    const saved = getQuizResult(user, this.moduleId);
    if (saved) {
      this.answers = saved.answers;
      this._correctness = saved.correctness || null;
      this._correctAnswers = saved.correctAnswers || null;
      this.showLockedResult(saved);
      return;
    }
    const p = getProgress();
    if (p[`module${this.moduleId}_done`]) {
      this.showLockedLegacy(p[`module${this.moduleId}_score`] ?? 0);
      return;
    }
    if (p[`retake_m${this.moduleId}`]) {
      this._showRetakeContactPrompt(user);
      return;
    }
    this.renderQuestion(0);
    this.renderDots();
  }

  _showRetakeContactPrompt(user) {
    const overlay = document.createElement('div');
    overlay.id = 'retakeOverlay';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.65);z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px;box-sizing:border-box;';
    overlay.innerHTML = `
      <div style="background:var(--bg-card,#1e2535);border-radius:14px;padding:32px 28px;max-width:420px;width:100%;box-shadow:0 20px 60px rgba(0,0,0,0.5);border:1px solid rgba(100,150,255,0.2);">
        <div style="font-size:1.6rem;margin-bottom:10px;">🔄</div>
        <div style="font-weight:700;font-size:1.05rem;color:var(--text-primary,#fff);margin-bottom:8px;">Quiz Retake Approved</div>
        <div style="font-size:0.85rem;color:var(--text-muted,#aaa);margin-bottom:20px;line-height:1.5;">
          This quiz has been reset for you. Please enter the name of the person you contacted to get approval:
        </div>
        <input id="retakeContactInput" type="text" placeholder="e.g. Ralph Nguyen" autocomplete="off"
          style="width:100%;box-sizing:border-box;padding:10px 14px;border-radius:8px;border:1.5px solid var(--border,rgba(255,255,255,0.1));background:var(--bg-secondary,#151c2c);color:var(--text-primary,#fff);font-size:0.9rem;outline:none;margin-bottom:16px;">
        <button id="retakeContactBtn"
          style="width:100%;padding:11px;border-radius:8px;border:none;background:var(--primary,#2b5ce6);color:#fff;font-weight:700;font-size:0.95rem;cursor:pointer;">
          Start Retake →
        </button>
      </div>`;
    document.body.appendChild(overlay);
    const input = document.getElementById('retakeContactInput');
    const btn   = document.getElementById('retakeContactBtn');
    const submit = () => this._submitRetakeContact(user);
    btn.addEventListener('click', submit);
    input.addEventListener('keydown', e => { if (e.key === 'Enter') submit(); });
    setTimeout(() => input.focus(), 80);
  }

  _submitRetakeContact(user) {
    const input = document.getElementById('retakeContactInput');
    const name  = (input?.value || '').trim();
    if (!name) {
      if (input) {
        input.style.borderColor = 'var(--danger,#e64b4b)';
        input.placeholder = 'Please enter a contact name';
        input.focus();
      }
      return;
    }
    this._retakeContact = name;
    const p = getProgress();
    delete p[`retake_m${this.moduleId}`];
    saveProgress(p);
    document.getElementById('retakeOverlay')?.remove();
    this.renderQuestion(0);
    this.renderDots();
  }

  _lockBanner(subtitle) {
    return `<div style="background:rgba(100,150,255,0.07);border:1px solid rgba(100,150,255,0.25);border-radius:10px;padding:14px 18px;margin-bottom:20px;display:flex;align-items:center;gap:12px;">
      <span style="font-size:1.4rem;">🔒</span>
      <div>
        <div style="font-weight:700;color:#6496ff;font-size:0.9rem;">Quiz Submitted</div>
        <div style="font-size:0.78rem;color:var(--text-muted);margin-top:3px;">${subtitle}</div>
      </div>
    </div>`;
  }

  _showResult(score, correctStr) {
    const result  = document.getElementById('quizResult');
    const scoreEl = document.getElementById('quizScore');
    const dots    = document.getElementById('quizDots');
    const nav     = document.getElementById('quizNavBottom');
    if (dots) dots.innerHTML = '';
    if (nav)  nav.innerHTML  = '';
    result.classList.add('show');
    scoreEl.textContent = correctStr;
    scoreEl.className   = `result-score ${score >= 60 ? 'pass' : 'fail'}`;
    document.getElementById('quizResultMsg').textContent = score >= 60
      ? '🎉 Great job! Module marked as complete.'
      : '📚 Review the material. Contact Admin web - Ralph (Training Dept) to retake the quiz.';
  }

  showLockedResult(saved) {
    document.getElementById('quizContainer').innerHTML =
      this._lockBanner(`Submitted at: ${new Date(saved.submittedAt).toLocaleString('en-GB')} &nbsp;·&nbsp; Contact Admin web - Ralph (Training Dept) to retake this quiz.`) +
      this.buildReviewHTML();
    this._showResult(saved.score, `${saved.correct}/${saved.total} — ${saved.score}%`);
  }

  showLockedLegacy(score) {
    document.getElementById('quizContainer').innerHTML =
      this._lockBanner('Contact Admin web - Ralph (Training Dept) to retake this quiz.');
    this._showResult(score, `${score}%`);
  }

  buildReviewHTML() {
    const correctness = this._correctness;
    const correctAnswers = this._correctAnswers;
    return `<div class="review-section">
      <h3 class="review-title">📋 Answer Review</h3>
      ${this.questions.map((q, i) => {
        const userAns   = this.answers[i];
        const isCorrect = correctness ? correctness[i] : false;
        const correctIdx = correctAnswers ? correctAnswers[i] : -1;
        return `<div class="review-item ${isCorrect ? 'correct' : 'wrong'}">
          <div class="review-q">Q${i+1}. ${q.q}</div>
          <ul class="review-opts">
            ${q.opts.map((opt, oi) => {
              let cls = '';
              if (correctIdx >= 0 && oi === correctIdx) cls = 'review-correct';
              else if (oi === userAns && !isCorrect) cls = 'review-wrong';
              return `<li class="review-opt ${cls}">
                <span class="review-letter">${String.fromCharCode(65+oi)}</span>
                ${opt}${(correctIdx >= 0 && oi === correctIdx) ? ' ✓' : (oi === userAns && !isCorrect ? ' ✗' : '')}
              </li>`;
            }).join('')}
          </ul>
          ${q.explain ? `<div class="review-explain">💡 ${q.explain}</div>` : ''}
        </div>`;
      }).join('')}
    </div>`;
  }

  renderQuestion(idx) {
    this.current = idx;
    const q = this.questions[idx];
    const container = document.getElementById('quizContainer');
    const selected = this.answers[idx];

    container.innerHTML = `
      <div class="quiz-question animate-in">
        <div class="question-text">Q${idx+1}. ${q.q}</div>
        <ul class="options-list">
          ${q.opts.map((opt, oi) => {
            const cls = oi === selected ? 'selected' : '';
            return `<li class="option-item ${cls}" onclick="quiz.select(${oi})">
              <span class="option-letter">${String.fromCharCode(65+oi)}</span>
              ${opt}
            </li>`;
          }).join('')}
        </ul>
        ${selected !== null ? `<div class="feedback-box show" style="background:rgba(43,92,230,0.07);border-color:rgba(43,92,230,0.3);color:var(--text-secondary);">
          ✓ Answer selected — submit the quiz when you've answered all questions.
        </div>` : ''}
      </div>
      <div class="quiz-nav">
        <button class="btn btn-secondary" onclick="quiz.prev()" ${idx === 0 ? 'disabled' : ''}>← Prev</button>
        <span class="quiz-counter">${idx+1} / ${this.questions.length}</span>
        ${idx < this.questions.length - 1
          ? `<button class="btn btn-secondary" onclick="quiz.next()" ${selected === null ? 'disabled' : ''}>Next →</button>`
          : `<button class="btn btn-primary" id="quizSubmitBtn" onclick="quiz.submit()" ${this.answers.includes(null) ? 'disabled' : ''}>Submit Quiz</button>`
        }
      </div>`;
    this.renderDots();
  }

  select(optIdx) {
    this.answers[this.current] = optIdx;
    this.renderQuestion(this.current);
  }

  prev() { if (this.current > 0) this.renderQuestion(this.current - 1); }
  next() { if (this.current < this.questions.length - 1) this.renderQuestion(this.current + 1); }

  renderDots() {
    const dots = document.getElementById('quizDots');
    if (!dots) return;
    dots.innerHTML = this.questions.map((q, i) => {
      let cls = i === this.current ? 'current' : '';
      if (this._correctness) {
        cls = this._correctness[i] ? 'correct' : 'wrong';
      } else if (this.answers[i] !== null) {
        cls = 'answered';
      }
      return `<div class="q-dot ${cls}"></div>`;
    }).join('');
  }

  async submit() {
    const btn = document.getElementById('quizSubmitBtn');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ Grading…'; }

    let gradeResult;
    try {
      gradeResult = await gradeModule(this.moduleId, this.answers);
    } catch(e) {
      if (btn) { btn.disabled = false; btn.textContent = 'Submit Quiz'; }
      alert('⚠️ Could not reach grading server. Please check your connection and try again.');
      return;
    }

    const { correct: correctness, correctAnswers, correctCount, total, score, pass: passed } = gradeResult;
    this._correctness = correctness;
    this._correctAnswers = correctAnswers;

    const user = localStorage.getItem('wmt_user') || '';
    const _resultData = {
      submittedAt: new Date().toISOString(),
      score, correct: correctCount, total,
      answers: this.answers,
      correctness,
      correctAnswers
    };
    if (this._retakeContact) _resultData.retakeContact = this._retakeContact;
    saveQuizResult(user, this.moduleId, _resultData);

    const p = getProgress();
    p[`module${this.moduleId}_score`] = score;
    if (passed) p[`module${this.moduleId}_done`] = true;
    saveProgress(p);

    const result  = document.getElementById('quizResult');
    const scoreEl = document.getElementById('quizScore');
    result.classList.add('show');
    scoreEl.textContent = `${correctCount}/${total} — ${score}%`;
    scoreEl.className   = `result-score ${passed ? 'pass' : 'fail'}`;

    document.getElementById('quizResultMsg').textContent = passed
      ? '🎉 Great job! Module marked as complete.'
      : `⚠️ You scored ${score}%. You need at least 60% to complete this module. Contact Admin web - Ralph (Training Dept) to retake the quiz.`;

    const markBtn = document.getElementById('markCompleteBtn');
    const chk = document.getElementById('completedCheck');
    if (passed) {
      if (markBtn) markBtn.style.display = 'none';
      if (chk) chk.style.display = 'flex';
    }

    updateSidebarProgress();
    this.renderDots();
    document.getElementById('quizContainer').innerHTML = this.buildReviewHTML();
    document.getElementById('quizNavBottom').innerHTML = '';
  }
}

// ===== READING PROGRESS BAR =====
document.addEventListener('DOMContentLoaded', function() {
  if (!document.getElementById('quizContainer')) return;
  const bar = document.createElement('div');
  bar.className = 'reading-progress';
  bar.innerHTML = '<div class="reading-progress-fill" id="readingFill"></div>';
  document.body.prepend(bar);
  const fill = document.getElementById('readingFill');
  window.addEventListener('scroll', function() {
    const docH = document.documentElement.scrollHeight - window.innerHeight;
    fill.style.width = docH > 0 ? Math.min(100, (window.scrollY / docH) * 100) + '%' : '0%';
  }, { passive: true });
});

// Sidebar HTML snippet generator
function getSidebarHTML(activeModule) {
  const modules = [
    { id: 1, icon: '📦', title: 'Products',            file: 'module1.html' },
    { id: 2, icon: '📋', title: 'Trading Rules',       file: 'module2.html' },
    { id: 3, icon: '🏆', title: 'Profit & Payouts',    file: 'module3.html' },
    { id: 4, icon: '💳', title: 'Payment Methods',     file: 'module4.html' },
    { id: 5, icon: '💰', title: 'Financial Products',  file: 'module5.html' },
    { id: 6, icon: '🤝', title: 'Introducing Partner', file: 'module6.html' },
    { id: 7, icon: '⚖️', title: 'Compliance & Risk',   file: 'module7.html' },
    { id: 8, icon: '⭐', title: 'Review Policy',        file: 'module8.html' },
    { id: 9, icon: '🖥️', title: 'Platform Practice',   file: 'module9.html', bdcs: true }
  ];
  const user    = localStorage.getItem('wmt_user') || 'Trainee';
  const users   = getUsersDB();
  const udata   = users[user] || {};
  const isAdmin = udata.role === 'admin';
  const isMod   = udata.role === 'mod';
  const isTestMgr = udata.role === 'test_manager';
  const isLeader = udata.isLeader === true;

  // Pre-compute role display string to avoid IIFE inside template literal
  let userRoleDisplay;
  if (isAdmin) {
    userRoleDisplay = 'Administrator';
  } else if (isTestMgr) {
    userRoleDisplay = '📝 Test Manager';
  } else if (isMod && isLeader) {
    userRoleDisplay = '🛡️ Moderator · 🏆 Leader';
  } else if (isMod) {
    userRoleDisplay = '🛡️ Moderator';
  } else if (isLeader) {
    const dept = udata.department || '';
    userRoleDisplay = dept ? `🏆 Leader · ${dept}` : '🏆 Team Leader';
  } else {
    const dept  = udata.department || '';
    const pos   = udata.position   || '';
    const isOld = (udata.employeeType || 'new') === 'old';
    const parts = [dept, pos].filter(Boolean);
    if (!isOld) parts.push('Trainee');
    userRoleDisplay = parts.length ? parts.join(' · ') : (isOld ? 'Existed Employee' : 'Trainee');
  }

  const dept    = (udata.department || '').toLowerCase();
  const _deptBDCS = dept === 'bd' || dept === 'cs' || dept.includes('business dev') || dept.includes('customer serv') || dept.includes('sales');
  const isBDCS  = udata.testGroup === 'bdcs' ? true
                : udata.testGroup === 'others' ? false
                : _deptBDCS;

  const examData  = JSON.parse(localStorage.getItem('wmt_exam_' + user) || '{}');
  const examPassed = examData.passed || false;
  const iv        = JSON.parse(localStorage.getItem('wmt_interview_' + user) || 'null');
  const ivStatus  = !iv ? 'BOOK' : ({ pending:'⏳', confirmed:'✅', completed:'🏆', cancelled:'↺' }[iv.status] || '⏳');
  return `
    <div class="sidebar-header">
      <div class="sidebar-logo">WeMasterTrade</div>
      <div class="sidebar-subtitle">Sales Training Portal</div>
    </div>
    <div class="sidebar-user">
      <div class="user-avatar">${user[0].toUpperCase()}</div>
      <div class="user-info">
        <div class="user-name">${user}</div>
        <div class="user-role">${userRoleDisplay}</div>
      </div>
    </div>
    ${(!isAdmin && !isMod && !isTestMgr) ? `<button class="sidebar-edit-profile" onclick="openProfileModal()">✎ Edit Profile</button>` : ''}
    ${isTestMgr ? `
    <nav class="sidebar-nav">
      <div class="nav-section-title">Test Management</div>
      <a href="monthlytest.html" class="nav-item ${activeModule === 'monthlytest' ? 'active' : ''}">
        <span class="nav-icon">🗓️</span> Monthly Test
        <span class="nav-badge" style="background:rgba(167,139,250,0.18);color:#a78bfa;">MGR</span>
      </a>
    </nav>
    ` : `
    <nav class="sidebar-nav">
      <div class="nav-section-title">Training Modules</div>
      <a href="index.html" class="nav-item"><span class="nav-icon">🏠</span> Dashboard</a>
      <a href="about.html" class="nav-item ${activeModule === 'about' ? 'active' : ''}"><span class="nav-icon">🏢</span> About WMT <span style="font-size:0.6rem;font-weight:700;background:rgba(255,61,113,0.18);color:#ff6b8a;border:1px solid rgba(255,61,113,0.35);border-radius:4px;padding:1px 5px;margin-left:4px;vertical-align:middle;white-space:nowrap;">IMPORTANT</span></a>
      ${modules.filter(m => !m.bdcs || isBDCS || isAdmin || isMod).map(m => `
        <a href="${m.file}" class="nav-item ${m.id === activeModule ? 'active' : ''}" id="nav-m${m.id}">
          <span class="nav-icon">${m.icon}</span> <span>${m.title}</span>
          <span class="nav-badge" id="badge-m${m.id}">M${m.id}</span>
        </a>`).join('')}
      <a href="hubspot.html" class="nav-item ${activeModule === 'hubspot' ? 'active' : ''}" id="nav-mHS">
        <span class="nav-icon">🎓</span> <span>HubSpot Training</span>
        <span class="nav-badge" id="badge-mHS" style="background:rgba(255,122,89,0.15);color:#ff7a59;">HS</span>
      </a>
      <div class="nav-section-title">Assessment</div>
      <a href="exam.html" class="nav-item ${activeModule === 'exam' ? 'active' : ''}">
        <span class="nav-icon">📝</span> Final Exam <span class="nav-badge">EXAM</span>
      </a>
      <a href="monthlytest.html" class="nav-item ${activeModule === 'monthlytest' ? 'active' : ''}">
        <span class="nav-icon">🗓️</span> Monthly Test
        ${isMod
            ? `<span class="nav-badge" style="background:rgba(100,150,255,0.15);color:#6496ff;">MOD</span>`
            : !isAdmin && (udata.employeeType || 'new') === 'new'
              ? `<span class="nav-badge" style="background:rgba(255,61,113,0.12);color:var(--danger);">🔒</span>`
              : `<span class="nav-badge">MTH</span>`}
      </a>
      ${(!isMod && isBDCS) ? `<a href="interview.html" class="nav-item ${activeModule === 'interview' ? 'active' : ''}">
        <span class="nav-icon">🎤</span> Interview
        <span class="nav-badge" style="background:rgba(0,214,143,0.15);color:var(--success)">${ivStatus}</span>
      </a>` : ''}
      ${(!isMod && isBDCS && examPassed && iv?.status === 'completed') ? (() => {
        const ev = JSON.parse(localStorage.getItem('wmt_eval_' + user) || 'null');
        const evBadge = ev?.submittedAt
          ? `<span class="nav-badge" style="background:rgba(0,214,143,0.15);color:var(--success)">✅</span>`
          : `<span class="nav-badge" style="background:rgba(255,165,0,0.18);color:#FFA500;">!</span>`;
        return `<a href="evaluation.html" class="nav-item ${activeModule === 'evaluation' ? 'active' : ''}" ${!ev?.submittedAt ? 'style="border-left:2px solid #FFA500;"' : ''}>
          <span class="nav-icon">📋</span> Evaluation ${evBadge}
        </a>`;
      })() : ''}
      ${(isAdmin || isLeader) ? `
      <a href="leader.html" class="nav-item ${activeModule === 'leader' ? 'active' : ''}">
        <span class="nav-icon">👥</span> Member Management
        <span class="nav-badge" style="background:rgba(255,165,0,0.18);color:#ffaa33;">TEAM</span>
      </a>` : ''}
      ${isAdmin ? `
      <div class="nav-section-title">Administration</div>
      <a href="admin.html" class="nav-item ${activeModule === 'admin' ? 'active' : ''}">
        <span class="nav-icon">⚙️</span> Admin Panel
        <span class="nav-badge" style="background:rgba(255,215,0,0.2);color:var(--gold)">ADMIN</span>
      </a>
      <a href="tracker.html" class="nav-item ${activeModule === 'tracker' ? 'active' : ''}">
        <span class="nav-icon">📊</span> User Tracker
        <span class="nav-badge" style="background:rgba(100,150,255,0.15);color:#6496ff;">NEW</span>
      </a>` : ''}
      ${isMod ? `
      <div class="nav-section-title">Moderator</div>
      <a href="admin.html" class="nav-item ${activeModule === 'admin' ? 'active' : ''}">
        <span class="nav-icon">📊</span> Evaluations
        <span class="nav-badge" style="background:rgba(100,150,255,0.15);color:#6496ff;">MOD</span>
      </a>
      <a href="exam.html" class="nav-item ${activeModule === 'exam' ? 'active' : ''}">
        <span class="nav-icon">📝</span> Final Exam <span class="nav-badge" style="background:rgba(100,150,255,0.15);color:#6496ff;">VIEW</span>
      </a>
      <a href="tracker.html" class="nav-item ${activeModule === 'tracker' ? 'active' : ''}">
        <span class="nav-icon">📊</span> User Tracker
        <span class="nav-badge" style="background:rgba(100,150,255,0.15);color:#6496ff;">MOD</span>
      </a>` : ''}
      <div class="nav-section-title">Resources</div>
      <a href="https://wemastertrade-my.sharepoint.com/:w:/p/dylan_le/IQA72LO7U730TL_RuhWAAoVJAfsqcqTlV5PQ_BjJ0nGiDhI?e=2bbQVb"
         target="_blank" rel="noopener"
         class="nav-item">
        <span class="nav-icon">📄</span> <span>BD &amp; Sales Onboarding</span>
        <span class="nav-badge" style="background:rgba(43,92,230,0.15);color:#6496ff;">↗</span>
      </a>
    </nav>
    `}
    <div class="sidebar-footer">
      <button class="theme-toggle-btn" id="themeToggleBtn" onclick="toggleTheme()"></button>
      <button class="logout-btn" onclick="doLogout()">🚪 Sign Out</button>
    </div>`;
}

// ===== MODULE READING PROGRESS & SECTION NAV =====
(function initModuleProgress() {
  // Only run on module pages (they have a #quizContainer)
  if (!document.getElementById('quizContainer')) return;

  // --- 1. Reading progress bar ---
  const bar = document.createElement('div');
  bar.id = 'readingProgress';
  document.body.appendChild(bar);

  // --- 2. Section nav dots ---
  const sections = Array.from(document.querySelectorAll('.content-section, .quiz-section'));
  let dots = [];

  if (sections.length > 0) {
    const nav = document.createElement('div');
    nav.id = 'sectionNav';

    sections.forEach((sec, i) => {
      const h3 = sec.querySelector('h3');
      const rawLabel = h3 ? h3.textContent.trim() : (sec.classList.contains('quiz-section') ? '📝 Quiz' : 'Section ' + (i + 1));
      // Keep full label for tooltip (emoji + text), max 32 chars
      const label = rawLabel.length > 32 ? rawLabel.slice(0, 31) + '…' : rawLabel;

      const dot = document.createElement('div');
      dot.className = 'sec-dot';
      dot.innerHTML = `<span class="sec-dot-tip">${label}</span>`;
      dot.addEventListener('click', () => {
        const offset = 72; // top-bar height + a bit of breathing room
        const top = sec.getBoundingClientRect().top + window.pageYOffset - offset;
        window.scrollTo({ top, behavior: 'smooth' });
      });
      nav.appendChild(dot);
      dots.push(dot);
    });

    document.body.appendChild(nav);
  }

  // --- 3. Scroll handler ---
  function onScroll() {
    const scrollTop = window.pageYOffset || document.documentElement.scrollTop;
    const docHeight = document.documentElement.scrollHeight - window.innerHeight;

    // Reading bar width
    const pct = docHeight > 0 ? Math.min(100, (scrollTop / docHeight) * 100) : 0;
    bar.style.width = pct + '%';

    // Active dot
    if (dots.length === 0) return;
    let activeIdx = 0;
    sections.forEach((sec, i) => {
      if (sec.getBoundingClientRect().top <= 100) activeIdx = i;
    });
    dots.forEach((dot, i) => {
      dot.classList.toggle('active', i === activeIdx);
      // Mark sections above active as "done"
      dot.classList.toggle('done', i < activeIdx);
    });
  }

  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll(); // run once on load
})();

// ===== BACKGROUND FIREBASE SYNC =====
// Runs after the page has rendered using locally-cached data.
// On completion, refreshes the sidebar and quiz state so fresh Firebase
// data is shown without a full page reload.
window.addEventListener('load', async function() {
  if (typeof syncFromFirebase !== 'function') return;
  await syncFromFirebase();
  // Refresh sidebar
  const sb = document.getElementById('sidebar');
  if (sb && typeof getSidebarHTML === 'function') {
    // Determine active module from the existing active nav item
    const activeEl = sb.querySelector('.nav-item.active');
    // Re-render sidebar (data updated in localStorage by syncFromFirebase)
    sb.innerHTML = getSidebarHTML(
      activeEl ? (activeEl.id ? +activeEl.id.replace('nav-m','') || activeEl.id.replace('nav-','') : 0) : 0
    );
  }
  updateSidebarProgress();
  initModProposalBtn();
  if (typeof _updateThemeBtn === 'function') _updateThemeBtn();
});

// ===== MODERATOR CONTENT PROPOSAL =====
const _MOD_PAGE_MAP = {
  'module1.html': { moduleId: 1, moduleName: 'Products' },
  'module2.html': { moduleId: 2, moduleName: 'Trading Rules' },
  'module3.html': { moduleId: 3, moduleName: 'Profit & Payouts' },
  'module4.html': { moduleId: 4, moduleName: 'Payment Methods' },
  'module5.html': { moduleId: 5, moduleName: 'Financial Products' },
  'module6.html': { moduleId: 6, moduleName: 'Introducing Partner' },
  'module7.html': { moduleId: 7, moduleName: 'Compliance & Risk' },
  'module8.html': { moduleId: 8, moduleName: 'Review Policy' },
  'module9.html': { moduleId: 9, moduleName: 'Platform Practice' },
  'exam.html':    { moduleId: 0, moduleName: 'Final Exam' },
  'monthlytest.html': { moduleId: 0, moduleName: 'Monthly Test' },
  'leader.html':      { moduleId: 0, moduleName: 'Leader Dashboard' },
};

function initModProposalBtn() {
  const user  = localStorage.getItem('wmt_user') || '';
  const users = typeof getUsersDB === 'function' ? getUsersDB() : {};
  const udata = users[user] || {};
  if (udata.role !== 'mod') return; // only for moderators

  const page = window.location.pathname.split('/').pop() || window.location.pathname.split('\\').pop();
  const pageInfo = _MOD_PAGE_MAP[page];
  if (!pageInfo) return; // not a supported page

  // Create floating propose-edit button
  const fab = document.createElement('button');
  fab.id = 'modProposeFAB';
  fab.title = 'Suggest Content Edit';
  fab.innerHTML = '✏️ Submit Proposal';
  fab.style.cssText = [
    'position:fixed', 'bottom:24px', 'right:24px', 'z-index:9000',
    'background:linear-gradient(135deg,#6496ff,#4a6fe0)',
    'color:#fff', 'border:none', 'border-radius:28px',
    'padding:10px 20px', 'font-size:0.88rem', 'font-weight:700',
    'cursor:pointer', 'box-shadow:0 4px 16px rgba(100,150,255,0.45)',
    'display:flex', 'align-items:center', 'gap:6px',
    'transition:transform 0.15s,box-shadow 0.15s'
  ].join(';');
  fab.onmouseenter = () => { fab.style.transform = 'translateY(-2px)'; fab.style.boxShadow = '0 6px 20px rgba(100,150,255,0.6)'; };
  fab.onmouseleave = () => { fab.style.transform = ''; fab.style.boxShadow = '0 4px 16px rgba(100,150,255,0.45)'; };
  fab.onclick = () => openModProposalModal(pageInfo);
  document.body.appendChild(fab);
}

function openModProposalModal(pageInfo) {
  const existing = document.getElementById('modProposalModal');
  if (existing) existing.remove();

  const modal = document.createElement('div');
  modal.id = 'modProposalModal';
  modal.style.cssText = 'position:fixed;inset:0;z-index:9500;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.65);padding:16px;';
  modal.innerHTML = `
    <div style="background:#12122a;border:1px solid rgba(255,255,255,0.1);border-radius:16px;padding:28px;max-width:560px;width:100%;max-height:90vh;overflow-y:auto;box-shadow:0 16px 48px rgba(0,0,0,0.6);">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:20px;">
        <h3 style="margin:0;color:#fff;font-size:1rem;">✏️ Suggest Edit — Module ${pageInfo.moduleId || ''} ${pageInfo.moduleName}</h3>
        <button onclick="document.getElementById('modProposalModal').remove()" style="background:none;border:none;color:#888;font-size:1.3rem;cursor:pointer;padding:0 4px;">✕</button>
      </div>
      <div style="display:flex;flex-direction:column;gap:14px;">
        <div>
          <label style="display:block;font-size:0.8rem;color:#aaa;margin-bottom:5px;">Section / Item to Edit <span style="color:#ff6b6b">*</span></label>
          <input id="mpSection" placeholder="e.g. Leverage table, Zero commission callout, Quiz question #3…" style="width:100%;padding:9px 12px;background:#0a0a1a;border:1px solid #2a2a4a;border-radius:8px;color:#fff;font-size:0.88rem;box-sizing:border-box;">
        </div>
        <div>
          <label style="display:block;font-size:0.8rem;color:#aaa;margin-bottom:5px;">Current Content (original)</label>
          <textarea id="mpOriginal" rows="3" placeholder="Paste the current content to be changed (if any)…" style="width:100%;padding:9px 12px;background:#0a0a1a;border:1px solid #2a2a4a;border-radius:8px;color:#fff;font-size:0.88rem;resize:vertical;box-sizing:border-box;"></textarea>
        </div>
        <div>
          <label style="display:block;font-size:0.8rem;color:#aaa;margin-bottom:5px;">Proposed Content <span style="color:#ff6b6b">*</span></label>
          <textarea id="mpProposed" rows="4" placeholder="Enter your proposed edit…" style="width:100%;padding:9px 12px;background:#0a0a1a;border:1px solid #2a2a4a;border-radius:8px;color:#fff;font-size:0.88rem;resize:vertical;box-sizing:border-box;"></textarea>
        </div>
        <div>
          <label style="display:block;font-size:0.8rem;color:#aaa;margin-bottom:5px;">Notes / Reason</label>
          <input id="mpNote" placeholder="Reason for the proposed edit (optional)…" style="width:100%;padding:9px 12px;background:#0a0a1a;border:1px solid #2a2a4a;border-radius:8px;color:#fff;font-size:0.88rem;box-sizing:border-box;">
        </div>
        <div id="mpError" style="color:#ff6b6b;font-size:0.82rem;display:none;"></div>
        <div style="display:flex;gap:10px;margin-top:4px;">
          <button onclick="submitModProposal(${JSON.stringify(pageInfo)})" style="flex:1;padding:10px;background:linear-gradient(135deg,#6496ff,#4a6fe0);color:#fff;border:none;border-radius:8px;font-size:0.88rem;font-weight:700;cursor:pointer;">📤 Submit Proposal</button>
          <button onclick="document.getElementById('modProposalModal').remove()" style="padding:10px 18px;background:#1e1e3a;color:#aaa;border:1px solid #2a2a4a;border-radius:8px;font-size:0.88rem;cursor:pointer;">Cancel</button>
        </div>
      </div>
    </div>`;
  document.body.appendChild(modal);
  modal.addEventListener('click', e => { if (e.target === modal) modal.remove(); });
  document.getElementById('mpSection').focus();
}

function submitModProposal(pageInfo) {
  const section  = (document.getElementById('mpSection')?.value  || '').trim();
  const original = (document.getElementById('mpOriginal')?.value || '').trim();
  const proposed = (document.getElementById('mpProposed')?.value || '').trim();
  const note     = (document.getElementById('mpNote')?.value     || '').trim();
  const errEl    = document.getElementById('mpError');

  if (!section || !proposed) {
    if (errEl) { errEl.textContent = '⚠️ Please fill in the Section to Edit and Proposed Content fields.'; errEl.style.display = 'block'; }
    return;
  }

  const user = localStorage.getItem('wmt_user') || 'mod';
  const proposals = JSON.parse(localStorage.getItem('wmt_proposals') || '[]');
  const entry = {
    id:         Date.now().toString(),
    source:     'module',
    moduleId:   pageInfo.moduleId,
    moduleName: pageInfo.moduleName,
    section,
    original:   original ? { text: original } : null,
    proposed:   { text: proposed },
    note,
    proposedBy: user,
    proposedAt: new Date().toISOString(),
    status:     'pending'
  };
  proposals.push(entry);
  if (proposals.length > 200) proposals.splice(0, proposals.length - 200); // cap list size
  if (typeof dbWrite === 'function') {
    dbWrite('wmt_proposals', JSON.stringify(proposals));
  } else {
    _lsSafe('wmt_proposals', JSON.stringify(proposals));
  }

  document.getElementById('modProposalModal')?.remove();
  // Brief success toast
  const toast = document.createElement('div');
  toast.style.cssText = 'position:fixed;bottom:80px;right:24px;z-index:9600;background:#1e3a2a;border:1px solid var(--success,#4CAF50);color:#4CAF50;border-radius:10px;padding:12px 20px;font-size:0.88rem;font-weight:700;box-shadow:0 4px 16px rgba(0,0,0,0.4);';
  toast.textContent = '✅ Proposal submitted successfully!';
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 3000);
}

// ===== THEME =====
function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') || 'dark';
  const next = current === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  try { localStorage.setItem('wmt_theme', next); } catch(e) {}
  _updateThemeBtn();
}

function _updateThemeBtn() {
  const btn = document.getElementById('themeToggleBtn');
  if (!btn) return;
  const isDark = (document.documentElement.getAttribute('data-theme') || 'dark') === 'dark';
  btn.textContent = isDark ? '☀️ Light Mode' : '🌙 Dark Mode';
}

document.addEventListener('DOMContentLoaded', _updateThemeBtn);
