// ── Supabase 초기화 ──────────────────────────────────────
const { createClient } = supabase;
const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

let currentUser = null;
let currentRole = null;

// ── 유틸 ────────────────────────────────────────────────
const $ = id => document.getElementById(id);
const go = page => {
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  $(page).classList.add('active');
};

function showTab(tabName, context) {
  const panels = document.querySelectorAll(`#page-${context} .tab-panel`);
  const tabs = document.querySelectorAll(`#page-${context} .tab`);
  panels.forEach(p => p.classList.remove('active'));
  tabs.forEach(t => t.classList.remove('active'));
  const panel = $(`tab-${tabName}`);
  if (panel) panel.classList.add('active');
  tabs.forEach(t => { if (t.dataset.tab === tabName) t.classList.add('active'); });
}

function fmt(dateStr) {
  if (!dateStr) return '';
  return new Date(dateStr).toLocaleDateString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit' });
}

function toast(msg, type = 'success') {
  const el = document.createElement('div');
  el.style.cssText = `position:fixed;bottom:24px;right:24px;z-index:9999;padding:12px 20px;border-radius:8px;font-size:13px;font-family:'Noto Sans KR',sans-serif;box-shadow:0 4px 12px rgba(0,0,0,0.15);animation:slideIn .2s ease;`;
  el.style.background = type === 'success' ? '#1a1a1a' : '#c0392b';
  el.style.color = '#fff';
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3000);
}

// ── 인증 ────────────────────────────────────────────────
$('login-btn').addEventListener('click', async () => {
  const email = $('login-email').value.trim();
  const pw = $('login-pw').value;
  $('login-error').style.display = 'none';
  $('login-btn').disabled = true;
  $('login-btn').textContent = '로그인 중...';

  const { data, error } = await db.auth.signInWithPassword({ email, password: pw });
  $('login-btn').disabled = false;
  $('login-btn').textContent = '로그인';

  if (error) {
    $('login-error').style.display = 'block';
    return;
  }
  await afterLogin(data.user);
});

$('login-pw').addEventListener('keydown', e => { if (e.key === 'Enter') $('login-btn').click(); });

async function afterLogin(user) {
  currentUser = user;
  // profiles 테이블에서 role 조회
  const { data: profile } = await db.from('profiles').select('role, name').eq('id', user.id).single();
  currentRole = profile?.role || 'emp';

  if (currentRole === 'admin') {
    go('page-admin');
    setupAdminTabs();
    renderDashboard();
  } else {
    $('emp-name-display').textContent = profile?.name || user.email;
    go('page-emp');
    setupEmpTabs();
    renderSearch();
    loadAlertBadge();
  }
}

$('admin-logout').addEventListener('click', async () => { await db.auth.signOut(); go('page-login'); });
$('emp-logout').addEventListener('click', async () => { await db.auth.signOut(); go('page-login'); });

// 자동 로그인 복구
db.auth.getSession().then(async ({ data: { session } }) => {
  if (session) await afterLogin(session.user);
});

// ── 관리자 탭 설정 ──────────────────────────────────────
function setupAdminTabs() {
  document.querySelectorAll('#page-admin .tab').forEach(tab => {
    tab.addEventListener('click', () => {
      const t = tab.dataset.tab;
      showTab(t, 'admin');
      if (t === 'dashboard') renderDashboard();
      else if (t === 'blacklist') renderBlacklist();
      else if (t === 'holdings') renderHoldings();
      else if (t === 'alerts') renderAlerts();
    });
  });
}

// ── 관리자: 현황 ──────────────────────────────────────
async function renderDashboard() {
  const panel = $('tab-dashboard');
  panel.innerHTML = '<div class="loading">불러오는 중...</div>';

  const [{ count: blCount }, { data: employees }, { data: blacklist }, { data: allHoldings }] = await Promise.all([
    db.from('blacklist').select('*', { count: 'exact', head: true }),
    db.from('profiles').select('id, name, email').eq('role', 'emp'),
    db.from('blacklist').select('code'),
    db.from('holdings').select('user_id, code, profiles(name, email)')
  ]);

  const blCodes = new Set((blacklist || []).map(b => b.code));
  const riskItems = (allHoldings || []).filter(h => blCodes.has(h.code));
  const riskUsers = new Set(riskItems.map(h => h.user_id));

  panel.innerHTML = `
    <div class="stats-grid">
      <div class="stat-card"><div class="stat-label">블랙리스트 종목</div><div class="stat-value">${blCount || 0}</div></div>
      <div class="stat-card"><div class="stat-label">등록 임직원</div><div class="stat-value">${(employees || []).length}</div></div>
      <div class="stat-card"><div class="stat-label">위반 위험 임직원</div><div class="stat-value ${riskUsers.size > 0 ? 'danger' : ''}">${riskUsers.size}</div></div>
    </div>
    ${riskItems.length > 0 ? `
    <div class="card">
      <div class="card-title">주의 필요 — 블랙리스트 종목 보유 임직원</div>
      ${riskItems.map(h => `
        <div class="alert-box warn">
          <div class="alert-icon">⚠️</div>
          <div class="alert-text">
            <strong>${h.profiles?.name || '?'}</strong>(${h.profiles?.email || ''})님이 거래제한 종목 <strong>${h.code}</strong>을 보유 중입니다.
            <br><button class="btn-primary" style="margin-top:8px; height:30px; font-size:12px;" onclick="sendAlertToUser('${h.profiles?.email}', '${h.code}')">이메일 알람 발송</button>
          </div>
        </div>`).join('')}
    </div>` : `
    <div class="card">
      <div class="alert-box success">
        <div class="alert-icon">✅</div>
        <div class="alert-text">현재 블랙리스트 종목을 보유 중인 임직원이 없습니다.</div>
      </div>
    </div>`}
  `;
}

