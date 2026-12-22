#!/usr/bin/env python3
"""WMT Training Portal — Server-side Quiz, Exam & Monthly Test Grader (port 3001)"""
import json
import re
import time
import urllib.request
import http.server
import socketserver
from datetime import datetime, timezone

FIREBASE_DB_URL = 'https://wmt-training-portal-default-rtdb.asia-southeast1.firebasedatabase.app'

MODULE_KEYS = {
    0: [0, 0, 0, 0, 0, 0, 0, 0],
    1: [0, 3, 0, 0, 1, 1, 3],
    2: [1, 2, 2, 2, 1],
    3: [2, 2, 1, 1, 0],
    4: [2, 2, 1, 2, 3],
    5: [0, 1, 2, 3, 2, 0, 2],
    6: [2, 2, 1, 2],
    7: [2, 0, 1, 2, 2]
}

EXAM_KEYS = [
    1,2,2,2,2,1,1,3,  # Q0-7:  About WMT
    1,3,1,3,3,2,2,1,  # Q8-15: Module 1 part A
    2,3,2,1,1,0,1,2,  # Q16-23: Module 1 part B
    2,1,2,2,0,1,0,2,  # Q24-31: Module 2 + 3
    2,1,1,2,1,2,1,0,  # Q32-39: Module 3 + 4
    1,1,3,1,2,2,2,3,  # Q40-47: Module 4 + 5
    2,1,2,3,2,2,2,2,  # Q48-55: Module 5 + 6
    0,1,1,2,2,2,2,0,  # Q56-63: Module 6 + 7
    1,1,2,2           # Q64-67: Module 7
]

CORS_HEADERS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json'
}

MONTH_RE = re.compile(r'^\d{4}-\d{2}$')
SAFE_RE  = re.compile(r'^[a-zA-Z0-9_-]{1,64}$')


def fb_get(path):
    url = f'{FIREBASE_DB_URL}/{path}.json'
    req = urllib.request.Request(url, headers={'User-Agent': 'WMT-Grader/1.0'})
    with urllib.request.urlopen(req, timeout=8) as resp:
        return json.loads(resp.read().decode('utf-8'))


def fetch_monthly_keys(group, month):
    try:
        keys = fb_get(f'gentest_keys/{group}/{month}')
        if isinstance(keys, dict) and keys:
            return keys
    except Exception:
        pass
    try:
        qb = fb_get(f'qbank/{group}')
        if isinstance(qb, dict) and qb.get('questions'):
            qs = qb['questions']
            if isinstance(qs, dict):
                qs = list(qs.values())
            result = {}
            for q in qs:
                if not isinstance(q, dict):
                    continue
                entry = {
                    'type': q.get('type'),
                    'points': float(q.get('points') or 0),
                    'isLiet': bool(q.get('isLiet')),
                }
                if q.get('type') == 'MCQ':
                    entry['correct'] = q.get('correct') or ''
                result[str(q.get('id'))] = entry
            return result
    except Exception:
        pass
    return None


def fb_post(path, payload):
    url = f'{FIREBASE_DB_URL}/{path}.json'
    data = json.dumps(payload).encode('utf-8')
    req = urllib.request.Request(url, data=data, method='POST',
                                 headers={'Content-Type': 'application/json', 'User-Agent': 'WMT-Grader/1.0'})
    with urllib.request.urlopen(req, timeout=8) as resp:
        return json.loads(resp.read().decode('utf-8'))


def lookup_geoip(ip):
    if not ip or ip in ('unknown', '127.0.0.1', '::1') or ip.startswith(('10.', '192.168.', '172.16.', '172.17.', '172.18.', '172.19.', '172.2', '172.30.', '172.31.')):
        return {'city': 'Local / Private', 'region': '', 'country': 'Local', 'isp': 'Local Network'}
    try:
        url = f'http://ip-api.com/json/{ip}?fields=status,country,regionName,city,isp,org'
        with urllib.request.urlopen(url, timeout=4) as resp:
            d = json.loads(resp.read().decode('utf-8'))
            if d.get('status') == 'success':
                return {
                    'city': d.get('city') or '',
                    'region': d.get('regionName') or '',
                    'country': d.get('country') or '',
                    'isp': d.get('isp') or d.get('org') or ''
                }
    except Exception:
        pass
    return {'city': '', 'region': '', 'country': '', 'isp': ''}


