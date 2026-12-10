(function () {
  'use strict';

  const meta = document.querySelector('meta[name="practice-cloud-api"]');
  const configured = meta && meta.content.trim();
  const SELECTION = 'python-practice-cloud-slot';
  const LOCAL_ONLY = 'python-practice-cloud-local-only';
  const SLOT = /^[0-9]{2}$/;
  const PROGRESS = 'python-final-practice-v3';
  const MAX_NICKNAME = 20;
  let api = '';

  if (configured) {
    try {
      const url = new URL(configured, location.href);
      if (url.protocol === 'https:' || /^(localhost|127\.0\.0\.1)$/.test(url.hostname)) {
        api = url.href.replace(/\/+$/, '');
      }
    } catch {}
  }

  function load(key, store = localStorage) {
    try { return store.getItem(key); } catch { return null; }
  }

  function store(key, val, target = localStorage) {
    try { target.setItem(key, val); return true; } catch { return false; }
  }

  const savedSlot = api && load(SELECTION);
  const slot = SLOT.test(savedSlot || '') ? savedSlot : null;
  const recordKey = (number) => 'python-practice-cloud:' + number;
  const progressKey = (number) => PROGRESS + ':' + number;

  function blankRecord() {
    return { revision: null, nickname: '', syncedAt: null, pending: {}, dirty: false, sequence: 0, request: null };
  }

  function readRecord(number) {
    try {
      const value = JSON.parse(load(recordKey(number)) || 'null');
      return value ? Object.assign(blankRecord(), value) : blankRecord();
    } catch { return blankRecord(); }
  }

  let info = slot ? readRecord(slot) : blankRecord();
  let inFlight = null;
  let timer = null;
  let following = false;
  let conflict = null;
  let lastError = '';
  let foreground = false;
  let statusButton;
  let syncButton;
  const stateDelay = 30_000;

  function putRecord(number, record) {
    if (!store(recordKey(number), JSON.stringify(record))) {
      throw new Error('浏览器无法保存同步记录。请先导出本机备份。');
    }
  }

  function remember() {
    try { putRecord(slot, info); }
    catch (err) { lastError = err.message; }
  }

  async function request(path, opts = {}) {
    const result = await fetch(api + '/api/' + path, {
      method: opts.method || 'GET',
      headers: opts.body ? { 'Content-Type': 'application/json' } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(15000)
    });
    const data = await result.json().catch(() => ({}));
    if (opts.empty && result.status === 404 && data.code === 'empty') return null;
    if (!result.ok) {
      throw Object.assign(new Error(data.message || '暂时无法同步，请稍后再试。'), {
        status: result.status,
        archive: data.archive
      });
    }
    return data;
  }

  function renderStatus() {
    if (!statusButton) return;
    const stateLabel = conflict ? '有冲突' : inFlight ? '同步中' : info.dirty ? '待同步' : '已同步';
    const isPreview = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
    statusButton.textContent = (isPreview ? '本地预览 · ' : '') + (slot ? '存档 ' + slot + ' · ' + stateLabel : '输入编号');
    syncButton.hidden = !slot;
    syncButton.disabled = Boolean(inFlight);
    document.getElementById('cloud-sync-message').textContent = lastError;
  }

  function ensureDirty() {
    info.dirty = true;
    info.sequence++;
    remember();
  }

  function schedule() {
    if (!slot || conflict || timer || inFlight || !navigator.onLine) return;
    timer = setTimeout(() => { timer = null; sync(); }, stateDelay);
  }

  function onSave() {
    if (!slot) return;
    ensureDirty();
    renderStatus();
    schedule();
  }

  function completed(session) {
    if (!slot) return;
    if (session.mode === 'chapter') {
      const set = Number(session.ids[0]?.split('-')[0]);
      if (session.ids.length === 50 && Object.keys(session.answers).length === 50) {
        info.pending[set] = { set, roundId: crypto.randomUUID(), answers: { ...session.answers } };
      }
    }
    ensureDirty();
    sync();
  }

  function archivedResults(progress) {
    const results = [];
    for (let set = 1; set <= chapters.length; set++) {
      const session = progress.sessions?.['chapter:' + set];
      const ids = session?.ids;
      if (session?.mode === 'chapter' && ids?.length === 50 && new Set(ids).size === 50 && Object.keys(session.answers || {}).length === 50 &&
          ids.every((id) => byId[id]?.set === set && /^[ABCD]$/.test(session.answers[id] || ''))) {
        results.push({ set, roundId: crypto.randomUUID(), answers: { ...session.answers } });
      }
    }
    return results;
  }

  async function sync(force = false) {
    if (!slot) return false;
    if (conflict) { if (force) showConflict(); return false; }
    if (timer) { clearTimeout(timer); timer = null; }
    if (inFlight) {
      following = true;
      return inFlight;
    }
    if (!info.dirty && !force) return true;
    if (!navigator.onLine) {
      lastError = '当前离线，联网后会重试。';
      renderStatus();
      return false;
    }

    const snapshot = JSON.parse(JSON.stringify(progressSnapshot()));
    const operation = info.request || {
      sequence: info.sequence,
      data: {
        progress: snapshot, nickname: info.nickname, revision: info.revision,
        writeId: crypto.randomUUID(), completions: Object.values(info.pending),
        backfill: force ? archivedResults(snapshot) : []
      }
    };
    info.request = operation;
    remember();
    let succeeded = false;
    inFlight = (async function () {
      try {
        const updated = await request('archive/' + slot, { method: 'PUT', body: operation.data });
        info.revision = updated.revision;
        info.syncedAt = updated.updatedAt;
        for (const record of operation.data.completions) {
          if (info.pending[record.set]?.roundId === record.roundId) delete info.pending[record.set];
        }
        info.request = null;
        info.dirty = info.sequence !== operation.sequence || Object.keys(info.pending).length > 0;
        remember();
        lastError = '';
        succeeded = true;
        return true;
      } catch (err) {
        if (err.status === 409 && err.archive) {
          conflict = err.archive;
          lastError = '云端有更新，点存档编号处理冲突。';
          if (force) showConflict();
        } else if (err.status === 413 || err.status === 400) {
          info.request = null;
          lastError = err.message;
        } else {
          lastError = '同步失败，进度已留在本机。';
        }
        info.dirty = true;
        remember();
        return false;
      }
    })();
    renderStatus();
    try {
      return await inFlight;
    } finally {
      inFlight = null;
      const again = following;
      following = false;
      renderStatus();
      if (succeeded && info.dirty && again) sync();
      else if (info.dirty) schedule();
    }
  }

  function btn(label, action, primary = false) {
    const el = makeButton(label, primary ? 'btn primary' : 'btn', '', '');
    el.addEventListener('click', action);
    return el;
  }

  function note(text, className = 'modal-desc') {
    const p = document.createElement('p');
    p.className = className;
    p.textContent = text;
    return p;
  }

  function modalActions(body, buttons) {
    const row = document.createElement('div');
    row.className = 'modal-actions';
    row.append(...buttons);
    body.append(row);
  }

  function showConflict() {
    if (!conflict) return;
    const remote = conflict;
    openModal('选择要保留的 ' + slot + ' 存档', (body) => {
      const describe = (progress) => (progress.solved || []).length + ' 道已练，' + Object.keys(progress.sessions || {}).length + ' 轮练习';
      const localTime = info.localUpdatedAt ? (' · ' + new Date(info.localUpdatedAt).toLocaleString()) : '';
      body.append(note('本机：' + describe(progressSnapshot()) + localTime),
        note('云端：' + describe(remote.progress) + ' · ' + new Date(remote.updatedAt).toLocaleString()));
      const download = btn('导出本机备份', () => {
        const url = URL.createObjectURL(new Blob([encodeBackup()], { type: 'text/plain' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = 'Python刷题-' + slot + '-本机备份.txt';
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 3000);
      });
      const useRemote = btn('恢复云端版本', () => {
        adopt(slot, remote);
      });
      const useLocal = btn('使用本机版本', () => {
        info.revision = remote.revision;
        info.request = null;
        conflict = null;
        ensureDirty();
        closeModal();
        sync(true);
      }, true);
      modalActions(body, [download, useRemote, useLocal]);
    });
  }

  function recordFrom(remote) {
    return Object.assign(blankRecord(), {
      revision: remote.revision, nickname: remote.nickname, syncedAt: remote.updatedAt
    });
  }

  function activate(number) {
    if (!store(SELECTION, number)) throw new Error('当前浏览器无法记住存档编号。');
    location.reload();
  }

  function adopt(number, remote) {
    try {
      if (!store(progressKey(number), JSON.stringify(remote.progress))) {
        throw new Error('当前浏览器无法保存进度。');
      }
      putRecord(number, recordFrom(remote));
      activate(number);
    } catch (err) { showToast(err.message); }
  }

  function chooseNew(number) {
    openModal('创建存档 ' + number, (body) => {
      const hint = note('任何人输入 ' + number + ' 都能读取和覆盖这个存档，包括上传的答题记录和编程草稿。');
      body.append(hint);
      const withLocal = btn('上传本机进度', () => create(progressSnapshot()));
      const empty = btn('从空白开始', () => create({}), true);
      async function create(progress) {
        withLocal.disabled = empty.disabled = true;
        try {
          const remote = await request('archive/' + number, { method: 'PUT', body: {
            revision: null, writeId: crypto.randomUUID(), nickname: '', progress, backfill: archivedResults(progress)
          } });
          adopt(number, remote);
        } catch (err) {
          hint.textContent = err.status === 409 ? '此编号刚被创建，请返回后重新打开。' : err.message;
          withLocal.disabled = empty.disabled = false;
        }
      }
      modalActions(body, [withLocal, empty]);
    });
  }

  function selectSlot() {
    if (conflict) { showConflict(); return; }
    openModal(slot ? '切换存档' : '输入存档编号', (body) => {
      body.append(note('输入 00 到 99。任何人输入相同编号，都可以读取和覆盖该存档。'));
      if (slot && info.dirty) body.append(note('当前编号有待同步进度，会保留在本机。'));
      const form = document.createElement('form');
      const input = document.createElement('input');
      input.className = 'search-input';
      input.inputMode = 'numeric';
      input.maxLength = 2;
      input.required = true;
      input.pattern = '[0-9]{2}';
      input.placeholder = '例如 06';
      input.setAttribute('aria-label', '两位存档编号');
      const result = note('');
      result.setAttribute('role', 'status');
      const submit = makeButton('打开存档', 'btn primary', '', '');
      submit.type = 'submit';
      form.append(input, result);
      modalActions(form, [submit]);
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const number = input.value.trim();
        if (!SLOT.test(number)) return;
        if (number === slot) { closeModal(); return; }
        submit.disabled = true;
        try {
          if (slot && info.dirty) await sync();
          const remote = await request('archive/' + number, { empty: true });
          if (!form.isConnected) return;
          const local = readRecord(number);
          if (local.dirty && load(progressKey(number))) {
            activate(number);
          } else if (remote) {
            adopt(number, remote);
          } else {
            chooseNew(number);
          }
        } catch (err) {
          result.textContent = err.name === 'TimeoutError' ? '网络连接超时，请重试。' : err.message;
          submit.disabled = false;
        }
      });
      body.append(form);
      if (!slot) modalActions(body, [btn('先在本机练习', () => {
        store(LOCAL_ONLY, '1', sessionStorage);
        closeModal();
      })]);
    });
  }

  function changeNickname() {
    if (!slot) { selectSlot(); return; }
    openModal('排行榜昵称', (body) => {
      const input = document.createElement('input');
      input.className = 'search-input';
      input.maxLength = MAX_NICKNAME;
      input.value = info.nickname;
      input.setAttribute('aria-label', '排行榜昵称');
      body.append(note('任何人都能查看榜单。留空时显示「存档 ' + slot + '」。'), input);
      modalActions(body, [btn('保存昵称', () => {
        info.nickname = input.value.trim();
        ensureDirty();
        closeModal();
        sync(true);
      }, true)]);
    });
  }

  async function leaderboard() {
    openModal('题集正确率排行榜', async (body) => {
      const label = document.createElement('label');
      label.textContent = '选择题集 ';
      const menu = document.createElement('select');
      menu.className = 'search-input';
      chapters.forEach((name, index) => {
        const opt = document.createElement('option');
        opt.value = String(index + 1);
        opt.textContent = '题集 ' + (index + 1) + ' · ' + name;
        menu.append(opt);
      });
      label.append(menu);
      const rows = document.createElement('div');
      rows.className = 'cloud-rank-rows';
      rows.setAttribute('aria-live', 'polite');
      rows.append(note('正在加载排行榜…'));
      body.append(label, rows);
      if (slot) modalActions(body, [btn('修改榜单昵称', changeNickname)]);
      try {
        const board = await request('leaderboard');
        function renderRanks() {
          const items = board.sets?.find((item) => item.set === Number(menu.value))?.entries || [];
          rows.replaceChildren();
          if (!items.length) {
            rows.append(note('这个题集还没有已同步的整套成绩。累计已练题数会合并多轮练习，榜单需要同一轮的 50 道作答。'));
            if (slot) {
              const result = note('');
              const submit = btn('同步已有整套作答', async () => {
                submit.disabled = true;
                const ok = await sync(true);
                if (!rows.isConnected) return;
                if (ok) {
                  result.textContent = '已检查本机作答。若保留了整套答案，榜单最多约 15 秒后显示。';
                } else {
                  result.textContent = '暂未同步成功，请检查存档状态。';
                }
                submit.disabled = false;
              });
              rows.append(submit, result);
            }
            return;
          }
          const table = document.createElement('table');
          table.className = 'ref-table';
          const header = table.createTHead().insertRow();
          for (const text of ['排名', '昵称', '答对', '正确率']) {
            const th = document.createElement('th');
            th.scope = 'col';
            th.textContent = text;
            header.append(th);
          }
          const tbody = table.createTBody();
          for (const entry of items) {
            const row = tbody.insertRow();
            [entry.rank, entry.nickname, entry.correct + '/' + entry.total,
              (entry.correct * 100 / entry.total).toLocaleString('zh-CN', { maximumFractionDigits: 1 }) + '%']
              .forEach((text) => { row.insertCell().textContent = text; });
          }
          rows.append(table);
        }
        menu.addEventListener('change', renderRanks);
        renderRanks();
      } catch {
        rows.replaceChildren(note('暂时无法加载排行榜。'), btn('重新加载', leaderboard));
      }
    });
  }

  function init() {
    if (!api) return;
    foreground = true;
    const panel = document.getElementById('cloud-panel');
    statusButton = document.getElementById('cloud-slot');
    syncButton = document.getElementById('cloud-sync');
    panel.hidden = false;
    statusButton.addEventListener('click', selectSlot);
    syncButton.addEventListener('click', () => sync(true));
    document.getElementById('cloud-rank').addEventListener('click', leaderboard);
    window.addEventListener('online', () => { if (info.dirty) sync(); });
    renderStatus();
    if (slot && info.dirty) sync();
    else if (slot) {
      request('archive/' + slot, { empty: true }).then((remote) => {
        if (!remote || remote.revision === info.revision) return;
        if (info.dirty || inFlight) {
          conflict = remote;
          lastError = '云端有更新，点存档编号处理冲突。';
          renderStatus();
        } else {
          adopt(slot, remote);
        }
      }).catch(() => {});
    } else if (!load(LOCAL_ONLY, sessionStorage)) selectSlot();
  }

  window.PracticeCloud = {
    storageKey: slot ? progressKey(slot) : null,
    onSave() {
      if (!foreground) return;
      info.localUpdatedAt = Date.now();
      onSave();
    },
    completed,
    init
  };
})();