// ── 관리자: 블랙리스트 ────────────────────────────────
async function renderBlacklist() {
  const panel = $('tab-blacklist');
  panel.innerHTML = '<div class="loading">불러오는 중...</div>';

  const { data: list } = await db.from('blacklist').select('*').order('created_at', { ascending: false });

  panel.innerHTML = `
    <div class="card" style="margin-bottom:16px;">
      <div class="card-title">새 종목 추가</div>
      <div class="field-row">
        <div style="flex:1"><label class="field-label">종목명</label><input type="text" id="bl-name" class="field-input" placeholder="예: 삼성전자" /></div>
        <div style="flex:1"><label class="field-label">종목코드</label><input type="text" id="bl-code" class="field-input" placeholder="예: 005930" /></div>
        <button class="btn-primary" style="margin-top:18px;" onclick="addBlacklist()">추가</button>
      </div>
      <div id="bl-add-msg" style="margin-top:8px;"></div>
    </div>
    <div class="card">
      <div class="card-title">블랙리스트 전체 목록 (${(list || []).length}개)</div>
      <div class="row-list">
        ${(list || []).length === 0 ? '<div class="empty">등록된 종목이 없습니다.</div>' :
          (list || []).map(item => `
            <div class="row-item">
              <div class="row-main">
                <div class="row-name">${item.name}</div>
                <div class="row-sub">${item.code} · 추가일 ${fmt(item.created_at)}</div>
              </div>
              <div class="row-actions">
                <button class="btn-danger-sm" onclick="removeBlacklist('${item.id}', '${item.code}', '${item.name}')">삭제</button>
              </div>
            </div>`).join('')}
      </div>
    </div>`;
}

async function addBlacklist() {
  const name = $('bl-name').value.trim();
  const code = $('bl-code').value.trim();
  const msg = $('bl-add-msg');
  if (!name || !code) { msg.innerHTML = '<span class="error-msg">종목명과 코드를 모두 입력해 주세요.</span>'; return; }

  const { error } = await db.from('blacklist').insert({ name, code });
  if (error) { msg.innerHTML = `<span class="error-msg">오류: ${error.message}</span>`; return; }

  msg.innerHTML = '<span style="font-size:12px;color:var(--success);">✓ 추가 완료. 해당 종목 보유 임직원에게 이메일 알람을 발송합니다.</span>';
  $('bl-name').value = ''; $('bl-code').value = '';

  // 해당 종목 보유 임직원에게 이메일 알람
  await notifyHoldersOfNewBlacklist(code, name);
  setTimeout(() => renderBlacklist(), 1000);
}

async function removeBlacklist(id, code, name) {
  if (!confirm(`"${name}(${code})"을 블랙리스트에서 삭제할까요?`)) return;
  await db.from('blacklist').delete().eq('id', id);
  toast(`${name} 삭제 완료`);
  renderBlacklist();
}