def parse_iso_ts(iso_str):
    if not iso_str:
        return None
    s = str(iso_str).replace('Z', '+00:00')
    try:
        dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.timestamp()
    except Exception:
        return None


class GraderHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass  # silence access log

    def send_json(self, status, data):
        body = json.dumps(data).encode()
        self.send_response(status)
        for k, v in CORS_HEADERS.items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        for k, v in CORS_HEADERS.items():
            self.send_header(k, v)
        self.end_headers()

    def do_POST(self):
        path = self.path.split('?')[0]
        try:
            length = int(self.headers.get('Content-Length', 0))
            if length > 200000:
                self.send_json(413, {'error': 'payload too large'})
                return
            body = json.loads(self.rfile.read(length))
        except Exception:
            self.send_json(400, {'error': 'bad request'})
            return

        if path == '/api/grade/module':
            mid = body.get('moduleId')
            answers = body.get('answers', [])
            keys = MODULE_KEYS.get(mid)
            if not keys:
                self.send_json(400, {'error': 'unknown module'})
                return
            if len(answers) != len(keys):
                self.send_json(400, {'error': 'answer count mismatch'})
                return
            correct = [a == k for a, k in zip(answers, keys)]
            correct_count = sum(correct)
            total = len(keys)
            score = round(correct_count / total * 100)
            self.send_json(200, {
                'correct': correct,
                'correctAnswers': keys,
                'correctCount': correct_count,
                'total': total,
                'score': score,
                'pass': score >= 60
            })

        elif path == '/api/grade/exam':
            q_indices = body.get('questionIndices', [])
            answers = body.get('answers', [])
            attempt = body.get('attemptNumber', 1)
            if len(q_indices) != len(answers):
                self.send_json(400, {'error': 'invalid payload'})
                return
            correct_ans = [EXAM_KEYS[i] if 0 <= i < len(EXAM_KEYS) else -1 for i in q_indices]
            correct = [a == k for a, k in zip(answers, correct_ans)]
            correct_count = sum(correct)
            total = len(answers)
            score = round(correct_count / total * 100) if total else 0
            pass_threshold = 60 if attempt == 1 else 80
            self.send_json(200, {
                'correct': correct,
                'correctAnswers': correct_ans,
                'correctCount': correct_count,
                'total': total,
                'score': score,
                'passThreshold': pass_threshold,
                'passed': score >= pass_threshold
            })

        elif path == '/api/grade/monthly':
            group = body.get('group')
            month = body.get('month')
            answers = body.get('answers')
            q_ids = body.get('questionIds')
            if group not in ('bdcs', 'others') or not isinstance(month, str) or not MONTH_RE.match(month) \
               or not isinstance(answers, dict) or not isinstance(q_ids, list):
                self.send_json(400, {'error': 'invalid payload'})
                return
            keys_map = fetch_monthly_keys(group, month)
            if not keys_map:
                self.send_json(404, {'error': 'answer keys not found'})
                return
            mcq_score = 0
            liet_wrong = 0
            mcq_results = {}
            for raw_id in q_ids:
                qid = str(raw_id)
                k = keys_map.get(qid)
                if not k or k.get('type') != 'MCQ':
                    continue
                raw_ans = answers.get(qid)
                ans = str(raw_ans).strip().upper()[:1] if raw_ans else None
                expected = str(k.get('correct') or '').strip().upper()[:1]
                is_corr = bool(ans and expected and ans == expected)
                mcq_results[qid] = {'ans': ans, 'correct': is_corr}
                if is_corr:
                    pts = float(k.get('points') or 0)
                    mcq_score += int(pts) if pts.is_integer() else pts
                elif k.get('isLiet'):
                    liet_wrong += 1
            if isinstance(mcq_score, float) and mcq_score.is_integer():
                mcq_score = int(mcq_score)
            self.send_json(200, {
                'mcqScore': mcq_score,
                'lietWrong': liet_wrong,
                'mcqResults': mcq_results,
                'gradedByServer': True
            })

        elif path == '/api/monthly/reveal':
            group = body.get('group')
            month = body.get('month')
            username = body.get('username') or ''
            supp_id = body.get('suppId') or ''
            if group not in ('bdcs', 'others') or not isinstance(month, str) or not MONTH_RE.match(month):
                self.send_json(400, {'error': 'invalid payload'})
                return
            is_bdcs = (group == 'bdcs')
            deadline = None
            try:
                if supp_id and SAFE_RE.match(supp_id):
                    supp = fb_get(f'supp_schedules/{supp_id}')
                    if isinstance(supp, dict):
                        deadline = supp.get('deadlineBDCS' if is_bdcs else 'deadlineOthers')
                    if username and SAFE_RE.match(username):
                        srs = fb_get(f'supp_reschedule/{username}/{supp_id}')
                        if isinstance(srs, dict) and srs.get('status') == 'approved' and srs.get('rsDeadline'):
                            deadline = srs['rsDeadline']
                else:
                    cfg = fb_get(f'monthly_config/{month}')
                    if isinstance(cfg, dict):
                        deadline = cfg.get('deadlineBDCS' if is_bdcs else 'deadlineOthers')
                    if username and SAFE_RE.match(username):
                        rs = fb_get(f'reschedule/{username}/{month}')
                        if isinstance(rs, dict) and rs.get('status') == 'approved' and rs.get('rsDeadline'):
                            deadline = rs['rsDeadline']
            except Exception:
                pass
            dl_ts = parse_iso_ts(deadline)
            # Deadline must be explicitly set and already passed before revealing answers.
            # If deadline is unknown (None), deny to prevent premature exposure.
            if dl_ts is None or time.time() <= dl_ts:
                self.send_json(200, {'allowed': False, 'deadline': deadline})
                return
            keys_map = fetch_monthly_keys(group, month) or {}
            correct_answers = {
                qid: k['correct']
                for qid, k in keys_map.items()
                if isinstance(k, dict) and k.get('type') == 'MCQ' and k.get('correct')
            }
            self.send_json(200, {'allowed': True, 'correctAnswers': correct_answers})

        elif path == '/api/audit/login':
            username = body.get('username') or ''
            if not isinstance(username, str) or not SAFE_RE.match(username):
                self.send_json(400, {'error': 'invalid username'})
                return
            xff = self.headers.get('X-Forwarded-For') or ''
            ip = xff.split(',')[0].strip() if xff else (self.headers.get('X-Real-IP') or self.client_address[0] or '')
            ip = ip.replace('::ffff:', '').strip() or 'unknown'
            geo = lookup_geoip(ip)
            entry = {
                'ip': ip,
                'city': geo.get('city', ''),
                'region': geo.get('region', ''),
                'country': geo.get('country', ''),
                'isp': geo.get('isp', ''),
                'role': str(body.get('role') or 'trainee')[:32],
                'page': str(body.get('page') or 'login')[:64],
                'userAgent': str(body.get('userAgent') or self.headers.get('User-Agent') or '')[:240],
                'timestamp': datetime.now(timezone.utc).isoformat().replace('+00:00', 'Z')
            }
            try:
                fb_post(f'login_logs/{username}', entry)
            except Exception:
                pass
            self.send_json(200, {'ok': True, 'entry': entry})

        else:
            self.send_json(404, {'error': 'not found'})


PORT = 3001
with socketserver.TCPServer(('', PORT), GraderHandler) as httpd:
    httpd.allow_reuse_address = True
    print(f'[WMT Grader] Listening on port {PORT}')
    httpd.serve_forever()