// ── 관리자: 임직원 보유주식 ──────────────────────────
async function renderHoldings() {
  const panel = $('tab-holdings');
  panel.innerHTML = '<div class="loading">불러오는 중...</div>';

  const [{ data: employees }, { data: holdings }, { data: blacklist }] = await Promise.all([
    db.from('profiles').select('id, name, email').eq('role', 'emp'),
    db.from('holdings').select('user_id, name, code'),
    db.from('blacklist').select('code')
  ]);

  const blCodes = new Set((blacklist || []).map(b => b.code));
  const byUser = {};
  (holdings || []).forEach(h => {
    if (!byUser[h.user_id]) byUser[h.user_id] = [];
    byUser[h.user_id].push(h);
  });

  panel.innerHTML = (employees || []).map(emp => `
    <div class="card" style="margin-bottom:14px;">
      <div class="section-header">
        <div>
          <div class="section-title">${emp.name || emp.email}</div>
          <div style="font-size:12px;color:var(--text-secondary);">${emp.email}</div>
        </div>
        <span class="badge badge-neutral">${(byUser[emp.id] || []).length}개 보유</span>
      </div>
      <div class="row-list">
        ${(byUser[emp.id] || []).length === 0 ? '<div class="empty">등록된 보유주식 없음</div>' :
          (byUser[emp.id] || []).map(h => `
            <div class="row-item">
              <div class="row-main">
                <div class="row-name">${h.name}</div>
                <div class="row-sub">${h.code}</div>
              </div>
              ${blCodes.has(h.code) ? '<span class="badge badge-danger">거래제한!</span>' : '<span class="badge badge-success">정상</span>'}
            </div>`).join('')}
      </div>
    </div>`).join('') || '<div class="empty">등록된 임직원이 없습니다.</div>';
}

// ── 관리자: 알람 내역 ──────────────────────────────
async function renderAlerts() {
  const panel = $('tab-alerts');
  panel.innerHTML = '<div class="loading">불러오는 중...</div>';

  const { data: logs } = await db.from('alert_logs').select('*').order('created_at', { ascending: false });

  panel.innerHTML = `<div class="card">
    <div class="card-title">이메일 알람 발송 내역</div>
    <div class="row-list">
      ${(logs || []).length === 0 ? '<div class="empty">발송 내역이 없습니다.</div>' :
        (logs || []).map(log => `
          <div class="row-item">
            <div class="row-main">
              <div class="row-name">${log.to_email}</div>
              <div class="row-sub">${log.message}</div>
            </div>
            <span class="badge badge-neutral">${fmt(log.created_at)}</span>
          </div>`).join('')}
    </div>
  </div>`;
}

// ── 알람 발송 함수 ───────────────────────────────────
async function sendAlertToUser(email, code) {
  const msg = `귀하가 보유 중인 종목(${code})이 거래제한 종목으로 지정되었습니다. 즉시 컴플라이언스팀에 신고해 주세요.`;
  try {
    await db.functions.invoke('send-alert', { body: { to: email, message: msg, stock_code: code } });
    await db.from('alert_logs').insert({ to_email: email, message: msg });
    toast('이메일 알람 발송 완료');
  } catch (e) {
    toast('알람 발송 실패: ' + e.message, 'error');
  }
}

async function notifyHoldersOfNewBlacklist(code, name) {
  const { data: holders } = await db.from('holdings').select('user_id, profiles(email, name)').eq('code', code);
  if (!holders || holders.length === 0) return;
  for (const h of holders) {
    if (h.profiles?.email) await sendAlertToUser(h.profiles.email, code);
  }
}

// ── 임직원 탭 설정 ──────────────────────────────────
function setupEmpTabs() {
  document.querySelectorAll('#page-emp .tab').forEach(tab => {
    tab.addEventListener('click', () => {
      const t = tab.dataset.tab;
      showTab(t, 'emp');
      if (t === 'search') renderSearch();
      else if (t === 'my-holdings') renderMyHoldings();
      else if (t === 'my-alerts') renderMyAlerts();
    });
  });
}

// ── 임직원: 검색 ────────────────────────────────────
function renderSearch() {
  const panel = $('tab-search');
  panel.innerHTML = `
    <div class="card">
      <div class="card-title">매매 전 거래제한 종목 확인</div>
      <p style="font-size:13px;color:var(--text-secondary);margin-bottom:16px;">투자 전 반드시 아래에서 종목을 검색하여 거래 가능 여부를 확인하세요.</p>
      <div class="field-row">
        <input type="text" id="search-q" class="field-input" placeholder="종목명 또는 코드 입력 (예: 삼성전자, 005930)" />
        <button class="btn-primary" onclick="doSearch()">확인</button>
      </div>
      <div id="search-result"></div>
    </div>`;
  $('search-q').addEventListener('keydown', e => { if (e.key === 'Enter') doSearch(); });
}

async function doSearch() {
  const q = $('search-q').value.trim();
  if (!q) return;
  const result = $('search-result');
  result.innerHTML = '<div style="text-align:center;padding:16px;color:var(--text-hint);font-size:13px;">확인 중...</div>';

  const { data: found } = await db.from('blacklist')
    .select('name, code')
    .or(`name.ilike.%${q}%,code.ilike.%${q}%`)
    .limit(1)
    .maybeSingle();

  if (found) {
    result.innerHTML = `
      <div class="search-result ng">
        <div class="search-result-icon">🚫</div>
        <div class="search-result-title">거래 제한 종목</div>
        <div class="search-result-desc">${found.name}(${found.code})은 현재 매매가 금지된 종목입니다.<br>컴플라이언스팀에 문의하세요.</div>
      </div>`;
  } else {
    result.innerHTML = `
      <div class="search-result ok">
        <div class="search-result-icon">✅</div>
        <div class="search-result-title">거래 가능 종목</div>
        <div class="search-result-desc">현재 거래제한 목록에 없는 종목입니다.<br>매매 후 반드시 보유주식을 업데이트해 주세요.</div>
      </div>`;
  }
}

// ── 임직원: 내 보유주식 ────────────────────────────
async function renderMyHoldings() {
  const panel = $('tab-my-holdings');
  panel.innerHTML = '<div class="loading">불러오는 중...</div>';

  const { data: holdings } = await db.from('holdings').select('id, name, code, created_at').eq('user_id', currentUser.id).order('created_at', { ascending: false });
  const { data: blacklist } = await db.from('blacklist').select('code');
  const blCodes = new Set((blacklist || []).map(b => b.code));

  panel.innerHTML = `
    <div class="card" style="margin-bottom:16px;">
      <div class="card-title">보유주식 등록</div>
      <div class="field-row">
        <div style="flex:1"><label class="field-label">종목명</label><input type="text" id="my-name" class="field-input" placeholder="예: 삼성전자" /></div>
        <div style="flex:1"><label class="field-label">종목코드</label><input type="text" id="my-code" class="field-input" placeholder="예: 005930" /></div>
        <button class="btn-primary" style="margin-top:18px;" onclick="addMyStock()">등록</button>
      </div>
      <div id="my-add-msg" style="margin-top:8px;"></div>
    </div>
    <div class="card">
      <div class="card-title">내 보유주식 (${(holdings || []).length}개)</div>
      <div class="row-list">
        ${(holdings || []).length === 0 ? '<div class="empty">등록된 보유주식이 없습니다.</div>' :
          (holdings || []).map(h => `
            <div class="row-item">
              <div class="row-main">
                <div class="row-name">${h.name}</div>
                <div class="row-sub">${h.code} · ${fmt(h.created_at)} 등록</div>
              </div>
              <div class="row-actions">
                ${blCodes.has(h.code) ? '<span class="badge badge-danger">거래제한!</span>' : '<span class="badge badge-success">정상</span>'}
                <button class="btn-danger-sm" onclick="removeMyStock('${h.id}')">삭제</button>
              </div>
            </div>`).join('')}
      </div>
    </div>`;
}

async function addMyStock() {
  const name = $('my-name').value.trim();
  const code = $('my-code').value.trim();
  const msg = $('my-add-msg');
  if (!name || !code) { msg.innerHTML = '<span class="error-msg">종목명과 코드를 모두 입력해 주세요.</span>'; return; }

  const { error } = await db.from('holdings').insert({ user_id: currentUser.id, name, code });
  if (error) { msg.innerHTML = `<span class="error-msg">오류: ${error.message}</span>`; return; }

  msg.innerHTML = '<span style="font-size:12px;color:var(--success);">✓ 등록 완료</span>';
  $('my-name').value = ''; $('my-code').value = '';
  setTimeout(() => renderMyHoldings(), 800);
}

async function removeMyStock(id) {
  if (!confirm('보유주식을 삭제할까요?')) return;
  await db.from('holdings').delete().eq('id', id);
  renderMyHoldings();
}

// ── 임직원: 알람함 ──────────────────────────────────
async function loadAlertBadge() {
  const { count } = await db.from('alert_logs').select('*', { count: 'exact', head: true }).eq('to_email', currentUser.email).eq('read', false);
  const badge = $('alert-badge');
  if (count > 0) { badge.textContent = count; badge.style.display = 'inline-block'; }
  else badge.style.display = 'none';
}

async function renderMyAlerts() {
  const panel = $('tab-my-alerts');
  panel.innerHTML = '<div class="loading">불러오는 중...</div>';

  const { data: logs } = await db.from('alert_logs').select('*').eq('to_email', currentUser.email).order('created_at', { ascending: false });

  // 읽음 처리
  await db.from('alert_logs').update({ read: true }).eq('to_email', currentUser.email).eq('read', false);
  $('alert-badge').style.display = 'none';

  panel.innerHTML = `<div class="card">
    <div class="card-title">수신된 알람</div>
    <div class="row-list">
      ${(logs || []).length === 0 ? '<div class="empty">수신된 알람이 없습니다.</div>' :
        (logs || []).map(log => `
          <div class="alert-box warn" style="margin-bottom:10px;">
            <div class="alert-icon">📧</div>
            <div class="alert-text">
              ${log.message}
              <div style="font-size:11px;margin-top:4px;opacity:0.7;">${fmt(log.created_at)}</div>
            </div>
          </div>`).join('')}
    </div>
  </div>`;
}
