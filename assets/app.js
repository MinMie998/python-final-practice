
'use strict';

/* 防止微信内置浏览器调整字号撑破布局 */
(function lockWeChatFontScale() {
  function resetFont() {
    try {
      if (typeof WeixinJSBridge === 'object' && typeof WeixinJSBridge.invoke === 'function') {
        WeixinJSBridge.invoke('setFontSizeCallback', { fontSize: 0 });
        WeixinJSBridge.on('menu:setfont', function () {
          WeixinJSBridge.invoke('setFontSizeCallback', { fontSize: 0 });
        });
      }
    } catch (e) {}
  }
  try {
    if (typeof WeixinJSBridge === 'object' && typeof WeixinJSBridge.invoke === 'function') {
      resetFont();
    } else if (document.addEventListener) {
      document.addEventListener('WeixinJSBridgeReady', resetFont, false);
    }
  } catch (e) {}
})();

var chapters = [
  'Python 基础语法', '基本数据类型', '程序的控制结构', '函数和代码的复用',
  '组合数据类型', '文件与数据格式', 'Python 基础生态', 'Python 计算生态'
];
var modeConfig = {
  chapter: { title: '按题集刷', description: '点击下方任意题集卡片直接开刷', start: '开始练习' },
  random: { title: '随机顺序', description: '勾选出题范围，全范围打乱且每轮不重复', start: '开始随机刷' },
  exam: { title: '模拟组卷', description: '限范围随机抽题并计时，交卷后统一判分', start: '生成试卷' },
  browse: { title: '背题搜题', description: '搜索题库，或单独练习任意一题', start: '' },
  single: { title: '单题练习' },
  wrong: { title: '错题重练' },
  star: { title: '收藏练习' }
};

function $(id) { return document.getElementById(id); }
function hasOwn(obj, k) { return Object.prototype.hasOwnProperty.call(obj, k); }
function setChildren(el, nodes) {
  while (el.firstChild) el.removeChild(el.firstChild);
  for (var i = 0; i < nodes.length; i++) el.appendChild(nodes[i]);
}
function contains(arr, val) {
  for (var i = 0; i < arr.length; i++) {
    if (arr[i] === val) return true;
  }
  return false;
}
function setMembership(list, id, shouldHave) {
  var next = [];
  var found = false;
  for (var i = 0; i < list.length; i++) {
    if (list[i] === id) {
      found = true;
      if (shouldHave) next.push(id);
    } else {
      next.push(list[i]);
    }
  }
  if (shouldHave && !found) next.push(id);
  return next;
}
function makeButton(label, className, dataName, value) {
  var el = document.createElement('button');
  el.type = 'button';
  el.className = className;
  el.textContent = label;
  if (dataName) el.setAttribute('data-' + dataName, String(value));
  return el;
}

var bank = $('bank') ? JSON.parse($('bank').textContent) : window.practiceChoices;
var byId = {};
for (var bi = 0; bi < bank.length; bi++) byId[bank[bi].id] = bank[bi];

var progData = null;
var progDataPromise = null;
var progById = {};
var allProgById = {};
var mockExam = null;
var mockById = {};
var progTopicById = {};
var progIndex = JSON.parse($('prog-index').textContent);
var backupProgIds = progIndex.programming;
var backupMockIds = progIndex.mock;
var backupAllProgIds = backupProgIds.concat(backupMockIds);

function ensureProgData() {
  if (!progDataPromise) {
    var inline = $('prog-bank');
    var request = inline ? Promise.resolve().then(function () {
      return JSON.parse(inline.textContent);
    }) : fetch('data/programming.json?v=io-examples').then(function (response) {
      if (!response.ok) throw new Error('题库加载失败');
      return response.json();
    });
    progDataPromise = request.then(function (data) {
      data.questions.forEach(function (q) { progById[q.id] = allProgById[q.id] = q; });
      data.topics.forEach(function (topic) { progTopicById[topic.id] = topic; });
      mockExam = data.mockExams && data.mockExams[0] ? data.mockExams[0] : null;
      if (mockExam) {
        var fillsByMockId = {};
        data.questions.forEach(function (q) {
          if (q.fill.mockId) fillsByMockId[q.fill.mockId] = q.fill;
        });
        mockExam.questions.forEach(function (q) {
          q.fill = fillFromMockTemplate(q.starterCode, (q.fill || fillsByMockId[q.id]).slots);
          mockById[q.id] = allProgById[q.id] = q;
        });
        MOCK_TOTAL_SEC = (mockExam.durationMin || 80) * 60;
      }
      progData = data;
      return data;
    }).catch(function (err) {
      progDataPromise = null;
      throw err;
    });
  }
  return progDataPromise;
}

var STORAGE_KEY = 'python-final-practice-v3';
var LEGACY_KEYS = ['python-final-practice-v2', 'python-final-practice-v1'];
var LETTERS = ['A', 'B', 'C', 'D'];

var state = {
  active: null,
  activeKey: null,
  sessions: Object.create(null),
  lastAnswers: Object.create(null),
  wrong: [],
  stars: [],
  solved: [],
  progActive: null,
  progMastered: [],
  progReview: [],
  progErrors: {},
  progStars: [],
  mockPassed: [],
  progDrafts: {},
  progFillDrafts: {},
  prefs: {
    theme: 'light',
    shuffleOptions: false,
    autoNext: false,
    autoRemoveWrong: true
  }
};

function mcqSessionKey(sessionMode, ids) {
  if (sessionMode === 'chapter') return 'chapter:' + byId[ids[0]].set;
  if (sessionMode === 'single') return 'single:' + ids[0];
  return sessionMode;
}

function isValidSession(a) {
  if (!a || !contains(['chapter', 'single', 'random', 'exam', 'wrong', 'star'], a.mode)) return false;
  if (!Array.isArray(a.ids) || !a.ids.length || a.ids.length > bank.length) return false;
  if (!Number.isInteger(a.index) || a.index < 0 || a.index >= a.ids.length) return false;
  if (!a.answers || typeof a.answers !== 'object' || Array.isArray(a.answers) || !Array.isArray(a.flags)) return false;
  var ids = new Set(a.ids);
  if (ids.size !== a.ids.length || !a.ids.every(function (id) { return hasOwn(byId, id); })) return false;
  if (a.mode === 'single' && ids.size !== 1) return false;
  if (a.mode === 'chapter' && !a.ids.every(function (id) { return byId[id].set === byId[a.ids[0]].set; })) return false;
  if (a.pendingAnswers != null && (a.mode === 'exam' || a.finished ||
      typeof a.pendingAnswers !== 'object' || Array.isArray(a.pendingAnswers) ||
      !Object.keys(a.pendingAnswers).every(function (id) {
        return ids.has(id) && !hasOwn(a.answers, id) && contains(LETTERS, a.pendingAnswers[id]);
      }))) return false;
  return Object.keys(a.answers).every(function (id) { return ids.has(id) && contains(LETTERS, a.answers[id]); });
}

function restoreMcqProgress(data) {
  if (data.lastAnswers && typeof data.lastAnswers === 'object') {
    state.lastAnswers = Object.create(null);
    Object.keys(data.lastAnswers).forEach(function (id) {
      if (hasOwn(byId, id) && contains(LETTERS, data.lastAnswers[id])) state.lastAnswers[id] = data.lastAnswers[id];
    });
  }

  if (data.sessions && typeof data.sessions === 'object') {
    state.sessions = Object.create(null);
    Object.keys(data.sessions).forEach(function (key) {
      var item = data.sessions[key];
      if (isValidSession(item) && mcqSessionKey(item.mode, item.ids) === key) state.sessions[key] = item;
    });
    state.activeKey = hasOwn(state.sessions, data.activeKey) ? data.activeKey : null;
    state.active = state.activeKey ? state.sessions[state.activeKey] : null;
  } else if (isValidSession(data.active)) {
    var key = mcqSessionKey(data.active.mode, data.active.ids);
    state.activeKey = key;
    state.active = state.sessions[key] = data.active;
    if (data.active.mode !== 'exam' || data.active.finished) {
      Object.keys(data.active.answers).forEach(function (id) {
        state.lastAnswers[id] = data.active.answers[id];
      });
    }
  }
}

function progressSnapshot() {
  var snapshot = Object.assign({}, state);
  delete snapshot.active;
  return snapshot;
}

function isValidProgSession(p) {
  if (!p || !Array.isArray(p.ids) || !p.ids.length) return false;
  for (var i = 0; i < p.ids.length; i++) {
    if (!contains(backupAllProgIds, p.ids[i])) return false;
  }
  if (!Number.isInteger(p.index) || p.index < 0 || p.index >= p.ids.length) return false;
  return true;
}

(function loadState() {
  try {
    var raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_KEYS[0]) || localStorage.getItem(LEGACY_KEYS[1]);
    if (!raw) return;
    var data = JSON.parse(raw);
    if (Array.isArray(data.wrong)) state.wrong = data.wrong.filter(function (id) { return hasOwn(byId, id); });
    if (Array.isArray(data.stars)) state.stars = data.stars.filter(function (id) { return hasOwn(byId, id); });
    if (Array.isArray(data.solved)) state.solved = data.solved.filter(function (id) { return hasOwn(byId, id); });
    if (Array.isArray(data.progMastered)) state.progMastered = data.progMastered.filter(function (id) { return contains(backupProgIds, id); });
    if (Array.isArray(data.progReview)) state.progReview = data.progReview.filter(function (id) { return contains(backupProgIds, id); });
    if (Array.isArray(data.progStars)) state.progStars = data.progStars.filter(function (id) { return contains(backupProgIds, id); });
    if (Array.isArray(data.mockPassed)) state.mockPassed = data.mockPassed.filter(function (id) { return contains(backupMockIds, id); });
    if (data.progDrafts && typeof data.progDrafts === 'object') {
      for (var dk in data.progDrafts) {
        if (hasOwn(data.progDrafts, dk) && contains(backupAllProgIds, dk) && typeof data.progDrafts[dk] === 'string') {
          state.progDrafts[dk] = data.progDrafts[dk];
        }
      }
    }
    backupAllProgIds.forEach(function (id) {
      var entry = data.progErrors && data.progErrors[id];
      if (entry && Array.isArray(entry.slots) && entry.slots.every(Number.isInteger)) {
        var mergeIndex = mergedSlotIndex(id);
        if (mergeIndex >= 0) {
          entry.slots = Array.from(new Set(entry.slots.map(function (i) { return Math.min(i, mergeIndex); })));
        }
        state.progErrors[id] = entry;
      }
    });
    if (data.progFillDrafts && typeof data.progFillDrafts === 'object') {
      backupAllProgIds.forEach(function (id) {
        var draft = data.progFillDrafts[id];
        if (draft && Array.isArray(draft.values) && draft.values.every(function (value) { return typeof value === 'string'; })) {
          state.progFillDrafts[id] = {
            values: draft.values,
            submitted: draft.submitted === true,
            revision: draft.revision || 1,
            previous: Array.isArray(draft.previous) ? draft.previous.filter(function (value) { return typeof value === 'string'; }) : []
          };
        }
      });
    }
    if (data.prefs && typeof data.prefs === 'object') {
      if (data.prefs.theme === 'dark' || data.prefs.theme === 'light') state.prefs.theme = data.prefs.theme;
      if (typeof data.prefs.shuffleOptions === 'boolean') state.prefs.shuffleOptions = data.prefs.shuffleOptions;
      if (typeof data.prefs.autoNext === 'boolean') state.prefs.autoNext = data.prefs.autoNext;
      if (typeof data.prefs.mcqPage === 'boolean') state.prefs.mcqPage = data.prefs.mcqPage;
      if (contains(['instant', 'confirm', 'repeat'], data.prefs.mcqGrade)) state.prefs.mcqGrade = data.prefs.mcqGrade;
      if (typeof data.prefs.autoRemoveWrong === 'boolean') state.prefs.autoRemoveWrong = data.prefs.autoRemoveWrong;
    }
    restoreMcqProgress(data);
    if (isValidProgSession(data.progActive)) state.progActive = data.progActive;
  } catch (e) {
    $('store-warning').hidden = false;
  }
})();

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(progressSnapshot()));
  } catch (e) {
    $('store-warning').hidden = false;
  }
}

var currentChannel = 'mcq';
var studyKind = 'mcq'; /* 'mcq' | 'prog' */
var mode = 'chapter';
var chapterOrder = 'seq';
var progOrder = 'seq';
var scopes = {
  random: [1, 2, 3, 4, 5, 6, 7, 8],
  exam: [1, 2, 3, 4, 5, 6, 7, 8]
};
var navFilter = 'all';
var autoNextTimer = null;
var examTimerHandle = null;
var toastTimer = null;
var browseSet = 0;
var browseScope = 'all';
var browseShowAns = true;
var browseLimit = 30;
var refCat = 'all';

/* 编程做题会话内存状态 */
var progSolIndex = {};
var progPracticeMode = 'blanks';
var displayedProgId = null;
var progRunState = {}; /* key: qid -> { stdin: string, files: {}, filesInited: bool, running: bool, lastRun: null, judgeReport: null } */
var skulptShimsReady = false;
var pythonRuntimePromise = null;
var mobileNavLayout = window.matchMedia('(max-width: 1023px)');

function showToast(msg) {
  var t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { t.hidden = true; }, 1800);
}

var SVG_SUN = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>';
var SVG_MOON = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
var SVG_CHECK = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
var SVG_CROSS = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
var SVG_CHEVRON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>';

function applyTheme() {
  var dark = state.prefs.theme === 'dark';
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  $('theme-toggle').innerHTML = dark ? (SVG_SUN + '<span>浅色</span>') : (SVG_MOON + '<span>深色</span>');
}

function shuffle(items) {
  var result = items.slice();
  for (var i = result.length - 1; i > 0; i--) {
    var j = Math.floor(Math.random() * (i + 1));
    var tmp = result[i];
    result[i] = result[j];
    result[j] = tmp;
  }
  return result;
}

/* 弹窗管理 */
var mcqRunTrigger = null;

function openModal(title, bodyBuilder) {
  mcqRunTrigger = null;
  $('modal-title').textContent = title;
  var body = $('modal-body');
  setChildren(body, []);
  bodyBuilder(body);
  $('modal-backdrop').hidden = false;
}
function closeModal() {
  $('modal-backdrop').hidden = true;
  if (mcqRunTrigger && mcqRunTrigger.isConnected) mcqRunTrigger.focus({ preventScroll: true });
  mcqRunTrigger = null;
}
function askConfirm(title, desc, onConfirm) {
  openModal(title, function (body) {
    var p = document.createElement('p');
    p.className = 'modal-desc';
    p.textContent = desc;
    var actions = document.createElement('div');
    actions.className = 'modal-actions';
    var cancelBtn = makeButton('取消', 'btn sm', '', '');
    cancelBtn.addEventListener('click', closeModal);
    var okBtn = makeButton('确定', 'btn primary sm', '', '');
    okBtn.addEventListener('click', function () {
      closeModal();
      onConfirm();
    });
    actions.appendChild(cancelBtn);
    actions.appendChild(okBtn);
    body.appendChild(p);
    body.appendChild(actions);
  });
}

function makeSwitchRow(title, desc, checked, onChange) {
  var label = document.createElement('label');
  label.className = 'switch-row';
  var txt = document.createElement('div');
  txt.className = 'switch-text';
  var strong = document.createElement('strong');
  strong.textContent = title;
  var span = document.createElement('span');
  span.textContent = desc;
  txt.appendChild(strong);
  txt.appendChild(span);

  var sw = document.createElement('span');
  sw.className = 'switch';
  var input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = Boolean(checked);
  input.addEventListener('change', function () { onChange(Boolean(input.checked)); });
  var slider = document.createElement('span');
  slider.className = 'switch-slider';
  sw.appendChild(input);
  sw.appendChild(slider);

  label.appendChild(txt);
  label.appendChild(sw);
  return label;
}

var backupMcqIds = bank.map(function (q) { return q.id; });

var B64URL_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
var B64URL_REV = {};
for (var b64i = 0; b64i < B64URL_CHARS.length; b64i++) {
  B64URL_REV[B64URL_CHARS.charAt(b64i)] = b64i;
}

function writeVarint(out, n) {
  n = Math.floor(Number(n) || 0);
  if (n < 0) n = 0;
  while (n >= 128) {
    out.push((n & 127) | 128);
    n = Math.floor(n / 128);
  }
  out.push(n & 127);
}

function readVarint(bytes, cur) {
  var res = 0;
  var factor = 1;
  while (true) {
    if (cur.pos >= bytes.length) throw new Error('truncated varint');
    var b = bytes[cur.pos++];
    res += (b & 127) * factor;
    if (res > 9007199254740991) throw new Error('varint overflow');
    if ((b & 128) === 0) return res;
    factor *= 128;
  }
}

function utf8ToBytes(str) {
  var out = [];
  for (var i = 0; i < str.length; i++) {
    var c = str.charCodeAt(i);
    if (c < 0x80) {
      out.push(c);
    } else if (c < 0x800) {
      out.push(0xC0 | (c >> 6), 0x80 | (c & 0x3F));
    } else if (c >= 0xD800 && c <= 0xDBFF) {
      if (i + 1 < str.length) {
        var c2 = str.charCodeAt(i + 1);
        if (c2 >= 0xDC00 && c2 <= 0xDFFF) {
          var cp = 0x10000 + (((c - 0xD800) << 10) | (c2 - 0xDC00));
          i++;
          out.push(
            0xF0 | (cp >> 18),
            0x80 | ((cp >> 12) & 0x3F),
            0x80 | ((cp >> 6) & 0x3F),
            0x80 | (cp & 0x3F)
          );
          continue;
        }
      }
      out.push(0xEF, 0xBF, 0xBD);
    } else if (c >= 0xDC00 && c <= 0xDFFF) {
      out.push(0xEF, 0xBF, 0xBD);
    } else {
      out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 0x3F), 0x80 | (c & 0x3F));
    }
  }
  return out;
}

function bytesToUtf8(bytes, start, len) {
  var end = start + len;
  if (end > bytes.length) throw new Error('truncated utf8');
  var out = [];
  var i = start;
  while (i < end) {
    var b0 = bytes[i++];
    if (b0 < 0x80) {
      out.push(String.fromCharCode(b0));
    } else if (b0 >= 0xC2 && b0 <= 0xDF) {
      if (i >= end) throw new Error('truncated utf8');
      var b1 = bytes[i++];
      if ((b1 & 0xC0) !== 0x80) throw new Error('bad utf8');
      out.push(String.fromCharCode(((b0 & 0x1F) << 6) | (b1 & 0x3F)));
    } else if (b0 >= 0xE0 && b0 <= 0xEF) {
      if (i + 1 >= end) throw new Error('truncated utf8');
      var b1e = bytes[i++], b2e = bytes[i++];
      if ((b1e & 0xC0) !== 0x80 || (b2e & 0xC0) !== 0x80) throw new Error('bad utf8');
      var cp3 = ((b0 & 0x0F) << 12) | ((b1e & 0x3F) << 6) | (b2e & 0x3F);
      if (cp3 < 0x800 || (cp3 >= 0xD800 && cp3 <= 0xDFFF)) throw new Error('bad utf8');
      out.push(String.fromCharCode(cp3));
    } else if (b0 >= 0xF0 && b0 <= 0xF4) {
      if (i + 2 >= end) throw new Error('truncated utf8');
      var b1f = bytes[i++], b2f = bytes[i++], b3f = bytes[i++];
      if ((b1f & 0xC0) !== 0x80 || (b2f & 0xC0) !== 0x80 || (b3f & 0xC0) !== 0x80) throw new Error('bad utf8');
      var cp4 = ((b0 & 0x07) << 18) | ((b1f & 0x3F) << 12) | ((b2f & 0x3F) << 6) | (b3f & 0x3F);
      if (cp4 < 0x10000 || cp4 > 0x10FFFF) throw new Error('bad utf8');
      cp4 -= 0x10000;
      out.push(String.fromCharCode(0xD800 + (cp4 >> 10), 0xDC00 + (cp4 & 0x3FF)));
    } else {
      throw new Error('bad utf8');
    }
  }
  return out.join('');
}

function bytesToB64Url(bytes) {
  var out = [];
  for (var i = 0; i < bytes.length; i += 3) {
    var b0 = bytes[i];
    var has1 = i + 1 < bytes.length;
    var has2 = i + 2 < bytes.length;
    var b1 = has1 ? bytes[i + 1] : 0;
    var b2 = has2 ? bytes[i + 2] : 0;
    var n = (b0 << 16) | (b1 << 8) | b2;
    out.push(B64URL_CHARS.charAt((n >> 18) & 63));
    out.push(B64URL_CHARS.charAt((n >> 12) & 63));
    if (has1) out.push(B64URL_CHARS.charAt((n >> 6) & 63));
    if (has2) out.push(B64URL_CHARS.charAt(n & 63));
  }
  return out.join('');
}

function b64UrlToBytes(str) {
  if (!str || str.length % 4 === 1) throw new Error('bad b64 len');
  var out = [];
  for (var i = 0; i < str.length; i += 4) {
    var c0 = B64URL_REV[str.charAt(i)];
    var c1 = B64URL_REV[str.charAt(i + 1)];
    if (c0 === undefined || c1 === undefined) throw new Error('bad b64 char');
    var has2 = i + 2 < str.length;
    var has3 = i + 3 < str.length;
    var c2 = has2 ? B64URL_REV[str.charAt(i + 2)] : 0;
    var c3 = has3 ? B64URL_REV[str.charAt(i + 3)] : 0;
    if (c2 === undefined || c3 === undefined) throw new Error('bad b64 char');
    var n = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    out.push((n >> 16) & 255);
    if (has2) out.push((n >> 8) & 255);
    if (has3) out.push(n & 255);
  }
  return out;
}

function fletcher16(bytes, len) {
  var s1 = 0;
  var s2 = 0;
  for (var i = 0; i < len; i++) {
    s1 = (s1 + bytes[i]) % 255;
    s2 = (s2 + s1) % 255;
  }
  return [s1, s2];
}

function decodeIdSet(bytes, cur, idxToId) {
  if (cur.pos >= bytes.length) throw new Error('truncated set');
  var mode = bytes[cur.pos++];
  var res = [];
  if (mode === 0x00) return res;
  if (mode === 0x01) {
    var cnt = readVarint(bytes, cur);
    if (cnt > idxToId.length) throw new Error('bad set count');
    var prev = -1;
    for (var i = 0; i < cnt; i++) {
      var delta = readVarint(bytes, cur);
      var idx = i === 0 ? delta : (prev + 1 + delta);
      if (idx < 0 || idx >= idxToId.length) throw new Error('bad set idx');
      res.push(idxToId[idx]);
      prev = idx;
    }
    return res;
  }
  if (mode === 0x02) {
    var tLen = readVarint(bytes, cur);
    var maxBytes = Math.ceil(idxToId.length / 8);
    if (tLen > maxBytes || cur.pos + tLen > bytes.length) throw new Error('bad bitset');
    for (var bi = 0; bi < tLen; bi++) {
      var b = bytes[cur.pos++];
      if (!b) continue;
      for (var bit = 0; bit < 8; bit++) {
        if (b & (1 << bit)) {
          var idIdx = bi * 8 + bit;
          if (idIdx >= idxToId.length) throw new Error('bitset out of range');
          res.push(idxToId[idIdx]);
        }
      }
    }
    return res;
  }
  throw new Error('unknown set mode');
}

function lzCompress(raw) {
  var n = raw.length;
  var out = [];
  if (!n) return out;
  var head = {};
  var prev = new Array(n);
  var i = 0;
  function insertPos(pos) {
    if (pos + 2 >= n) return;
    var key = (raw[pos] << 16) | (raw[pos + 1] << 8) | raw[pos + 2];
    prev[pos] = hasOwn(head, key) ? head[key] : -1;
    head[key] = pos;
  }
  while (i < n) {
    var flagPos = out.length;
    out.push(0);
    var flag = 0;
    for (var bit = 0; bit < 8 && i < n; bit++) {
      var bestLen = 0;
      var bestDist = 0;
      if (i + 2 < n) {
        var k3 = (raw[i] << 16) | (raw[i + 1] << 8) | raw[i + 2];
        var cand = hasOwn(head, k3) ? head[k3] : -1;
        var tries = 0;
        var maxMatch = Math.min(18, n - i);
        while (cand !== -1 && tries < 16) {
          var dist = i - cand;
          if (dist > 4096) break;
          if (dist >= 1) {
            var mlen = 0;
            while (mlen < maxMatch && raw[cand + mlen] === raw[i + mlen]) mlen++;
            if (mlen >= 3 && mlen > bestLen) {
              bestLen = mlen;
              bestDist = dist;
              if (bestLen === maxMatch) break;
            }
          }
          cand = prev[cand];
          tries++;
        }
      }
      if (bestLen >= 3) {
        flag |= (1 << bit);
        var d1 = bestDist - 1;
        out.push((d1 >> 4) & 255, ((d1 & 15) << 4) | (bestLen - 3));
        for (var s = 0; s < bestLen; s++) insertPos(i + s);
        i += bestLen;
      } else {
        insertPos(i);
        out.push(raw[i++]);
      }
    }
    out[flagPos] = flag;
  }
  return out;
}

function lzDecompress(bytes, cur, compLen, expectedLen) {
  var end = cur.pos + compLen;
  if (end > bytes.length) throw new Error('truncated lz');
  var out = [];
  while (cur.pos < end) {
    var flag = bytes[cur.pos++];
    for (var bit = 0; bit < 8 && cur.pos < end; bit++) {
      if ((flag & (1 << bit)) === 0) {
        if (out.length >= expectedLen) throw new Error('lz overflow');
        out.push(bytes[cur.pos++]);
      } else {
        if (cur.pos + 2 > end) throw new Error('truncated lz match');
        var b0 = bytes[cur.pos++];
        var b1 = bytes[cur.pos++];
        var dist = ((b0 << 4) | (b1 >> 4)) + 1;
        var mlen = (b1 & 15) + 3;
        if (dist <= 0 || dist > out.length || out.length + mlen > expectedLen) throw new Error('bad lz match');
        for (var k = 0; k < mlen; k++) out.push(out[out.length - dist]);
      }
    }
  }
  if (out.length !== expectedLen) throw new Error('lz length mismatch');
  return out;
}

function encodeBackup(json) {
  var raw = utf8ToBytes(json);
  var compressed = lzCompress(raw);
  var stored = compressed.length < raw.length ? compressed : raw;
  var payload = [3, stored === compressed ? 1 : 0];
  writeVarint(payload, raw.length);
  payload = payload.concat(stored);
  var check = fletcher16(payload, payload.length);
  payload.push(check[0], check[1]);
  return 'PY3:' + bytesToB64Url(payload);
}

var BACKUP_ID_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_';
var BACKUP_OPTION_ORDERS = [
  '0123', '0132', '0213', '0231', '0312', '0321',
  '1023', '1032', '1203', '1230', '1302', '1320',
  '2013', '2031', '2103', '2130', '2301', '2310',
  '3012', '3021', '3102', '3120', '3201', '3210'
];
// PY8 stores recent answers in the fixed order of the eight sets of 50.
var BACKUP_LATEST_IDS = Array.from({ length: 400 }, function (_, index) {
  return (Math.floor(index / 50) + 1) + '-' + (index % 50 + 1);
});
var BACKUP_SIZE_LIMIT = 16 * 1024 * 1024;

function packBackupIds(ids) {
  return ids.map(function (id) {
    var match = /^([1-9])-([1-9]\d?)$/.exec(id);
    if (!match || Number(match[2]) >= BACKUP_ID_CHARS.length) throw new Error('Unsupported question ID');
    return match[1] + BACKUP_ID_CHARS[Number(match[2])];
  }).join('');
}

function unpackBackupIds(packed) {
  if (typeof packed !== 'string' || !/^(?:[1-9][1-9A-Za-z_-])*$/.test(packed)) throw new Error('Invalid question IDs');
  var ids = [];
  for (var i = 0; i < packed.length; i += 2) {
    ids.push(packed[i] + '-' + BACKUP_ID_CHARS.indexOf(packed[i + 1]));
  }
  return ids;
}

// Store maps as one character per question, in the session's saved question order.
function packBackupVector(ids, values, encodeValue) {
  var idSet = new Set(ids);
  if (Object.keys(values).some(function (id) { return !idSet.has(id); })) throw new Error('Unknown question in backup map');
  return ids.map(function (id) { return hasOwn(values, id) ? encodeValue(values[id], id) : '-'; }).join('');
}

function unpackBackupVector(ids, packed, decodeValue) {
  if (typeof packed !== 'string' || packed.length !== ids.length) throw new Error('Invalid backup map length');
  var values = Object.create(null);
  ids.forEach(function (id, i) {
    if (packed[i] !== '-') values[id] = decodeValue(packed[i], id);
  });
  return values;
}

function validateBackupAnswer(answer) {
  if (!contains(LETTERS, answer)) throw new Error('Invalid answer');
  return answer;
}

function packBackupSession(session, latest) {
  var packed = Object.assign({}, session);
  packed.ids = packBackupIds(session.ids);
  packed.flags = packBackupIds(session.flags);
  packed.answers = packBackupVector(session.ids, session.answers, function (answer, id) {
    validateBackupAnswer(answer);
    return latest && latest[id] === answer ? '=' : answer;
  });
  if (session.optionOrder != null) {
    if (typeof session.optionOrder !== 'object' || Array.isArray(session.optionOrder)) throw new Error('Invalid option map');
    packed.optionOrder = packBackupVector(session.ids, session.optionOrder, function (order) {
      if (!Array.isArray(order) || order.some(function (value) { return !Number.isInteger(value); })) throw new Error('Invalid option order');
      var index = BACKUP_OPTION_ORDERS.indexOf(order.join(''));
      if (index < 0 || order.length !== 4) throw new Error('Invalid option order');
      return BACKUP_ID_CHARS[index];
    });
  }
  return packed;
}

// PY5 stores complete, naturally ordered chapters by their session key.
function packedChapterOrder(key, mode) {
  if (mode !== 'chapter' || !/^chapter:[1-8]$/.test(key)) return null;
  var set = key.slice(-1);
  var packed = '';
  for (var number = 1; number <= 50; number++) packed += set + BACKUP_ID_CHARS[number];
  return packed;
}

function unpackBackupSession(packed, key, allowImplicitIds, latest) {
  var session = Object.assign({}, packed);
  var ids = packed.ids;
  if (allowImplicitIds && !hasOwn(packed, 'ids')) ids = packedChapterOrder(key, packed.mode);
  session.ids = unpackBackupIds(ids);
  session.flags = unpackBackupIds(packed.flags);
  session.answers = unpackBackupVector(session.ids, packed.answers, function (answer, id) {
    return validateBackupAnswer(answer === '=' && latest ? latest[id] : answer);
  });
  if (packed.optionOrder != null) {
    session.optionOrder = unpackBackupVector(session.ids, packed.optionOrder, function (value) {
      var order = BACKUP_OPTION_ORDERS[BACKUP_ID_CHARS.indexOf(value)];
      if (!order) throw new Error('Invalid option order');
      return order.split('').map(Number);
    });
  }
  if (!isValidSession(session)) throw new Error('Invalid practice session');
  return session;
}

function changeBackupShape(snapshot, convertIds, convertSession) {
  var result = Object.assign({}, snapshot);
  ['wrong', 'stars', 'solved'].forEach(function (key) {
    result[key] = convertIds(snapshot[key]);
  });
  result.sessions = Object.create(null);
  Object.keys(snapshot.sessions).forEach(function (key) {
    result.sessions[key] = convertSession(snapshot.sessions[key], key);
  });
  return result;
}

var EXTREME_SESSION_FIELDS = ['mode', 'ids', 'index', 'answers', 'flags', 'finished', 'optionOrder', 'startedAt', 'elapsedSec'];
var EXTREME_FORMATS = ['deflate-raw', 'brotli', 'gzip', 'zstd'];
var EXTREME_PROGRESS_FIELDS = [
  'activeKey', 'sessions', 'lastAnswers', 'wrong', 'stars', 'solved', 'progActive',
  'progMastered', 'progReview', 'progStars', 'mockPassed', 'prefs'
];

function backupIdNumber(set, order) {
  return (Number(set) - 1) * 50 + BACKUP_ID_CHARS.indexOf(order) - 1;
}

function numberedBackupId(number) {
  return String(Math.floor(number / 50) + 1) + BACKUP_ID_CHARS[number % 50 + 1];
}

function packBackupRuns(ids) {
  if (!/^(?:[1-8][1-9A-Za-o])*$/.test(ids)) return ids;
  var segments = [];
  for (var i = 0; i < ids.length;) {
    var next = i + 2;
    var first = backupIdNumber(ids[i], ids[i + 1]);
    while (next < ids.length && next - i < 126 &&
           backupIdNumber(ids[next], ids[next + 1]) === first + (next - i) / 2) next += 2;
    var count = (next - i) / 2;
    segments.push(count >= 3 ? '~' + ids.slice(i, i + 2) + BACKUP_ID_CHARS[count] : ids.slice(i, next));
    i = next;
  }
  return segments.join('');
}

function unpackBackupRuns(packed) {
  if (typeof packed !== 'string') throw new Error('Invalid question list');
  var segments = [];
  for (var i = 0; i < packed.length;) {
    if (packed[i] !== '~') {
      if (i + 2 > packed.length || packed[i + 1] === '~') throw new Error('Invalid question list');
      segments.push(packed.slice(i, i + 2));
      i += 2;
      continue;
    }
    if (!/^[1-8][1-9A-Za-o]$/.test(packed.slice(i + 1, i + 3))) throw new Error('Invalid question run');
    var start = backupIdNumber(packed[i + 1], packed[i + 2]);
    var count = BACKUP_ID_CHARS.indexOf(packed[i + 3] || ' ');
    if (count < 3 || start < 0 || start + count > 400) throw new Error('Invalid question run');
    for (var offset = 0; offset < count; offset++) segments.push(numberedBackupId(start + offset));
    i += 4;
  }
  return segments.join('');
}

function packBackupFields(record, fields) {
  var mask = 0;
  var values = [0];
  var extra = Object.create(null);
  fields.forEach(function (field, index) {
    if (hasOwn(record, field)) {
      mask |= 1 << index;
      values.push(record[field]);
    }
  });
  Object.keys(record).forEach(function (field) {
    if (!contains(fields, field)) extra[field] = record[field];
  });
  if (Object.keys(extra).length) values.push(extra);
  values[0] = mask;
  return values;
}

function unpackBackupFields(values, fields) {
  var mask = Array.isArray(values) ? values[0] : null;
  if (!Number.isInteger(mask) || mask < 0 || mask >= 1 << fields.length) throw new Error('Invalid backup fields');
  var record = Object.create(null);
  var index = 1;
  fields.forEach(function (field, bit) {
    if ((mask & (1 << bit)) !== 0) {
      if (index >= values.length) throw new Error('Truncated backup fields');
      record[field] = values[index++];
    }
  });
  if (index === values.length) return record;
  var extra = values[index];
  if (index + 1 !== values.length || !extra || typeof extra !== 'object' || Array.isArray(extra)) {
    throw new Error('Invalid additional backup fields');
  }
  Object.keys(extra).forEach(function (field) {
    if (contains(fields, field) || field === '__proto__') throw new Error('Invalid additional backup field');
    record[field] = extra[field];
  });
  return record;
}

function packExtremeSession(session) {
  var packed = Object.assign({}, session);
  if (hasOwn(packed, 'ids')) packed.ids = packBackupRuns(packed.ids);
  packed.flags = packBackupRuns(packed.flags);
  return packBackupFields(packed, EXTREME_SESSION_FIELDS);
}

function unpackExtremeSession(rows, key, latest) {
  var packed = unpackBackupFields(rows, EXTREME_SESSION_FIELDS);
  if (hasOwn(packed, 'ids')) packed.ids = unpackBackupRuns(packed.ids);
  packed.flags = unpackBackupRuns(packed.flags);
  return unpackBackupSession(packed, key, true, latest);
}

// PY6 used two Unicode ranges, with 15 bits per character.
function unpackDenseBackup(text, remainder) {
  var maxLength = Math.floor(text.length * 15 / 8);
  var length = maxLength - (maxLength % 15 - remainder + 15) % 15;
  if (Math.ceil(length * 8 / 15) !== text.length || length < 3 || length > BACKUP_SIZE_LIMIT + 65536) {
    throw new Error('Invalid dense backup length');
  }
  var bytes = new Uint8Array(length);
  var index = 0;
  var buffer = 0;
  var bits = 0;
  for (var i = 0; i < text.length; i++) {
    var char = text.charCodeAt(i);
    var value;
    if (char >= 0x3400 && char < 0xa000) value = char - 0x3400;
    else if (char >= 0xac00 && char < 0xc000) value = char - 0xac00 + 0x6c00;
    else throw new Error('Invalid dense backup character');
    buffer = (buffer << 15) | value;
    bits += 15;
    while (bits >= 8 && index < length) {
      bits -= 8;
      bytes[index++] = (buffer >>> bits) & 255;
    }
    buffer &= (1 << bits) - 1;
  }
  if (buffer) throw new Error('Invalid dense backup padding');
  return bytes;
}

async function gzipBackupBytes(blob) {
  var stream = blob.stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function encodeBackupChoices(json) {
  // The L variant reuses the JS compressor for browsers without gzip streams.
  var compatible = 'PY7L' + encodeBackup(json).slice(4);
  var shortest = compatible;
  if (typeof CompressionStream !== 'function' || typeof DecompressionStream !== 'function') {
    return { shortest: shortest, compatible: compatible };
  }
  try {
    var snapshot = JSON.parse(json);
    var latest = snapshot.lastAnswers;
    var packed = changeBackupShape(snapshot, packBackupIds, function (session) {
      return packBackupSession(session, latest);
    });
    packed.lastAnswers = packBackupVector(BACKUP_LATEST_IDS, latest, validateBackupAnswer);
    var sessions = Object.assign(Object.create(null), packed.sessions);
    Object.keys(sessions).forEach(function (key) {
      var session = sessions[key];
      if (session.ids !== packedChapterOrder(key, session.mode)) return;
      sessions[key] = Object.assign({}, session);
      delete sessions[key].ids;
    });
    var chapterPacked = Object.assign({}, packed, { sessions: sessions });
    var dense = changeBackupShape(chapterPacked, packBackupRuns, packExtremeSession);
    var blob = new Blob([JSON.stringify(packBackupFields(dense, EXTREME_PROGRESS_FIELDS))]);
    if (blob.size <= BACKUP_SIZE_LIMIT) {
      new DecompressionStream('gzip');
      var gzip = 'PY8G' + bytesToB64Url(await gzipBackupBytes(blob));
      if (gzip.length < shortest.length) shortest = gzip;
    }
  } catch (e) {
    // An older format remains available for snapshots that cannot be compacted.
  }
  return { shortest: shortest, compatible: compatible };
}

function cleanBackupCode(text) {
  // Forwarded text can contain wrapping, invisible separators, or Markdown escapes.
  return text.replace(/[\s\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069]/g, '')
    .replace(/\\(?=[_-])/g, '');
}

async function decodeShortBackup(raw) {
  var trimmed = cleanBackupCode(raw);
  var payload = trimmed.slice(4);
  if (payload.length > Math.ceil((BACKUP_SIZE_LIMIT + 65536) * 4 / 3)) throw new Error('Backup too large');
  if (trimmed.slice(0, 4) === 'PY7L') {
    if (bytesToB64Url(b64UrlToBytes(payload)) !== payload) throw new Error('Invalid backup encoding');
    return decodeBackup('PY3:' + payload);
  }
  var version = trimmed.slice(0, 4);
  var extreme = version === 'PY6:';
  var relativeAnswers = version === 'PY8G';
  var compact = extreme || version === 'PY7G' || relativeAnswers;
  var format = 'gzip';
  var bytes;
  if (extreme) {
    var header = BACKUP_ID_CHARS.indexOf(payload[0] || ' ');
    format = EXTREME_FORMATS[Math.floor(header / 15)];
    if (!format) throw new Error('Invalid compression format');
    bytes = unpackDenseBackup(payload.slice(1), header % 15);
    var end = bytes.length - 2;
    var check = fletcher16(bytes, end);
    if (check[0] !== bytes[end] || check[1] !== bytes[end + 1]) throw new Error('Invalid backup checksum');
    bytes = bytes.subarray(0, end);
  } else {
    bytes = Uint8Array.from(b64UrlToBytes(payload));
    if (bytesToB64Url(bytes) !== payload) throw new Error('Invalid backup encoding');
  }
  var decompressor;
  try {
    decompressor = new DecompressionStream(format);
  } catch (e) {
    throw new Error('Unsupported backup compression');
  }
  var reader = new Blob([bytes]).stream().pipeThrough(decompressor).getReader();
  var decoder = new TextDecoder('utf-8', { fatal: true });
  var parts = [];
  var size = 0;
  while (true) {
    var chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.length;
    if (size > BACKUP_SIZE_LIMIT) {
      await reader.cancel();
      throw new Error('Backup too large');
    }
    parts.push(decoder.decode(chunk.value, { stream: true }));
  }
  parts.push(decoder.decode());
  var packed = JSON.parse(parts.join(''));
  if (compact) {
    var snapshot = unpackBackupFields(packed, EXTREME_PROGRESS_FIELDS);
    if (relativeAnswers) {
      snapshot.lastAnswers = unpackBackupVector(BACKUP_LATEST_IDS, snapshot.lastAnswers, validateBackupAnswer);
    }
    var latest = relativeAnswers ? snapshot.lastAnswers : null;
    return changeBackupShape(snapshot, function (ids) {
      return unpackBackupIds(unpackBackupRuns(ids));
    }, function (session, key) {
      return unpackExtremeSession(session, key, latest);
    });
  }
  var allowImplicitIds = trimmed.slice(0, 4) === 'PY5:';
  return changeBackupShape(packed, unpackBackupIds, function (session, key) {
    return unpackBackupSession(session, key, allowImplicitIds);
  });
}

function decodeBackup(rawStr) {
  var trimmed = String(rawStr || '').trim();
  if (!trimmed) throw new Error('empty');
  if (trimmed.slice(0, 4) === 'PY3:') {
    var payload = b64UrlToBytes(trimmed.slice(4).replace(/\s+/g, ''));
    var end = payload.length - 2;
    var check = fletcher16(payload, end);
    if (end < 3 || check[0] !== payload[end] || check[1] !== payload[end + 1]) throw new Error('checksum mismatch');
    if (payload[0] !== 3 || payload[1] > 1) throw new Error('bad version');
    var header = { pos: 2 };
    var length = readVarint(payload, header);
    if (length > 16 * 1024 * 1024 || header.pos > end) throw new Error('bad backup length');
    var storedLength = end - header.pos;
    var raw = payload[1] ? lzDecompress(payload, header, storedLength, length) : payload.slice(header.pos, end);
    if (raw.length !== length) throw new Error('bad backup size');
    trimmed = bytesToUtf8(raw, 0, raw.length);
  }
  if (trimmed.slice(0, 4) === 'PY2:') {
    var bodyStr = trimmed.slice(4).replace(/\s+/g, '');
    var bytes = b64UrlToBytes(bodyStr);
    if (bytes.length < 4) throw new Error('too short');
    var dataLen = bytes.length - 2;
    var chk = fletcher16(bytes, dataLen);
    if (chk[0] !== bytes[dataLen] || chk[1] !== bytes[dataLen + 1]) {
      throw new Error('checksum mismatch');
    }
    var cur = { pos: 0 };
    var ver = bytes[cur.pos++];
    if (ver !== 2) throw new Error('bad version');
    var pByte = bytes[cur.pos++];
    var prefs = {
      theme: (pByte & 1) ? 'dark' : 'light',
      shuffleOptions: Boolean(pByte & 2),
      autoNext: Boolean(pByte & 4),
      autoRemoveWrong: Boolean(pByte & 8)
    };
    var wrong = decodeIdSet(bytes, cur, backupMcqIds);
    var stars = decodeIdSet(bytes, cur, backupMcqIds);
    var solved = decodeIdSet(bytes, cur, backupMcqIds);
    var progMastered = decodeIdSet(bytes, cur, backupProgIds);
    var progReview = decodeIdSet(bytes, cur, backupProgIds);
    var progStars = decodeIdSet(bytes, cur, backupProgIds);
    var mockPassed = decodeIdSet(bytes, cur, backupMockIds);

    if (cur.pos >= dataLen) throw new Error('missing drafts flag');
    var dMode = bytes[cur.pos++];
    var progDrafts = {};
    if (dMode !== 0x00) {
      var rawBytes;
      if (dMode === 0x01) {
        var rawLen = readVarint(bytes, cur);
        if (cur.pos + rawLen > dataLen) throw new Error('bad raw drafts');
        rawBytes = bytes.slice(cur.pos, cur.pos + rawLen);
        cur.pos += rawLen;
      } else if (dMode === 0x02) {
        var expLen = readVarint(bytes, cur);
        var compLen = readVarint(bytes, cur);
        if (cur.pos + compLen > dataLen) throw new Error('bad comp drafts');
        rawBytes = lzDecompress(bytes, cur, compLen, expLen);
      } else {
        throw new Error('bad draft mode');
      }
      var dCur = { pos: 0 };
      var dCount = readVarint(rawBytes, dCur);
      if (dCount > backupAllProgIds.length) throw new Error('too many drafts');
      for (var di = 0; di < dCount; di++) {
        var pIdx = readVarint(rawBytes, dCur);
        var bLen = readVarint(rawBytes, dCur);
        if (pIdx >= backupAllProgIds.length || dCur.pos + bLen > rawBytes.length) throw new Error('bad draft entry');
        progDrafts[backupAllProgIds[pIdx]] = bytesToUtf8(rawBytes, dCur.pos, bLen);
        dCur.pos += bLen;
      }
      if (dCur.pos !== rawBytes.length) throw new Error('trailing draft bytes');
    }
    if (cur.pos !== dataLen) throw new Error('trailing bytes');
    return {
      wrong: wrong,
      stars: stars,
      solved: solved,
      progMastered: progMastered,
      progReview: progReview,
      progStars: progStars,
      mockPassed: mockPassed,
      progDrafts: progDrafts,
      prefs: prefs
    };
  }
  var parsed = JSON.parse(trimmed);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid');
  return parsed;
}

function openSettingsModal() {
  openModal('刷题设置与进度备份', function (body) {
    var refreshBackupBox = null;
    var list = document.createElement('div');
    list.className = 'switch-list';
    list.appendChild(makeSwitchRow(
      '打乱选择题选项顺序',
      '每次开新局随机重排 A/B/C/D，防只背选项位置',
      state.prefs.shuffleOptions,
      function (val) { state.prefs.shuffleOptions = val; save(); if (refreshBackupBox) refreshBackupBox(); }
    ));
    list.appendChild(makeSwitchRow(
      '选择题答对自动跳下一题',
      '普通练习的单题视图中，答对后自动翻到下一题',
      state.prefs.autoNext,
      function (val) { state.prefs.autoNext = val; save(); if (refreshBackupBox) refreshBackupBox(); }
    ));
    list.appendChild(makeSwitchRow(
      '选择题答对后自动移出错题本',
      '练习即时更新，随机组卷在交卷时更新',
      state.prefs.autoRemoveWrong,
      function (val) { state.prefs.autoRemoveWrong = val; save(); if (refreshBackupBox) refreshBackupBox(); }
    ));
    list.appendChild(makeSwitchRow(
      '深色护眼模式',
      '夜间刷题更柔和，随时可从顶部切换',
      state.prefs.theme === 'dark',
      function (val) {
        state.prefs.theme = val ? 'dark' : 'light';
        applyTheme();
        save();
        if (refreshBackupBox) refreshBackupBox();
      }
    ));
    body.appendChild(list);

    var div = document.createElement('div');
    div.className = 'divider';
    body.appendChild(div);

    var p = document.createElement('p');
    p.className = 'modal-desc';
    p.textContent = '备份含题集进度、错题、收藏和设置。可复制到微信等聊天工具。编程草稿保存在当前浏览器。';
    body.appendChild(p);

    var ta = document.createElement('textarea');
    ta.className = 'modal-textarea';
    ta.spellcheck = false;
    ta.setAttribute('autocomplete', 'off');
    body.appendChild(ta);

    var statP = document.createElement('p');
    statP.className = 'backup-stat';
    body.appendChild(statP);

    var actions = document.createElement('div');
    actions.className = 'modal-actions';

    var clearBtn = makeButton('清空记录', 'btn sm', '', '');
    clearBtn.addEventListener('click', function () {
      if (draftSaveTimer) clearTimeout(draftSaveTimer);
      draftSaveTimer = null;
      state.active = null;
      state.activeKey = null;
      state.sessions = Object.create(null);
      state.lastAnswers = Object.create(null);
      state.wrong = [];
      state.stars = [];
      state.solved = [];
      state.progActive = null;
      state.progMastered = [];
      state.progReview = [];
      state.progErrors = {};
      state.progStars = [];
      state.mockPassed = [];
      state.progDrafts = {};
      state.progFillDrafts = {};
      save();
      closeModal();
      returnHome();
      showToast('已清空全部刷题记录');
    });

    var copyBtn = makeButton('复制备份码', 'btn soft sm', '', '');
    copyBtn.addEventListener('click', function () {
      copyText(null, ta.value, '备份码已复制');
    });

    var compatibleCode = '';
    var compatibleBtn = makeButton('复制通用码', 'btn sm', '', '');
    compatibleBtn.hidden = true;
    compatibleBtn.addEventListener('click', function () {
      copyText(null, compatibleCode, '通用备份码已复制');
    });

    var importBtn = makeButton('导入恢复', 'btn primary sm', '', '');
    importBtn.addEventListener('click', async function () {
      if (importBtn.disabled) return;
      var text = ta.value.trim();
      var cleanCode = cleanBackupCode(text);
      var shortFormat = /^(?:PY[456]:|PY7[GL]|PY8G)/.test(cleanCode);
      if (shortFormat && !cleanCode.startsWith('PY7L') && typeof DecompressionStream !== 'function') {
        showToast('当前浏览器无法解压短备份码，请用新版浏览器导入');
        return;
      }
      importBtn.disabled = true;
      clearBtn.disabled = true;
      try {
        var parsed = shortFormat ? await decodeShortBackup(cleanCode) : decodeBackup(text);
        if (!ta.isConnected || $('modal-backdrop').hidden || ta.value.trim() !== text) return;
        flushDraftSave();
        restoreMcqProgress(parsed);
        if (hasOwn(parsed, 'progActive')) state.progActive = isValidProgSession(parsed.progActive) ? parsed.progActive : null;
        if (Array.isArray(parsed.wrong)) state.wrong = parsed.wrong.filter(function (id) { return hasOwn(byId, id); });
        if (Array.isArray(parsed.stars)) state.stars = parsed.stars.filter(function (id) { return hasOwn(byId, id); });
        if (Array.isArray(parsed.solved)) state.solved = parsed.solved.filter(function (id) { return hasOwn(byId, id); });
        if (Array.isArray(parsed.progMastered)) state.progMastered = parsed.progMastered.filter(function (id) { return contains(backupProgIds, id); });
        if (Array.isArray(parsed.progReview)) state.progReview = parsed.progReview.filter(function (id) { return contains(backupProgIds, id); });
        if (Array.isArray(parsed.progStars)) state.progStars = parsed.progStars.filter(function (id) { return contains(backupProgIds, id); });
        if (Array.isArray(parsed.mockPassed)) {
          state.mockPassed = parsed.mockPassed.filter(function (id) { return contains(backupMockIds, id); });
          state.mockPassed.forEach(function (id) { delete state.progErrors[id]; });
        }
        if (parsed.progDrafts && typeof parsed.progDrafts === 'object') {
          var nextDrafts = {};
          for (var dk in parsed.progDrafts) {
            if (hasOwn(parsed.progDrafts, dk) && contains(backupAllProgIds, dk) && typeof parsed.progDrafts[dk] === 'string') {
              nextDrafts[dk] = parsed.progDrafts[dk];
            }
          }
          state.progDrafts = nextDrafts;
        }
        if (parsed.prefs && typeof parsed.prefs === 'object') {
          if (parsed.prefs.theme === 'dark' || parsed.prefs.theme === 'light') state.prefs.theme = parsed.prefs.theme;
          if (typeof parsed.prefs.shuffleOptions === 'boolean') state.prefs.shuffleOptions = parsed.prefs.shuffleOptions;
          if (typeof parsed.prefs.autoNext === 'boolean') state.prefs.autoNext = parsed.prefs.autoNext;
          if (typeof parsed.prefs.mcqPage === 'boolean') state.prefs.mcqPage = parsed.prefs.mcqPage;
          if (contains(['instant', 'confirm', 'repeat'], parsed.prefs.mcqGrade)) state.prefs.mcqGrade = parsed.prefs.mcqGrade;
          if (typeof parsed.prefs.autoRemoveWrong === 'boolean') state.prefs.autoRemoveWrong = parsed.prefs.autoRemoveWrong;
          applyTheme();
        }
        save();
        closeModal();
        returnHome();
        showToast('恢复成功');
      } catch (e) {
        showToast(e.message === 'Unsupported backup compression'
          ? '当前浏览器无法解压这个备份码，请使用通用码或换新版浏览器'
          : '备份码格式有误或已损坏，请检查后重试');
      } finally {
        importBtn.disabled = false;
        clearBtn.disabled = false;
      }
    });

    var backupRevision = 0;
    var lastGeneratedCode = '';
    ta.addEventListener('input', function () {
      backupRevision++;
      copyBtn.disabled = !ta.value;
      compatibleBtn.hidden = true;
      statP.textContent = '粘贴备份码后，点击「导入恢复」。';
    });
    refreshBackupBox = async function () {
      if (ta.value !== lastGeneratedCode) return;
      var revision = ++backupRevision;
      var snapshot = progressSnapshot();
      delete snapshot.progDrafts;
      delete snapshot.progFillDrafts;
      delete snapshot.progErrors;
      var json = JSON.stringify(snapshot);
      copyBtn.disabled = true;
      compatibleBtn.hidden = true;
      statP.textContent = '正在生成备份码…';
      var choices = await encodeBackupChoices(json);
      if (revision !== backupRevision || ta.value !== lastGeneratedCode) return;
      var code = choices.shortest;
      lastGeneratedCode = ta.value = code;
      compatibleCode = choices.compatible;
      compatibleBtn.hidden = compatibleCode === code;
      copyBtn.disabled = false;
      statP.textContent = '当前备份码 ' + code.length + ' 字符（原 JSON ' + json.length + ' 字符），可复制保存或粘贴恢复。';
    };
    refreshBackupBox();

    actions.appendChild(clearBtn);
    actions.appendChild(copyBtn);
    actions.appendChild(compatibleBtn);
    actions.appendChild(importBtn);
    body.appendChild(actions);
  });
}

/* 代码语法高亮引擎（支持关键词/内置函数/字符串/数字/注释 + 指定行高亮） */
var tokenPattern = /#[^\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\b(?:and|as|assert|async|await|break|class|continue|def|del|elif|else|except|False|finally|for|from|global|if|import|in|is|lambda|None|nonlocal|not|or|pass|raise|return|True|try|while|with|yield)\b|\b(?:abs|all|any|bin|bool|chr|complex|dict|dir|divmod|enumerate|eval|exec|filter|float|format|help|hex|id|input|int|isinstance|len|list|map|max|min|oct|open|ord|pow|print|range|repr|reversed|round|set|slice|sorted|str|sum|tuple|type|zip)\b|\b\d+(?:\.\d+)?\b/g;
var keyWordSet = {and:1,as:1,assert:1,async:1,await:1,break:1,class:1,continue:1,def:1,del:1,elif:1,else:1,except:1,False:1,finally:1,for:1,from:1,global:1,if:1,import:1,in:1,is:1,lambda:1,None:1,nonlocal:1,not:1,or:1,pass:1,raise:1,return:1,True:1,try:1,while:1,with:1,yield:1};

function appendHighlightedText(parentEl, raw) {
  tokenPattern.lastIndex = 0;
  var end = 0;
  var m;
  while ((m = tokenPattern.exec(raw)) !== null) {
    if (m.index > end) parentEl.appendChild(document.createTextNode(raw.slice(end, m.index)));
    var token = m[0];
    var span = document.createElement('span');
    if (token[0] === '#') span.className = 'tk-comment';
    else if (token[0] === '"' || token[0] === "'") span.className = 'tk-str';
    else if (/\d/.test(token[0])) span.className = 'tk-num';
    else if (hasOwn(keyWordSet, token)) span.className = 'tk-key';
    else span.className = 'tk-builtin';
    span.textContent = token;
    parentEl.appendChild(span);
    end = m.index + token.length;
  }
  if (end < raw.length) parentEl.appendChild(document.createTextNode(raw.slice(end)));
}

function decorateCode(container, runAction) {
  var pres = container.querySelectorAll('pre');
  for (var i = 0; i < pres.length; i++) {
    var pre = pres[i];
    if (pre.parentNode && pre.parentNode.className === 'code-wrap') continue;
    var code = pre.querySelector('code');
    if (!code) continue;
    var raw = code.textContent;
    pre.tabIndex = 0;

    var wrap = document.createElement('div');
    wrap.className = 'code-wrap';
    var head = document.createElement('div');
    head.className = 'code-head';

    var left = document.createElement('div');
    left.className = 'code-head-left';
    var dots = document.createElement('span');
    dots.className = 'code-dots';
    dots.innerHTML = '<i></i><i></i><i></i>';
    left.appendChild(dots);
    left.appendChild(document.createTextNode('Python'));

    var copy = makeButton('复制', 'copy-btn', 'copy', '1');
    head.appendChild(left);
    if (runAction) {
      var actions = document.createElement('div');
      actions.className = 'code-actions';
      actions.appendChild(makeMcqRunButton(raw, runAction));
      actions.appendChild(copy);
      head.appendChild(actions);
    } else {
      head.appendChild(copy);
    }

    pre.parentNode.insertBefore(wrap, pre);
    wrap.appendChild(head);
    wrap.appendChild(pre);

    var frag = document.createDocumentFragment();
    appendHighlightedText(frag, raw);
    setChildren(code, [frag]);

    (function (btn, text) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        copyText(btn, text);
      });
    })(copy, raw);
  }
}

function makeMcqRunButton(code, action) {
  var button = makeButton(action.lockedLabel || '运行代码', 'copy-btn', 'run-code', '1');
  button.disabled = Boolean(action.lockedLabel);
  button.addEventListener('click', function (e) {
    e.stopPropagation();
    if (action.lockedLabel || !action.isCurrent()) return;
    if (autoNextTimer) {
      clearTimeout(autoNextTimer);
      autoNextTimer = null;
    }
    openMcqRunner(code, button);
  });
  return button;
}

function openMcqRunner(code, trigger) {
  openModal('运行选择题代码', function (body) {
    var panel = document.createElement('div');
    panel.className = 'mcq-run-dialog';
    panel.appendChild(buildCodeCard(code, 'Python'));

    var label = document.createElement('label');
    label.className = 'mcq-run-label';
    label.htmlFor = 'mcq-run-input';
    label.textContent = '输入（可留空，每次 input() 读取一行）';
    var input = document.createElement('textarea');
    input.id = label.htmlFor;
    input.className = 'modal-textarea';
    input.spellcheck = false;
    panel.appendChild(label);
    panel.appendChild(input);

    var actions = document.createElement('div');
    actions.className = 'modal-actions';
    var run = makeButton('运行', 'btn primary', '', '');
    run.id = 'mcq-run-submit';
    actions.appendChild(run);
    panel.appendChild(actions);

    var turtleTarget = null;
    if (/^\s*(?:import\s+turtle\b|from\s+turtle\s+import\b)/m.test(code)) {
      turtleTarget = document.createElement('div');
      turtleTarget.className = 'oj-turtle-canvas';
      turtleTarget.hidden = true;
      panel.appendChild(turtleTarget);
    }

    var result = document.createElement('div');
    result.className = 'oj-output-panel';
    result.id = 'mcq-run-result';
    result.hidden = true;
    var status = document.createElement('div');
    status.className = 'oj-output-head';
    status.setAttribute('role', 'status');
    var output = document.createElement('pre');
    output.className = 'oj-stdout';
    var error = document.createElement('pre');
    error.className = 'oj-stderr';
    result.appendChild(status);
    result.appendChild(output);
    result.appendChild(error);
    panel.appendChild(result);
    body.appendChild(panel);

    run.addEventListener('click', function () {
      if (run.disabled) return;
      run.disabled = true;
      status.textContent = '正在准备并运行 Python…';
      output.hidden = true;
      error.hidden = true;
      result.hidden = false;
      if (turtleTarget) turtleTarget.hidden = false;
      var stdin = input.value;
      setTimeout(function () {
        if (!panel.isConnected || $('modal-backdrop').hidden) return;
        runPythonCode(code, stdin, {}, { mcq: true, turtleTarget: turtleTarget }).then(function (res) {
          if (!panel.isConnected || $('modal-backdrop').hidden) return;
          run.disabled = false;
          status.textContent = res.ok ? '运行完成' : '运行失败';
          output.textContent = res.stdout || '（没有输出）';
          output.hidden = false;
          error.textContent = res.error;
          error.hidden = res.ok;
        });
      }, 0);
    });
  });
  mcqRunTrigger = trigger;
  $('mcq-run-submit').focus({ preventScroll: true });
}

function buildCodeCard(rawCode, title, highlightLines) {
  var wrap = document.createElement('div');
  wrap.className = 'code-wrap';
  var head = document.createElement('div');
  head.className = 'code-head';
  var left = document.createElement('div');
  left.className = 'code-head-left';
  var dots = document.createElement('span');
  dots.className = 'code-dots';
  dots.innerHTML = '<i></i><i></i><i></i>';
  left.appendChild(dots);
  left.appendChild(document.createTextNode(title || 'Python'));
  var copy = makeButton('复制', 'copy-btn', 'copy', '1');
  copy.addEventListener('click', function (e) {
    e.stopPropagation();
    copyText(copy, rawCode);
  });
  head.appendChild(left);
  head.appendChild(copy);

  var pre = document.createElement('pre');
  pre.tabIndex = 0;
  var code = document.createElement('code');

  if (highlightLines && highlightLines.length) {
    var lines = rawCode.split('\n');
    for (var li = 0; li < lines.length; li++) {
      var lineStr = lines[li];
      var hit = false;
      for (var hi = 0; hi < highlightLines.length; hi++) {
        if (lineStr.indexOf(highlightLines[hi]) !== -1) { hit = true; break; }
      }
      if (hit) {
        var rowSpan = document.createElement('span');
        rowSpan.className = 'code-hl-line';
        appendHighlightedText(rowSpan, lineStr);
        code.appendChild(rowSpan);
      } else {
        appendHighlightedText(code, lineStr);
      }
      if (li < lines.length - 1) code.appendChild(document.createTextNode('\n'));
    }
  } else {
    appendHighlightedText(code, rawCode);
  }

  pre.appendChild(code);
  wrap.appendChild(head);
  wrap.appendChild(pre);
  return wrap;
}

function copyText(btn, text, onDoneMsg) {
  var origLabel = '';
  if (btn) {
    origLabel = btn.getAttribute('data-orig-label');
    if (!origLabel) {
      origLabel = btn.textContent;
      btn.setAttribute('data-orig-label', origLabel);
    }
  }
  function markOk() {
    if (btn) btn.textContent = '已复制';
    showToast(onDoneMsg || '已复制到剪贴板');
    if (btn) setTimeout(function () { btn.textContent = origLabel || '复制'; }, 1500);
  }
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    navigator.clipboard.writeText(text).then(markOk, function () { fallbackCopy(text, markOk); });
  } else {
    fallbackCopy(text, markOk);
  }
}

function decodeHtmlFragmentText(raw) {
  var d = document.createElement('div');
  d.innerHTML = String(raw || '');
  return (d.textContent || '').replace(/\u00a0/g, ' ');
}

function htmlFragToAiText(htmlStr) {
  var blocks = [];
  var s = String(htmlStr || '').replace(/<pre>\s*<code>([\s\S]*?)<\/code>\s*<\/pre>/gi, function (_, inner) {
    var codeTxt = decodeHtmlFragmentText(inner.replace(/<br\s*\/?>/gi, '\n')).replace(/^\n+|\n+$/g, '');
    blocks.push('\n```python\n' + codeTxt + '\n```\n');
    return '___AI_PRE_' + (blocks.length - 1) + '___';
  });
  s = s.replace(/<code>([\s\S]*?)<\/code>/gi, function (_, inner) {
    return '`' + decodeHtmlFragmentText(inner) + '`';
  });
  s = s.replace(/<sup>\s*o\s*<\/sup>/gi, '°');
  s = s.replace(/<sup>([\s\S]*?)<\/sup>/gi, '^$1');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = decodeHtmlFragmentText(s);
  for (var i = 0; i < blocks.length; i++) {
    s = s.replace('___AI_PRE_' + i + '___', blocks[i]);
  }
  return s.replace(/\n{3,}/g, '\n\n').trim();
}

function buildAskAiPrompt() {
  if (studyKind === 'prog' && state.progActive) {
    var p = state.progActive;
    var pq = allProgById[p.ids[p.index]];
    if (!pq) return '';
    var parts = [
      '请帮我解答下面这道 Python 编程题：',
      '【题目】' + pq.title + (pq.source ? '（' + pq.source + '）' : ''),
      getProgExercise(pq).prompt
    ];
    var edEl = $('oj-code-editor');
    var draft = edEl ? edEl.value : (hasOwn(state.progDrafts, pq.id) ? state.progDrafts[pq.id] : (pq.starterCode || ''));
    if (progPracticeMode === 'blanks' && pq.fill) {
      var values = getFillDraft(pq).values.map(function (value) { return value.trim() ? value : '......'; });
      draft = assembleFillCode(pq.fill, values);
    }
    if (draft && draft.trim()) {
      parts.push('【我当前的代码】\n```python\n' + draft.replace(/\s+$/, '') + '\n```');
    }
    var rs = progRunState[pq.id + (progPracticeMode === 'blanks' ? ':fill' : '')];
    if (rs && rs.lastRun && rs.lastRun.error) {
      parts.push('【运行报错】\n' + rs.lastRun.error);
    }
    parts.push('请分析解题思路，指出关键代码细节或帮我排查错误。');
    return parts.join('\n\n');
  }
  if (studyKind === 'mcq' && state.active) {
    var a = state.active;
    var q = byId[a.ids[a.index]];
    if (!q) return '';
    var order = getOrderForQuestion(a, q.id);
    var isExam = a.mode === 'exam';
    var recorded = a.answers[q.id] || '';
    var pickedOrig = recorded || (a.pendingAnswers && a.pendingAnswers[q.id]) || '';
    var reveal = Boolean(a.finished || (!isExam && recorded));
    var optLines = [];
    for (var i = 0; i < 4; i++) {
      var origIdx = order[i];
      optLines.push(LETTERS[i] + '. ' + htmlFragToAiText(q.options[origIdx]));
    }
    var out = [
      '请帮我解析下面这道 Python 单选题：',
      '【来源】题集 ' + q.set + ' · ' + chapters[q.set - 1] + ' · 第 ' + q.number + ' 题',
      '【题干】' + htmlFragToAiText(q.stem),
      '【选项】\n' + optLines.join('\n')
    ];
    if (reveal) {
      var dispCorrect = LETTERS[order.indexOf(LETTERS.indexOf(q.answer))];
      var dispPicked = pickedOrig ? LETTERS[order.indexOf(LETTERS.indexOf(pickedOrig))] : '未作答';
      out.push('【做题记录】我的选择：' + dispPicked + '；参考答案：' + dispCorrect);
    }
    if (!reveal && pickedOrig && a.pendingAnswers && a.pendingAnswers[q.id]) {
      out.push('【我的选择（待确认）】' + LETTERS[order.indexOf(LETTERS.indexOf(pickedOrig))]);
    }
    out.push('请给出详细解析，并说明为什么选这个答案、其他选项错在哪里。');
    return out.join('\n\n');
  }
  return '';
}
function fallbackCopy(text, onOk) {
  var ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', 'readonly');
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  ta.style.top = '0';
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  try {
    if (document.execCommand('copy')) onOk();
    else showToast('当前环境不支持一键复制，请长按手动复制');
  } catch (e) {
    showToast('当前环境不支持一键复制，请长按手动复制');
  }
  document.body.removeChild(ta);
}

/* ========= 频道 1：选择题 ========= */
function availableMultiQuestions() {
  var list = [];
  if (mode !== 'random' && mode !== 'exam') return list;
  for (var i = 0; i < bank.length; i++) {
    if (contains(scopes[mode], bank[i].set)) list.push(bank[i]);
  }
  return list;
}

function renderSets() {
  if (mode === 'browse') return;
  var isChapter = mode === 'chapter';
  var nodes = [];
  for (var i = 0; i < chapters.length; i++) {
    (function (setNum, title) {
      var solvedCount = 0;
      var wrongCount = 0;
      for (var j = 0; j < bank.length; j++) {
        if (bank[j].set === setNum) {
          if (contains(state.solved, bank[j].id)) solvedCount++;
          if (contains(state.wrong, bank[j].id)) wrongCount++;
        }
      }
      var selected = !isChapter && contains(scopes[mode], setNum);
      var card = document.createElement('button');
      card.type = 'button';
      card.className = 'set-card' + (isChapter ? '' : ' is-multi') + (selected ? ' is-selected' : '');

      var num = document.createElement('span');
      num.className = 'set-num';
      num.textContent = '0' + setNum;

      var info = document.createElement('div');
      info.className = 'set-info';
      var nameEl = document.createElement('div');
      nameEl.className = 'set-name';
      nameEl.textContent = title;

      var sub = document.createElement('div');
      sub.className = 'set-sub';
      var s1 = document.createElement('span');
      s1.textContent = '已练 ' + solvedCount + '/50';
      sub.appendChild(s1);
      var progress = isChapter ? state.sessions['chapter:' + setNum] : null;
      if (progress) {
        var resumeHint = document.createElement('span');
        resumeHint.textContent = progress.finished ? '上轮已完成' : '上轮第 ' + (progress.index + 1) + ' 题';
        sub.appendChild(resumeHint);
      }
      if (wrongCount > 0) {
        var sw = document.createElement('span');
        sw.className = 'set-wrong-dot';
        sw.textContent = '错 ' + wrongCount;
        sub.appendChild(sw);
      }

      var bar = document.createElement('div');
      bar.className = 'mini-bar';
      var fill = document.createElement('div');
      fill.className = 'mini-bar-fill';
      fill.style.width = Math.round(solvedCount * 100 / 50) + '%';
      bar.appendChild(fill);

      info.appendChild(nameEl);
      info.appendChild(sub);
      info.appendChild(bar);

      var tail = document.createElement('span');
      tail.className = 'set-tail';
      tail.innerHTML = isChapter ? SVG_CHEVRON : (selected ? SVG_CHECK : '');

      card.appendChild(num);
      card.appendChild(info);
      card.appendChild(tail);

      card.addEventListener('click', function () {
        if (isChapter) {
          var ids = [];
          for (var k = 0; k < bank.length; k++) {
            if (bank[k].set === setNum) ids.push(bank[k].id);
          }
          startSession('chapter', chapterOrder === 'shuffle' ? shuffle(ids) : ids);
        } else {
          scopes[mode] = setMembership(scopes[mode], setNum, !contains(scopes[mode], setNum));
          renderSets();
        }
      });
      nodes.push(card);
    })(i + 1, chapters[i]);
  }
  setChildren($('sets'), nodes);
  renderMultiControls();
}

function renderMultiControls() {
  if (mode === 'chapter' || mode === 'browse') return;
  var total = availableMultiQuestions().length;
  $('all-sets').textContent = scopes[mode].length === chapters.length ? '取消全选' : '全选';

  var amt = $('amount');
  amt.max = String(Math.max(1, total));
  var val = parseInt(amt.value, 10) || 0;
  if (total > 0 && val > total) {
    amt.value = String(total);
    val = total;
  }

  if (mode === 'exam') {
    var validAmt = val >= 1 && val <= total;
    $('amount-help').textContent = total ? ('可选 1–' + total) : '请至少勾选 1 份';
    $('start').disabled = !total || !validAmt;
    $('start').textContent = total ? ('生成试卷（' + val + ' 题）') : '请先勾选题集';
    var presets = $('amount-presets').querySelectorAll('[data-preset]');
    for (var i = 0; i < presets.length; i++) {
      var p = parseInt(presets[i].getAttribute('data-preset'), 10);
      presets[i].className = 'preset-chip' + (val === p ? ' is-active' : '');
      presets[i].disabled = total > 0 && p > total;
    }
  } else {
    $('start').disabled = !total;
    $('start').textContent = total ? ('开始随机刷（共 ' + total + ' 题）') : '请先勾选题集';
  }
}

function modeTitle(a) {
  if (a.mode === 'single') return '单题练习 · 题集 ' + byId[a.ids[0]].set + ' 第 ' + byId[a.ids[0]].number + ' 题';
  if (a.mode === 'chapter') {
    var firstQ = byId[a.ids[0]];
    return '题集 ' + firstQ.set + ' · ' + chapters[firstQ.set - 1];
  }
  return modeConfig[a.mode].title;
}

function stopExamTimer() {
  if (examTimerHandle) { clearInterval(examTimerHandle); examTimerHandle = null; }
}
function formatDuration(sec) {
  var m = Math.floor(sec / 60);
  var s = sec % 60;
  return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
}
function updateTimerDisplay() {
  if (studyKind === 'prog' && state.progActive && state.progActive.isMock && !$('study').hidden) {
    $('timer-badge').hidden = false;
    $('timer-badge').textContent = formatDuration(mockTimerSec);
    return;
  }
  var a = state.active;
  if (studyKind !== 'mcq' || !a || a.mode !== 'exam' || $('study').hidden) {
    $('timer-badge').hidden = true;
    return;
  }
  $('timer-badge').hidden = false;
  var elapsed = a.elapsedSec || 0;
  if (!a.finished && a.startedAt) {
    elapsed = Math.max(elapsed, Math.floor((Date.now() - a.startedAt) / 1000));
  }
  $('timer-badge').textContent = formatDuration(elapsed);
}

/* 模拟卷 80 分钟倒计时与首页渲染 */
var MOCK_TOTAL_SEC = 80 * 60;
var mockTimerSec = MOCK_TOTAL_SEC;
var mockTimerRunning = false;
var mockTimerHandle = null;

function updateMockTimerUi() {
  var clk = $('mock-timer-text');
  if (clk) clk.textContent = formatDuration(mockTimerSec);
  var tBtn = $('mock-timer-toggle');
  if (tBtn) tBtn.textContent = mockTimerRunning ? '暂停计时' : (mockTimerSec < MOCK_TOTAL_SEC ? '继续计时' : '开始计时');
  if (studyKind === 'prog' && state.progActive && state.progActive.isMock && !$('study').hidden) {
    $('timer-badge').hidden = false;
    $('timer-badge').textContent = formatDuration(mockTimerSec);
  }
}

function pauseMockTimer() {
  if (mockTimerHandle) { clearInterval(mockTimerHandle); mockTimerHandle = null; }
  mockTimerRunning = false;
  updateMockTimerUi();
}

function startMockTimer() {
  if (mockTimerRunning) return;
  if (mockTimerSec <= 0) mockTimerSec = MOCK_TOTAL_SEC;
  mockTimerRunning = true;
  if (mockTimerHandle) clearInterval(mockTimerHandle);
  mockTimerHandle = setInterval(function () {
    if (mockTimerSec > 0) mockTimerSec--;
    updateMockTimerUi();
    if (mockTimerSec <= 0) {
      pauseMockTimer();
      showToast('80 分钟模拟计时结束');
    }
  }, 1000);
  updateMockTimerUi();
}

function resetMockTimer() {
  pauseMockTimer();
  mockTimerSec = MOCK_TOTAL_SEC;
  updateMockTimerUi();
}

function calcMockScore() {
  if (!mockExam) return 0;
  var total = 0;
  for (var i = 0; i < state.mockPassed.length; i++) {
    var mq = mockById[state.mockPassed[i]];
    if (mq) total += (mq.score || 0);
  }
  mockExam.questions.forEach(function (q) {
    if (!contains(state.mockPassed, q.id)) total += partialScore(q);
  });
  return roundedScore(total);
}

function roundedScore(value) {
  return Math.round(value * 100) / 100;
}

function partialScore(q) {
  var entry = state.progErrors[q.id];
  if (!entry || !entry.slots.length) return 0;
  return q.score * Math.max(0, 1 - entry.slots.length / q.fill.slots.length);
}

function startMockSession(startIdx) {
  if (!mockExam || !mockExam.questions.length) return;
  var ids = [];
  for (var i = 0; i < mockExam.questions.length; i++) ids.push(mockExam.questions[i].id);
  state.progActive = {
    title: mockExam.title,
    ids: ids,
    index: typeof startIdx === 'number' ? startIdx : 0,
    isMock: true
  };
  save();
  openProgSession();
}

function renderMockHome() {
  renderProgrammingErrors("mock-sections-wrap", true);
  if (!mockExam) return;
  var score = calcMockScore();
  var maxScore = mockExam.totalScore || 60;
  var circ = 2 * Math.PI * 35;
  $('mock-score-num').textContent = String(score);
  $('mock-score-ring').style.strokeDashoffset = String(circ * (1 - score / maxScore));
  updateMockTimerUi();

  var wrap = $('mock-sections-wrap');
  var secNodes = [];
  var allIds = [];
  for (var ai = 0; ai < mockExam.questions.length; ai++) allIds.push(mockExam.questions[ai].id);

  for (var si = 0; si < mockExam.sections.length; si++) {
    var sec = mockExam.sections[si];
    var block = document.createElement('div');
    block.className = 'mock-sec-block';
    var h = document.createElement('div');
    h.className = 'mock-sec-title';
    h.textContent = sec.label;
    block.appendChild(h);

    var grid = document.createElement('div');
    grid.className = 'mock-q-grid';
    for (var qi = 0; qi < sec.ids.length; qi++) {
      (function (qid) {
        var mq = mockById[qid];
        var passed = contains(state.mockPassed, qid);
        var fillDraft = state.progFillDrafts[qid];
        var hasFill = fillDraft && fillDraft.values.some(function (value) { return value.trim(); });
        var hasDraft = hasOwn(state.progDrafts, qid) && state.progDrafts[qid] !== mq.starterCode && state.progDrafts[qid].trim().length > 0;
        var card = document.createElement('button');
        card.type = 'button';
        card.className = 'mock-q-card' + (passed ? ' is-passed' : '');

        var num = document.createElement('span');
        num.className = 'set-num';
        num.textContent = mq.codeId;

        var info = document.createElement('div');
        info.className = 'set-info';
        var titleEl = document.createElement('div');
        titleEl.className = 'set-name';
        titleEl.textContent = mq.title.replace(/^D\d+[：:]\s*/, '');

        var sub = document.createElement('div');
        sub.className = 'set-sub';
        var pill = document.createElement('span');
        pill.className = 'mock-score-pill';
        pill.textContent = passed ? ('✓ 已得分 +' + mq.score + '分') : (mq.score + ' 分');
        var stTxt = document.createElement('span');
        stTxt.textContent = passed ? '已通过' : hasFill ? '填空已保存' : hasDraft ? '已保存代码草稿' : '未作答';
        if (!passed && state.progErrors[qid]) {
          pill.textContent = roundedScore(partialScore(mq)) + ' / ' + mq.score + ' 分';
          stTxt.textContent = '待重练';
        }
        sub.appendChild(pill);
        sub.appendChild(stTxt);

        info.appendChild(titleEl);
        info.appendChild(sub);
        var tail = document.createElement('span');
        tail.className = 'set-tail';
        tail.innerHTML = SVG_CHEVRON;

        card.appendChild(num);
        card.appendChild(info);
        card.appendChild(tail);
        card.addEventListener('click', function () {
          var idx = allIds.indexOf(qid);
          startMockSession(idx === -1 ? 0 : idx);
        });
        grid.appendChild(card);
      })(sec.ids[qi]);
    }
    block.appendChild(grid);
    secNodes.push(block);
  }
  setChildren(wrap, secNodes);
}

function buildOptionOrder(ids) {
  var map = {};
  if (!state.prefs.shuffleOptions) return map;
  for (var i = 0; i < ids.length; i++) map[ids[i]] = shuffle([0, 1, 2, 3]);
  return map;
}
function getOrderForQuestion(a, qid) {
  if (a.optionOrder && Array.isArray(a.optionOrder[qid]) && a.optionOrder[qid].length === 4) return a.optionOrder[qid];
  return [0, 1, 2, 3];
}

function makeMcqSession(sessionMode, ids) {
  return {
    mode: sessionMode,
    ids: ids,
    index: 0,
    answers: {},
    flags: [],
    finished: false,
    optionOrder: buildOptionOrder(ids),
    startedAt: sessionMode === 'exam' ? Date.now() : 0,
    elapsedSec: 0
  };
}

function activateMcqSession(key, session) {
  if (autoNextTimer) clearTimeout(autoNextTimer);
  autoNextTimer = null;
  state.activeKey = key;
  state.active = state.sessions[key] = session;
  navFilter = 'all';
  save();
  openSession();
}

function chooseMcqSession(key, saved, startNew, summary, redoLabel) {
  if (!saved) {
    startNew();
    return;
  }

  openModal(modeTitle(saved), function (body) {
    var detail = document.createElement('p');
    detail.className = 'modal-desc';
    detail.textContent = summary || (saved.finished ? '上轮已完成，可查看成绩或重新开始。' :
      '已答 ' + Object.keys(saved.answers).length + ' / ' + saved.ids.length + ' 题。');
    var actions = document.createElement('div');
    actions.className = 'modal-actions';
    var redo = makeButton(redoLabel || (saved.finished ? '再做一轮' : '重新开始本轮'), 'btn', 'mcq-action', 'redo');
    var resumeLabel = saved.finished ? (saved.mode === 'single' ? '查看上次作答' : '查看上次成绩') : '继续第 ' + (saved.index + 1) + ' 题';
    var resume = makeButton(resumeLabel, 'btn primary', 'mcq-action', 'resume');
    redo.addEventListener('click', function () { closeModal(); startNew(); });
    resume.addEventListener('click', function () { closeModal(); activateMcqSession(key, saved); });
    actions.appendChild(redo);
    actions.appendChild(resume);
    body.appendChild(detail);
    body.appendChild(actions);
  });
}

function startSession(sessionMode, ids) {
  if (!ids.length) return;
  var key = mcqSessionKey(sessionMode, ids);
  chooseMcqSession(key, state.sessions[key], function () {
    activateMcqSession(key, makeMcqSession(sessionMode, ids));
  }, '', sessionMode === 'chapter' ? '重做本题集' : '');
}

function startSingleQuestion(id) {
  var key = 'single:' + id;
  var saved = state.sessions[key];
  if ((!saved || saved.finished) && hasOwn(state.lastAnswers, id) && (!saved || saved.answers[id] !== state.lastAnswers[id])) {
    saved = makeMcqSession('single', [id]);
    saved.answers[id] = state.lastAnswers[id];
    saved.finished = true;
  }
  chooseMcqSession(key, saved, function () {
    activateMcqSession(key, makeMcqSession('single', [id]));
  }, saved && saved.finished ? '可以查看上次作答或单独重做这道题。' : '', '重做此题');
}

function openSession(fromHistory) {
  if (!state.active) return;
  if (fromHistory !== true) recordStudyNavigation('mcq');
  studyKind = 'mcq';
  $('home').hidden = true;
  $('study').hidden = false;
  $('mobile-bar').hidden = false;
  $('brand').hidden = true;
  $('top-study-left').hidden = false;
  $('top-progress-track').hidden = false;
  document.body.className = 'in-study mcq-study';

  if (state.active.mode === 'exam' && !state.active.finished) {
    if (!state.active.startedAt) state.active.startedAt = Date.now();
    stopExamTimer();
    examTimerHandle = setInterval(updateTimerDisplay, 1000);
  }
  renderStudy();
  if (state.prefs.mcqPage) scrollToMcqPageQuestion(state.active);
  else window.scrollTo(0, 0);
}

function reviewMatch(q, a, kind) {
  var ans = a.answers[q.id];
  if (kind === 'blank') return !ans;
  return Boolean(ans && ans !== q.answer);
}

function mcqGradeMode() {
  return state.prefs.mcqGrade || 'instant';
}

function fillMcqQuestion(a, q, view) {
  var recorded = a.answers[q.id] || '';
  var pickedOrig = recorded || (a.pendingAnswers && a.pendingAnswers[q.id]) || '';
  var reveal = Boolean(a.finished || (a.mode !== 'exam' && recorded));
  var order = getOrderForQuestion(a, q.id);
  var mayRunCode = a.mode === 'exam' ? a.finished : Boolean(recorded);
  var runAction = {
    lockedLabel: mayRunCode ? '' : (a.mode === 'exam' ? '交卷后可运行' : '答题后可运行'),
    isCurrent: function () {
      return studyKind === 'mcq' && !$('study').hidden && state.active === a &&
        (state.prefs.mcqPage || a.ids[a.index] === q.id);
    }
  };
  view.stem.innerHTML = q.stem;
  decorateCode(view.stem, runAction);

  var optNodes = [];
  for (var i = 0; i < 4; i++) {
    var origIdx = order[i];
    var origLetter = LETTERS[origIdx];
    var good = reveal && origLetter === q.answer;
    var bad = reveal && recorded === origLetter && origLetter !== q.answer;
    var isPicked = pickedOrig === origLetter;

    var row = document.createElement('div');
    row.className = 'option' + (reveal ? ' locked' : '') +
      (good ? ' good' : bad ? ' bad' : isPicked ? ' choice' : '');
    row.setAttribute('data-pick-orig', origLetter);

    var pick = makeButton(LETTERS[i], 'letter', 'answer', origLetter);
    pick.setAttribute('aria-pressed', String(isPicked));
    pick.setAttribute('aria-disabled', String(reveal));

    var body = document.createElement('div');
    body.className = 'option-body';
    body.innerHTML = q.options[origIdx];
    if (good || bad) {
      var st = document.createElement('span');
      st.className = 'option-state';
      st.innerHTML = good ? (SVG_CHECK + ' 正确答案') : (SVG_CROSS + ' 你的选择');
      body.appendChild(st);
    }
    row.appendChild(pick);
    row.appendChild(body);
    decorateCode(body, runAction);
    optNodes.push(row);
  }
  setChildren(view.options, optNodes);
  view.confirm.hidden = reveal || (a.mode === 'exam' || mcqGradeMode() !== 'confirm');
  view.confirm.disabled = !pickedOrig;
  showFeedback(view.feedback, q, recorded, reveal, order);
}

var mcqPageSession = null;
var mcqPageFinished = false;
var mcqPageGrade = '';
var mcqPageCards = [];
var mcqPageCurrent = null;
var mcqPageFrame = 0;

function mcqSource(q) {
  return '题集 ' + q.set + ' · ' + chapters[q.set - 1] + ' · 第 ' + q.number + ' 题';
}

function updateMcqActions(a, q, actions) {
  var marked = contains(a.flags, q.id);
  var starred = contains(state.stars, q.id);
  var inWrong = contains(state.wrong, q.id);
  actions.flag.hidden = a.mode !== 'exam' || a.finished;
  actions.flag.setAttribute('aria-pressed', String(marked));
  actions.flag.textContent = marked ? '⚑ 已标记' : '⚑ 标记';
  actions.star.setAttribute('aria-pressed', String(starred));
  actions.star.textContent = starred ? '★ 已收藏' : '☆ 收藏';
  actions.wrong.setAttribute('aria-pressed', String(inWrong));
  actions.wrong.textContent = inWrong ? '✓ 已在错题本' : '+ 错题';
}

function createMcqPageCard(q, index) {
  var el = document.createElement('section');
  el.className = 'mcq-page-question';
  el.dataset.mcqIndex = index;
  var meta = document.createElement('div');
  meta.className = 'q-meta';
  var title = document.createElement('span');
  title.className = 'tag-pill';
  title.textContent = (index + 1) + '. ' + mcqSource(q);
  meta.appendChild(title);
  var tools = document.createElement('div');
  tools.className = 'q-meta-btns';
  var actions = {
    flag: makeButton('标记', 'chip-btn is-amber', 'mcq-action', 'flag'),
    wrong: makeButton('错题', 'chip-btn is-rose', 'mcq-action', 'toggle-wrong-btn'),
    star: makeButton('收藏', 'chip-btn is-amber', 'mcq-action', 'bookmark')
  };
  tools.appendChild(makeButton('复制问AI', 'chip-btn is-indigo', 'mcq-action', 'copy-ai-btn'));
  tools.appendChild(actions.flag);
  tools.appendChild(actions.wrong);
  tools.appendChild(actions.star);
  meta.appendChild(tools);
  var stem = document.createElement('div');
  stem.className = 'stem';
  stem.setAttribute('role', 'heading');
  stem.setAttribute('aria-level', '2');
  var options = document.createElement('div');
  options.className = 'options';
  options.setAttribute('role', 'group');
  options.setAttribute('aria-label', '第 ' + (index + 1) + ' 题选项');
  var confirm = makeButton('确认答案', 'btn primary sm mcq-confirm', 'confirm-mcq', '1');
  var feedback = document.createElement('div');
  feedback.className = 'feedback';
  feedback.setAttribute('role', 'status');
  el.appendChild(meta);
  el.appendChild(stem);
  el.appendChild(options);
  el.appendChild(confirm);
  el.appendChild(feedback);
  return { el: el, stem: stem, options: options, confirm: confirm, feedback: feedback, actions: actions };
}

function updateMcqPosition(a) {
  if (state.prefs.mcqPage) {
    if (mcqPageCurrent) mcqPageCurrent.classList.remove('is-current');
    mcqPageCurrent = mcqPageCards[a.index].el;
    mcqPageCurrent.classList.add('is-current');
  }
  $('position-text').textContent = '第 ' + (a.index + 1) + ' / ' + a.ids.length + ' 题';
  $('previous').disabled = $('m-prev').disabled = a.index === 0;
  $('next').disabled = $('m-next').disabled = Boolean(a.finished && a.index === a.ids.length - 1 && a.mode !== 'single');
  $('next').textContent = $('m-next').textContent = a.index + 1 < a.ids.length ? '下一题 ›' :
    (a.mode === 'exam' ? '交卷' : a.mode === 'single' && a.finished ? '重做此题' : '结束本轮');
  $('m-sheet').textContent = '答题卡 ' + (a.index + 1) + '/' + a.ids.length;
}

function renderMcqPage(a) {
  var grade = mcqGradeMode();
  if (mcqPageSession !== a || mcqPageFinished !== a.finished || mcqPageGrade !== grade) {
    mcqPageSession = a;
    mcqPageFinished = a.finished;
    mcqPageGrade = grade;
    mcqPageCards = a.ids.map(function (id, index) {
      var q = byId[id];
      var view = createMcqPageCard(q, index);
      fillMcqQuestion(a, q, view);
      updateMcqActions(a, q, view.actions);
      return view;
    });
    setChildren($('mcq-page-list'), mcqPageCards.map(function (view) { return view.el; }));
  } else {
    var q = byId[a.ids[a.index]];
    var view = mcqPageCards[a.index];
    var activeElement = document.activeElement;
    var focusedLetter = view.options.contains(activeElement) && activeElement.getAttribute('data-answer');
    fillMcqQuestion(a, q, view);
    updateMcqActions(a, q, view.actions);
    if (focusedLetter) view.options.querySelector('[data-answer="' + focusedLetter + '"]').focus({ preventScroll: true });
  }
  updateMcqPosition(a);
}

function scrollToMcqPageQuestion(a) {
  if (state.prefs.mcqPage && mcqPageCards[a.index]) mcqPageCards[a.index].el.scrollIntoView({ block: 'start' });
}

function trackMcqPageScroll() {
  if (mcqPageFrame || !state.prefs.mcqPage || studyKind !== 'mcq' || $('study').hidden) return;
  mcqPageFrame = requestAnimationFrame(function () {
    mcqPageFrame = 0;
    var a = state.active;
    if (!state.prefs.mcqPage || studyKind !== 'mcq' || $('study').hidden || !a || mcqPageSession !== a) return;
    var toolbar = $('study-heading');
    var edge = Math.max(toolbar.getBoundingClientRect().bottom, document.querySelector('.topbar').offsetHeight + toolbar.offsetHeight) + 16;
    var current = mcqPageCards[a.index].el.getBoundingClientRect();
    if (current.bottom >= edge && current.top < window.innerHeight - 100) return;
    var low = 0;
    var high = mcqPageCards.length - 1;
    while (low < high) {
      var mid = Math.floor((low + high) / 2);
      if (mcqPageCards[mid].el.getBoundingClientRect().bottom < edge) low = mid + 1;
      else high = mid;
    }
    if (low === a.index) return;
    a.index = low;
    updateMcqPosition(a);
    scheduleDraftSave();
    refreshVisibleNav();
  });
}


function showFeedback(el, q, pickedOrig, reveal, order) {
  el.hidden = !reveal;
  setChildren(el, []);
  if (!reveal) return;
  var dispCorrectLetter = LETTERS[order.indexOf(LETTERS.indexOf(q.answer))];
  var pickedDispLetter = pickedOrig ? LETTERS[order.indexOf(LETTERS.indexOf(pickedOrig))] : '';
  var isShuffled = !(order[0] === 0 && order[1] === 1 && order[2] === 2 && order[3] === 3);
  var suffix = isShuffled ? '（原选项 ' + q.answer + '）' : '';

  el.setAttribute('data-tone', (pickedOrig && pickedOrig !== q.answer) ? 'bad' : 'normal');
  var titleDiv = document.createElement('div');
  titleDiv.className = 'feedback-title';
  if (!pickedOrig) titleDiv.textContent = '未作答 · 正确答案 ' + dispCorrectLetter + suffix;
  else if (pickedOrig === q.answer) titleDiv.textContent = '回答正确 · 正确答案 ' + dispCorrectLetter + suffix;
  else titleDiv.textContent = '回答错误 · 你的选择 ' + pickedDispLetter + ' · 正确答案 ' + dispCorrectLetter + suffix;
  el.appendChild(titleDiv);

  if (q.explanation) {
    var expP = document.createElement('p');
    expP.className = 'feedback-exp';
    var expLbl = document.createElement('strong');
    expLbl.textContent = '解析：';
    expP.appendChild(expLbl);
    expP.appendChild(document.createTextNode(q.explanation));
    el.appendChild(expP);
  }
  if (q.note) {
    var noteP = document.createElement('p');
    noteP.className = 'feedback-note';
    var noteLbl = document.createElement('strong');
    noteLbl.textContent = '校对备注：';
    noteP.appendChild(noteLbl);
    noteP.appendChild(document.createTextNode(q.note));
    el.appendChild(noteP);
  }
}

function renderResult(a) {
  $('result').hidden = !a.finished || a.mode === 'single';
  if ($('result').hidden) return;
  var total = a.ids.length;
  var answered = Object.keys(a.answers).length;
  var wrong = 0;
  for (var i = 0; i < a.ids.length; i++) {
    if (reviewMatch(byId[a.ids[i]], a, 'wrong')) wrong++;
  }
  var right = answered - wrong;
  var blank = total - answered;
  var score = Math.round(right * 1000 / total) / 10;

  var statList = [
    [score + ' 分', '百分制'],
    [String(right), '答对'],
    [String(wrong), '答错'],
    [a.mode === 'exam' ? formatDuration(a.elapsedSec || 0) : String(blank), a.mode === 'exam' ? '用时' : '未答']
  ];
  var statNodes = [];
  for (var j = 0; j < statList.length; j++) {
    var box = document.createElement('div');
    box.className = 'stat-cell';
    var strong = document.createElement('strong');
    strong.textContent = statList[j][0];
    var sp = document.createElement('span');
    sp.textContent = statList[j][1];
    box.appendChild(strong);
    box.appendChild(sp);
    statNodes.push(box);
  }
  setChildren($('stats'), statNodes);
  $('review-wrong').disabled = !wrong;
  $('review-blank').disabled = !blank;
  $('retry-session-wrong').disabled = !wrong;
}

function renderStudy() {
  if (studyKind === 'prog') {
    renderProgStudy();
    return;
  }
  var a = state.active;
  var isExam = a.mode === 'exam';
  var q = byId[a.ids[a.index]];
  var answered = Object.keys(a.answers).length;
  var whole = Boolean(state.prefs.mcqPage);
  $('mcq-view-tools').hidden = false;
  var layoutButton = $('mcq-view-layout');
  layoutButton.textContent = whole ? '单题' : '整页';
  layoutButton.setAttribute('aria-label', whole ? '切换到单题' : '切换到整页');
  $('mcq-view-grade').value = mcqGradeMode();
  $('mcq-view-grade').disabled = isExam;
  $('mcq-view-grade').hidden = isExam;
  $('mcq-exam-grade').hidden = !isExam;
  updateMcqToolbarOffset();
  $('question-card').classList.toggle('mcq-page-active', whole);
  $('mcq-single-content').hidden = whole;
  $('mcq-page-list').hidden = !whole;
  $('mcq-study-body').hidden = false;
  $('prog-study-body').hidden = true;
  $('toggle-wrong-btn').hidden = false;
  $('bookmark').hidden = false;
  $('prog-master-btn').hidden = true;
  $('prog-review-btn').hidden = true;
  $('prog-star-btn').hidden = true;
  $('nav-filters').hidden = false;
  $('shortcuts-hint').hidden = false;
  $('nav-drawer-title').textContent = '答题卡';

  $('study-title').textContent = modeTitle(a);
  $('status-text').textContent = (a.finished ? '已完成' : '已作答') + ' ' + answered + ' / ' + a.ids.length;
  $('position-text').textContent = '第 ' + (a.index + 1) + ' / ' + a.ids.length + ' 题';
  $('top-progress-fill').style.width = Math.round(answered * 100 / a.ids.length) + '%';
  updateTimerDisplay();

  $('finish').hidden = a.finished;
  $('finish').textContent = isExam ? '交卷' : '结束本轮';
  $('source').textContent = mcqSource(q);
  updateMcqActions(a, q, { flag: $('flag'), star: $('bookmark'), wrong: $('toggle-wrong-btn') });
  if (whole) {
    renderMcqPage(a);
  } else {
    if (mcqPageSession) {
      mcqPageSession = null;
      mcqPageCards = [];
      mcqPageCurrent = null;
      setChildren($('mcq-page-list'), []);
    }
    var option = document.activeElement;
    var focusedLetter = $('options').contains(option) && option.getAttribute('data-answer');
    fillMcqQuestion(a, q, {
      stem: $('stem'), options: $('options'), confirm: $('mcq-confirm'), feedback: $('feedback')
    });
    if (focusedLetter) $('options').querySelector('[data-answer="' + focusedLetter + '"]').focus({ preventScroll: true });
    updateMcqPosition(a);
  }

  renderResult(a);
  refreshVisibleNav();
}

function renderNav(a) {
  var filterBtns = $('nav-filters').querySelectorAll('[data-nav-filter]');
  for (var fi = 0; fi < filterBtns.length; fi++) {
    var fval = filterBtns[fi].getAttribute('data-nav-filter');
    filterBtns[fi].className = 'nav-chip' + (navFilter === fval ? ' is-active' : '');
  }
  var nav = $('nav');
  var scroll = nav.scrollTop;
  var nodes = [];
  for (var i = 0; i < a.ids.length; i++) {
    var id = a.ids[i];
    var picked = a.answers[id];
    var visible = a.finished || a.mode !== 'exam';
    var isWrong = Boolean(picked && visible && picked !== byId[id].answer);
    var marked = contains(a.flags, id);
    if (navFilter === 'blank' && picked) continue;
    if (navFilter === 'wrong' && !isWrong) continue;
    if (navFilter === 'flag' && !marked) continue;
    var pending = a.pendingAnswers && a.pendingAnswers[id];
    var status = pending || (picked && !visible) ? 'answered' : !picked ? '' :
      (picked === byId[id].answer ? 'right' : 'incorrect');
    var el = makeButton(String(i + 1), 'nav-item ' + status + (marked ? ' flagged' : ''), 'index', i);
    if (i === a.index) el.setAttribute('aria-current', 'true');
    nodes.push(el);
  }
  if (!nodes.length) {
    var empty = document.createElement('p');
    empty.className = 'muted';
    empty.style.gridColumn = '1 / -1';
    empty.textContent = '该筛选下暂无题目';
    nodes.push(empty);
  }
  setChildren(nav, nodes);
  nav.scrollTop = scroll;
  $('nav-legend').textContent = (a.mode === 'exam' && !a.finished)
    ? '蓝底已答 · 白底未答 · 橙点已标记'
    : '绿底正确 · 红底错误 · 蓝底待确认 · 白底未选';
}

function recordMcqAnswer(id, letter) {
  if (!letter) return;
  state.lastAnswers[id] = letter;
  if (letter !== byId[id].answer) state.wrong = setMembership(state.wrong, id, true);
  else if (state.prefs.autoRemoveWrong) state.wrong = setMembership(state.wrong, id, false);
}

function choose(origLetter) {
  if (studyKind !== 'mcq') return;
  var a = state.active;
  if (!a || a.finished || !contains(LETTERS, origLetter)) return;
  var id = a.ids[a.index];
  if (a.mode !== 'exam') {
    if (a.answers[id]) return;
    var grade = mcqGradeMode();
    if (grade === 'confirm' || (grade === 'repeat' && !(a.pendingAnswers && a.pendingAnswers[id] === origLetter))) {
      if (!a.pendingAnswers) a.pendingAnswers = Object.create(null);
      a.pendingAnswers[id] = origLetter;
      save();
      renderStudy();
      return;
    }
  }
  commitMcqAnswer(a, id, origLetter);
}

function commitMcqAnswer(a, id, origLetter) {
  if (a.pendingAnswers) {
    delete a.pendingAnswers[id];
    if (!Object.keys(a.pendingAnswers).length) delete a.pendingAnswers;
  }
  a.answers[id] = origLetter;
  state.solved = setMembership(state.solved, id, true);
  if (a.mode !== 'exam') recordMcqAnswer(id, origLetter);
  if (a.mode === 'single') a.finished = true;
  save();
  renderStudy();

  if (a.mode !== 'exam' && origLetter === byId[id].answer && state.prefs.autoNext &&
      !state.prefs.mcqPage && a.index + 1 < a.ids.length) {
    if (autoNextTimer) clearTimeout(autoNextTimer);
    autoNextTimer = setTimeout(function () {
      autoNextTimer = null;
      if (state.active === a && !a.finished && !state.prefs.mcqPage && a.ids[a.index] === id) jump(a.index + 1);
    }, 550);
  }
}

function jump(index) {
  if (autoNextTimer) { clearTimeout(autoNextTimer); autoNextTimer = null; }
  if (studyKind === 'prog') {
    var p = state.progActive;
    if (!p || index < 0 || index >= p.ids.length) return;
    cancelOjPending();
    flushDraftSave();
    p.index = index;
    save();
    renderProgStudy();
    if ($('question-card').getBoundingClientRect().top < 64) window.scrollTo(0, 0);
    return;
  }
  var a = state.active;
  if (!a || index < 0 || index >= a.ids.length) return;
  a.index = index;
  save();
  renderStudy();
  if (state.prefs.mcqPage) scrollToMcqPageQuestion(a);
  else if ($('question-card').getBoundingClientRect().top < 64) window.scrollTo(0, 0);
}

function finish() {
  if (studyKind !== 'mcq') return;
  var a = state.active;
  if (!a || a.finished) return;
  var blank = a.ids.length - Object.keys(a.answers).length;
  var doFinish = function () {
    stopExamTimer();
    if (autoNextTimer) { clearTimeout(autoNextTimer); autoNextTimer = null; }
    if (a.mode === 'exam' && a.startedAt) {
      a.elapsedSec = Math.max(a.elapsedSec || 0, Math.floor((Date.now() - a.startedAt) / 1000));
    }
    a.finished = true;
    delete a.pendingAnswers;
    if (a.mode === 'exam') {
      for (var i = 0; i < a.ids.length; i++) {
        var id = a.ids[i];
        recordMcqAnswer(id, a.answers[id]);
      }
    }
    save();
    renderStudy();
    window.scrollTo(0, 0);
  };
  if (blank > 0) {
    askConfirm(
      a.mode === 'exam' ? '确认交卷？' : '确认结束本轮？',
      '还有 ' + blank + (a.pendingAnswers ? ' 题未完成作答，未确认的选择将按未答处理。' : ' 题未作答。') + '确定要' + (a.mode === 'exam' ? '交卷' : '结束本轮') + '吗？',
      doFinish
    );
    return;
  }
  doFinish();
}

function review(kind) {
  var a = state.active;
  for (var step = 1; step <= a.ids.length; step++) {
    var index = (a.index + step) % a.ids.length;
    if (reviewMatch(byId[a.ids[index]], a, kind)) {
      jump(index);
      return;
    }
  }
}

/* 背题搜题 */
function initBrowseFilters() {
  var wrap = $('browse-filters');
  var nodes = [makeButton('全部 400 题', 'filter-pill is-active', 'bset', 0)];
  for (var i = 0; i < chapters.length; i++) {
    nodes.push(makeButton('0' + (i + 1) + ' ' + chapters[i], 'filter-pill', 'bset', i + 1));
  }
  setChildren(wrap, nodes);
}
function stripTags(html) {
  return html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
function getBrowseMatches() {
  var kw = $('browse-search').value.trim().toLowerCase();
  var matches = [];
  for (var i = 0; i < bank.length; i++) {
    var q = bank[i];
    if (browseSet && q.set !== browseSet) continue;
    if (browseScope === 'wrong' && !contains(state.wrong, q.id)) continue;
    if (browseScope === 'star' && !contains(state.stars, q.id)) continue;
    if (kw) {
      var hay = (q.id + ' ' + stripTags(q.stem) + ' ' + q.options.map(stripTags).join(' ') + ' ' + (q.explanation || '') + ' ' + (q.note || '')).toLowerCase();
      if (hay.indexOf(kw) === -1) continue;
    }
    matches.push(q);
  }
  return matches;
}
function renderBrowse() {
  var pills = $('browse-filters').querySelectorAll('[data-bset]');
  for (var pi = 0; pi < pills.length; pi++) {
    var v = parseInt(pills[pi].getAttribute('data-bset'), 10);
    pills[pi].className = 'filter-pill' + (v === browseSet ? ' is-active' : '');
  }
  $('browse-clear-scope').hidden = browseScope === 'all';
  $('browse-clear-scope').textContent = browseScope === 'wrong' ? '错题 · 查看全部' : '收藏 · 查看全部';
  var matches = getBrowseMatches();
  var shown = matches.slice(0, browseLimit);
  $('browse-count').textContent = '匹配 ' + matches.length + ' 题（展示 ' + shown.length + ' 题）';
  $('browse-more').hidden = shown.length >= matches.length;

  var cards = [];
  for (var i = 0; i < shown.length; i++) {
    (function (q) {
      var card = document.createElement('article');
      card.className = 'browse-card';
      var top = document.createElement('div');
      top.className = 'browse-top';
      var tag = document.createElement('span');
      tag.className = 'tag-pill';
      tag.textContent = '题集 ' + q.set + ' · ' + chapters[q.set - 1] + ' · 第 ' + q.number + ' 题';

      var acts = document.createElement('div');
      acts.className = 'q-meta-btns';
      var inWrong = contains(state.wrong, q.id);
      var inStar = contains(state.stars, q.id);
      var wBtn = makeButton(inWrong ? '✓ 已在错题本' : '+ 错题', 'chip-btn is-rose', '', '');
      wBtn.setAttribute('aria-pressed', String(inWrong));
      var sBtn = makeButton(inStar ? '★ 已收藏' : '☆ 收藏', 'chip-btn is-amber', '', '');
      sBtn.setAttribute('aria-pressed', String(inStar));

      wBtn.addEventListener('click', function () {
        var next = !contains(state.wrong, q.id);
        state.wrong = setMembership(state.wrong, q.id, next);
        save();
        wBtn.textContent = next ? '✓ 已在错题本' : '+ 错题';
        wBtn.setAttribute('aria-pressed', String(next));
        updateReviewShortcuts();
        if (browseScope === 'wrong') renderBrowse();
      });
      sBtn.addEventListener('click', function () {
        var next = !contains(state.stars, q.id);
        state.stars = setMembership(state.stars, q.id, next);
        save();
        sBtn.textContent = next ? '★ 已收藏' : '☆ 收藏';
        sBtn.setAttribute('aria-pressed', String(next));
        updateReviewShortcuts();
        if (browseScope === 'star') renderBrowse();
      });
      var practice = makeButton('练习此题', 'chip-btn is-indigo', 'single-question', q.id);
      practice.addEventListener('click', function () { startSingleQuestion(q.id); });
      acts.appendChild(practice);
      acts.appendChild(wBtn);
      acts.appendChild(sBtn);
      top.appendChild(tag);
      top.appendChild(acts);

      var stem = document.createElement('div');
      stem.className = 'stem';
      stem.style.fontSize = '16px';
      stem.innerHTML = q.stem;
      decorateCode(stem);

      var ul = document.createElement('ul');
      ul.className = 'browse-opts';
      var optRows = [];
      for (var k = 0; k < 4; k++) {
        var li = document.createElement('li');
        if (browseShowAns && LETTERS[k] === q.answer) li.className = 'is-ans';
        var keyEl = document.createElement('span');
        keyEl.className = 'browse-opt-k';
        keyEl.textContent = LETTERS[k];
        var valEl = document.createElement('div');
        valEl.style.flex = '1';
        valEl.style.minWidth = '0';
        valEl.innerHTML = q.options[k];
        decorateCode(valEl);
        li.appendChild(keyEl);
        li.appendChild(valEl);
        ul.appendChild(li);
        optRows.push(li);
      }

      var ansBox = document.createElement('div');
      ansBox.className = 'browse-ans';
      function fillAns() {
        var ansIdx = LETTERS.indexOf(q.answer);
        if (ansIdx !== -1 && optRows[ansIdx]) optRows[ansIdx].className = 'is-ans';
        setChildren(ansBox, []);
        var strong = document.createElement('strong');
        strong.textContent = '参考答案：' + q.answer;
        ansBox.appendChild(strong);
        if (q.explanation) {
          var expP = document.createElement('p');
          expP.className = 'browse-ans-exp';
          var expLbl = document.createElement('strong');
          expLbl.textContent = '解析：';
          expP.appendChild(expLbl);
          expP.appendChild(document.createTextNode(q.explanation));
          ansBox.appendChild(expP);
        }
        if (q.note) {
          var p = document.createElement('p');
          p.className = 'browse-ans-note';
          var noteLbl = document.createElement('strong');
          noteLbl.textContent = '校对备注：';
          p.appendChild(noteLbl);
          p.appendChild(document.createTextNode(q.note));
          ansBox.appendChild(p);
        }
      }
      if (browseShowAns) fillAns();
      else {
        var revealBtn = makeButton('点击查看答案与解析', 'btn sm soft', '', '');
        revealBtn.addEventListener('click', fillAns);
        ansBox.appendChild(revealBtn);
      }
      card.appendChild(top);
      card.appendChild(stem);
      card.appendChild(ul);
      card.appendChild(ansBox);
      cards.push(card);
    })(shown[i]);
  }
  setChildren($('browse-list'), cards);
}

/* ========= 频道 2：编程题 ========= */
function retryWrongSlots(q) {
  var draft = getFillDraft(q);
  if (draft.submitted) {
    state.progErrors[q.id].slots.forEach(function (index) {
      if (index >= 0 && index < draft.values.length) draft.values[index] = '';
    });
    draft.submitted = false;
  }
  delete progRunState[q.id + ':fill'];
  save();
}

function renderProgrammingErrors(anchor, mockOnly) {
  var book = $(anchor + '-errors');
  if (!book) {
    book = document.createElement('details');
    book.id = anchor + '-errors';
    book.className = 'oj-io-drawer prog-errors';
    $(anchor).before(book);
  }
  var ids = Object.keys(state.progErrors).filter(function (id) {
    return allProgById[id] && (!mockOnly || mockById[id]);
  });
  var summary = document.createElement('summary');
  summary.textContent = '编程错题本 · ' + ids.length + ' 题';
  setChildren(book, [summary]);
  if (!ids.length) {
    var empty = document.createElement('p');
    empty.textContent = '提交后自动收录错题，答对后自动移出。';
    book.appendChild(empty);
  }
  ids.forEach(function (id) {
    var q = allProgById[id];
    var error = state.progErrors[id];
    var row = document.createElement('div');
    row.className = 'error-row';
    var label = document.createElement('span');
    label.textContent = (q.isMock ? '模拟卷 · ' : '') + q.title + (error.slots.length
      ? ' · 第 ' + error.slots.map(function (i) { return i + 1; }).join('、') + ' 空' : ' · 完整代码');
    row.appendChild(label);
    var retry = makeButton(error.slots.length ? '重练错空' : '修改代码', 'btn soft sm', '', '');
    retry.onclick = function () {
      if (error.slots.length) retryWrongSlots(q);
      else progSolIndex[id] = error.solution || 0;
      startProgSession('编程错题本', [id]);
      if (!error.slots.length) document.querySelector('[data-pmode="run"]').click();
      else focusWrongSlot(q);
    };
    row.appendChild(retry);
    book.appendChild(row);
  });
}

function focusWrongSlot(q) {
  var inputs = document.querySelectorAll('.fill-input');
  var first = inputs[state.progErrors[q.id].slots[0]];
  if (first) first.focus();
}

function renderProgHome() {
  renderProgrammingErrors('prog-topics-grid', false);
  var mastered = state.progMastered.length;
  var circ = 2 * Math.PI * 35;
  $('prog-hero-solved').textContent = String(mastered);
  $('prog-hero-ring').style.strokeDashoffset = String(circ * (1 - mastered / progData.questions.length));

  $('prog-review-count').textContent = String(state.progReview.length);
  $('prog-star-count').textContent = String(state.progStars.length);
  $('prog-start-review').disabled = !state.progReview.length;
  $('prog-start-star').disabled = !state.progStars.length;

  var pa = state.progActive;
  $('prog-resume-strip').hidden = !pa;
  if (pa) {
    $('prog-resume-sub').textContent = (pa.title || '编程练习') + ' · 第 ' + (pa.index + 1) + ' / ' + pa.ids.length + ' 题';
  }

  var kw = $('prog-search').value.trim().toLowerCase();
  if (kw) {
    $('prog-topics-grid').hidden = true;
    $('prog-search-results').hidden = false;
    var hits = [];
    for (var i = 0; i < progData.questions.length; i++) {
      var q = progData.questions[i];
      var hay = (q.title + ' ' + q.prompt + ' ' + q.tags.join(' ') + ' ' + q.solutions[0].code).toLowerCase();
      if (hay.indexOf(kw) === -1) continue;
      (function (item) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'prog-search-item';
        var left = document.createElement('div');
        left.style.minWidth = '0';
        var t = document.createElement('div');
        t.style.fontWeight = '700';
        t.textContent = progTopicById[item.topic].name + ' · ' + item.title;
        var s = document.createElement('div');
        s.className = 'muted';
        s.style.fontSize = '12.5px';
        s.textContent = item.tags.join(' · ');
        left.appendChild(t);
        left.appendChild(s);
        var arr = document.createElement('span');
        arr.className = 'set-tail';
        arr.innerHTML = SVG_CHEVRON;
        btn.appendChild(left);
        btn.appendChild(arr);
        btn.addEventListener('click', function () {
          startProgSession('搜索：' + item.title, [item.id]);
        });
        hits.push(btn);
      })(q);
    }
    if (!hits.length) {
      var none = document.createElement('p');
      none.className = 'muted';
      none.textContent = '未找到匹配的编程题';
      hits.push(none);
    }
    setChildren($('prog-search-results'), hits);
    return;
  }

  $('prog-topics-grid').hidden = false;
  $('prog-search-results').hidden = true;

  var topicCards = [];
  for (var ti2 = 0; ti2 < progData.topics.length; ti2++) {
    (function (topic) {
      var total = 0;
      var done = 0;
      var rev = 0;
      var ids = [];
      for (var j = 0; j < progData.questions.length; j++) {
        var qq = progData.questions[j];
        if (qq.topic === topic.id) {
          total++;
          ids.push(qq.id);
          if (contains(state.progMastered, qq.id)) done++;
          if (contains(state.progReview, qq.id)) rev++;
        }
      }
      var card = document.createElement('button');
      card.type = 'button';
      card.className = 'set-card';

      var num = document.createElement('span');
      num.className = 'set-num';
      num.textContent = 'P' + topic.id;

      var info = document.createElement('div');
      info.className = 'set-info';
      var nameEl = document.createElement('div');
      nameEl.className = 'set-name';
      nameEl.textContent = topic.name;

      var sub = document.createElement('div');
      sub.className = 'set-sub';
      var s1 = document.createElement('span');
      s1.textContent = total + ' 题 · 已掌握 ' + done;
      sub.appendChild(s1);
      if (rev > 0) {
        var sr = document.createElement('span');
        sr.className = 'set-wrong-dot';
        sr.textContent = '待复习 ' + rev;
        sub.appendChild(sr);
      }

      var bar = document.createElement('div');
      bar.className = 'mini-bar';
      var fill = document.createElement('div');
      fill.className = 'mini-bar-fill';
      fill.style.width = Math.round(done * 100 / total) + '%';
      bar.appendChild(fill);

      info.appendChild(nameEl);
      info.appendChild(sub);
      info.appendChild(bar);

      var tail = document.createElement('span');
      tail.className = 'set-tail';
      tail.innerHTML = SVG_CHEVRON;

      card.appendChild(num);
      card.appendChild(info);
      card.appendChild(tail);

      card.addEventListener('click', function () {
        startProgSession(topic.name, progOrder === 'shuffle' ? shuffle(ids) : ids);
      });
      topicCards.push(card);
    })(progData.topics[ti2]);
  }
  setChildren($('prog-topics-grid'), topicCards);
}

function startProgSession(title, ids) {
  if (!ids.length) return;
  state.progActive = { title: title, ids: ids, index: 0 };
  save();
  openProgSession();
}

function openProgSession(fromHistory) {
  if (!state.progActive) return;
  if (!progData) {
    var session = state.progActive;
    var revision = practiceNavigationRevision;
    ensureProgData().then(function () {
      if (state.progActive === session && revision === practiceNavigationRevision) {
        openProgSession(fromHistory);
      }
    }, function () { showToast('题库加载失败，请重试'); });
    return;
  }
  if (fromHistory !== true) recordStudyNavigation('prog');
  stopExamTimer();
  studyKind = 'prog';
  $('home').hidden = true;
  $('study').hidden = false;
  $('mobile-bar').hidden = false;
  $('brand').hidden = true;
  $('top-study-left').hidden = false;
  $('top-progress-track').hidden = false;
  $('finish').hidden = true;
  $('result').hidden = true;
  document.body.className = 'in-study';
  updateTimerDisplay();
  displayedProgId = null;
  renderProgStudy();
  loadPythonRuntime().catch(function () {});
  window.scrollTo(0, 0);
}

function fillFromMockTemplate(starterCode, referenceSlots) {
  var parts = [];
  var slots = [];
  var tail = '';
  starterCode.split('\n').forEach(function (line, index) {
    if (index) tail += '\n';
    if (/^\s*#/.test(line)) {
      // The instruction mentions the marker, but the comment itself is not an answer field.
      tail += line.replace(/请同学们将代码段写入 \.{6} 处/, '请在标出的空位填写 Python 代码');
      return;
    }
    var fragments = line.split('......');
    for (var i = 0; i < fragments.length - 1; i++) {
      var block = fragments.length === 2 && !fragments[0].trim() && !fragments[1].trim();
      var slot = Object.assign({}, referenceSlots[slots.length]);
      if (block) slot.indent = fragments[0];
      else tail += fragments[i];
      parts.push(tail);
      slots.push(slot);
      tail = '';
    }
    tail += fragments[fragments.length - 1];
  });
  parts.push(tail);
  return { parts: parts, slots: slots };
}

// 旧题库这几道题的最后两空现共用一个多行输入框。
function mergedSlotIndex(id) {
  if (id === 'p5-3') return 1;
  return ['p2-6', 'p2-7', 'p4-8', 'p4-11'].includes(id) ? 0 : -1;
}

function mergeOldAnswers(id, first, second) {
  if (!first.trim() && !second.trim()) return '';
  function block(value, indent) {
    return assembleFillCode({ parts: ['', ''], slots: [{ indent: indent }] }, [value]);
  }
  switch (id) {
    case 'p2-7': return 'for i in ' + first + ':\n' + block(second, '    ');
    case 'p4-8': return 'b = ' + first + '\n' + block(second, '');
    case 'p4-11': return 'sn = ' + first + '\nprint(' + second + ')';
    case 'p5-3': return block(first, '') + '\nprint(' + second + ')';
    default: return [block(first, ''), block(second, '')].join('\n').trimEnd();
  }
}

function getFillDraft(q) {
  var draft = state.progFillDrafts[q.id];
  var revision = q.fill.revision || 1;
  if (q.id === 'p2-8' && draft && draft.values.length === 3) {
    var old = draft.values[2];
    var match = old.match(/(\{[^{}]*\})\s*["']\s*\.format\s*\((.*)\)\s*$/);
    if (old.trim()) draft.previous = draft.values.slice();
    draft.values.splice(2, 1, match ? match[1] : '', match ? match[2].trim() : '');
    draft.revision = revision;
    draft.submitted = false;
    scheduleDraftSave();
  }
  var index = mergedSlotIndex(q.id);
  if (draft && index >= 0 && draft.values.length === index + 2) {
    var merged = mergeOldAnswers(q.id, draft.values[index], draft.values[index + 1]);
    draft.values.splice(index, 2, merged);
    draft.revision = revision;
    draft.submitted = false;
    scheduleDraftSave();
  }
  if (!draft || draft.revision !== revision || draft.values.length !== q.fill.slots.length) {
    var previous = draft ? draft.values : [];
    draft = {
      values: q.fill.slots.map(function () { return ''; }),
      submitted: false,
      revision: revision,
      previous: previous
    };
    state.progFillDrafts[q.id] = draft;
  }
  return draft;
}

function assembleFillCode(fill, values) {
  var code = fill.parts[0];
  for (var i = 0; i < fill.slots.length; i++) {
    var slot = fill.slots[i];
    var value = values[i];
    if (hasOwn(slot, 'indent')) {
      value = value.replace(/^(?:[ \t]*\n)+|\n[\s]*$/g, '');
      var lines = value.split('\n').map(function (line) {
        return line.replace(/^[ \t]+/, function (indent) { return indent.replace(/\t/g, '    '); });
      });
      var baseIndent = Infinity;
      lines.forEach(function (line) {
        if (line.trim()) baseIndent = Math.min(baseIndent, line.match(/^ */)[0].length);
      });
      value = lines.map(function (line) {
        return line.trim() ? slot.indent + line.slice(baseIndent) : '';
      }).join('\n');
    }
    code += value + fill.parts[i + 1];
  }
  return code;
}

function buildFillReference(q) {
  return assembleFillCode(q.fill, q.fill.slots.map(function (slot) { return slot.answer; }));
}

function renderFillEditor(q, stage, rs) {
  var fill = q.fill;
  var draft = getFillDraft(q);
  var wrap = document.createElement('div');
  wrap.className = 'code-wrap fill-editor';
  var head = document.createElement('div');
  head.className = 'code-head';
  var title = document.createElement('strong');
  var mock = q.isMock ? q : mockById[fill.mockId];
  title.textContent = (q.isMock ? '原卷填空 · ' + q.codeId : mock ? (q.id === 'p2-8' ? '分步练习 · ' : '模拟卷同款 · ') + mock.codeId : '预测填空') + ' · ' + fill.slots.length + ' 空';
  head.appendChild(title);
  var restart = makeButton('重做本题', 'copy-btn', '', '');
  restart.hidden = !draft.submitted && !draft.values.some(function (value) { return value.trim(); });
  restart.addEventListener('click', function () {
    if (!window.confirm('清空本题的填空答案，重新开始？')) return;
    cancelOjPending();
    draft.values = fill.slots.map(function () { return ''; });
    draft.submitted = false;
    delete progRunState[q.id + ':fill'];
    save();
    renderProgCodeStage(q);
    stage.querySelector('.fill-input').focus();
  });
  head.appendChild(restart);
  wrap.appendChild(head);

  var pre = document.createElement('pre');
  if (q.id === 'p2-8') pre.className = 'format-practice';
  var codeEl = document.createElement('code');
  var submittedValues = [];
  var explanations = document.createElement('section');
  explanations.className = 'fill-explanations';
  explanations.hidden = !draft.submitted;
  var heading = document.createElement('h3');
  heading.textContent = '逐空解析';
  explanations.appendChild(heading);

  var fullReference = document.createElement('details');
  fullReference.className = 'oj-io-drawer';
  fullReference.hidden = !draft.submitted;
  var referenceLabel = document.createElement('summary');
  referenceLabel.textContent = '展开完整参考程序';
  fullReference.appendChild(referenceLabel);
  fullReference.appendChild(buildCodeCard(buildFillReference(q), '完整参考程序（可复制）'));

  appendHighlightedText(codeEl, fill.parts[0]);
  for (var i = 0; i < fill.slots.length; i++) {
    (function (index, slot) {
      var block = hasOwn(slot, 'indent');
      var editor = document.createElement('textarea');
      editor.className = 'fill-input' + (block ? ' fill-block' : '');
      if (block) editor.rows = Math.max(4, Math.min(8, slot.answer.split('\n').length + 1));
      else {
        editor.rows = 1;
        var inline = document.createElement('span');
        inline.className = 'fill-inline';
        var prefix = fill.parts[index].split('\n').pop();
        var suffix = fill.parts[index + 1].split('\n')[0];
        inline.style.setProperty('--fixed', (prefix.length + suffix.length + 1) + 'ch');
        // 中文通常接近两个等宽字符，给格式化输出预留完整一行。
        var columns = slot.answer.replace(/[^\x00-\x7f]/g, 'xx').length;
        inline.style.setProperty('--preferred', Math.max(18, columns + 5) + 'ch');
        inline.appendChild(editor);
        editor.addEventListener('keydown', function (event) {
          if (event.key === 'Enter' && !event.isComposing) event.preventDefault();
        });
      }
      editor.placeholder = '第 ' + (index + 1) + ' 空' + (block ? ' · 可写多行' : '');
      editor.setAttribute('aria-label', editor.placeholder);
      editor.setAttribute('autocomplete', 'off');
      editor.setAttribute('autocapitalize', 'off');
      editor.setAttribute('spellcheck', 'false');
      editor.value = draft.values[index];
      if (!block) inline.dataset.value = editor.value;
      editor.addEventListener('input', function () {
        if (!block) {
          if (editor.value.includes('\n')) editor.value = editor.value.replace(/\n/g, '');
          inline.dataset.value = editor.value;
        }
        draft.values[index] = editor.value;
        draft.submitted = false;
        explanations.hidden = true;
        fullReference.hidden = true;
        restart.hidden = !draft.values.some(function (value) { return value.trim(); });
        if (ojRunning) cancelOjPending();
        rs.judgeReport = null;
        if (q.isMock && q.judgeType === 'turtle') {
          rs.lastRun = null;
          renderOjOutput(q, rs);
          setOjButtonsBusy(false);
        }
        renderOjJudge(q, rs);
        scheduleDraftSave();
      });
      editor.addEventListener('blur', flushDraftSave);
      if (block) {
        codeEl.appendChild(document.createTextNode(slot.indent));
        editor.addEventListener('keydown', function (event) {
          if (event.key === 'Enter' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && !event.isComposing) {
            event.preventDefault();
            var line = editor.value.slice(0, editor.selectionStart).split('\n').pop();
            var spaces = line.match(/^[ \t]*/)[0] + (/:\s*$/.test(line) ? '    ' : '');
            editor.setRangeText('\n' + spaces, editor.selectionStart, editor.selectionEnd, 'end');
            editor.dispatchEvent(new Event('input'));
          }
        });
      }
      if (q.id === 'p2-8' && index === 2) {
        var output = document.createElement('span');
        output.className = 'format-slot';
        inline.style.setProperty('--fixed', '2ch');
        inline.style.setProperty('--preferred', '10ch');
        output.append(inline, fill.parts[index + 1].slice(0, 1));
        codeEl.appendChild(output);
        var argument = document.createElement('span');
        argument.className = 'format-argument';
        argument.textContent = fill.parts[index + 1].slice(1);
        codeEl.appendChild(argument);
      } else if (q.id === 'p2-8' && index === 3) {
        inline.style.setProperty('--preferred', '13ch');
        codeEl.lastChild.append(inline, fill.parts[index + 1]);
      } else {
        codeEl.appendChild(block ? editor : inline);
        appendHighlightedText(codeEl, fill.parts[index + 1]);
      }

      var item = document.createElement('div');
      var label = document.createElement('strong');
      label.textContent = '第 ' + (index + 1) + ' 空';
      var desc = document.createElement('p');
      desc.textContent = slot.explanation;
      item.appendChild(label);
      item.appendChild(desc);
      var mine = document.createElement('details');
      var summary = document.createElement('summary');
      summary.textContent = '查看我的填写';
      var entered = document.createElement('pre');
      entered.textContent = draft.values[index];
      submittedValues.push(entered);
      mine.appendChild(summary);
      mine.appendChild(entered);
      item.appendChild(mine);
      item.appendChild(buildCodeCard(slot.answer, '参考写法', []));
      explanations.appendChild(item);
    })(i, fill.slots[i]);
  }
  pre.appendChild(codeEl);
  wrap.appendChild(pre);
  stage.appendChild(wrap);

  var note = document.createElement('p');
  note.className = 'oj-action-note';
  note.textContent = mock && mock.checkFile
    ? '本题沿用模拟卷空位，另需把排序后的词频写入 ' + mock.checkFile + '。填写自动保存在当前浏览器。'
    : '多行空会补齐外层缩进，内部缩进由你填写。填写自动保存在当前浏览器。';
  stage.appendChild(note);
  var debugHint = document.createElement('p');
  debugHint.className = 'oj-action-note';
  debugHint.textContent = '可以先填部分再运行。自测时会跳过留空的整段；执行到留空的表达式会提示空号。提交前需填完。';
  stage.appendChild(debugHint);
  if (draft.previous.some(function (value) { return value.trim(); })) {
    var previous = document.createElement('details');
    previous.className = 'oj-action-note';
    var previousLabel = document.createElement('summary');
    previousLabel.textContent = '空位已更新 · 查看旧版填写';
    previous.appendChild(previousLabel);
    draft.previous.forEach(function (value, index) {
      if (!value.trim()) return;
      previous.appendChild(buildCodeCard(value, '原第 ' + (index + 1) + ' 空', []));
    });
    stage.appendChild(previous);
  }
  return {
    explanations: explanations,
    fullReference: fullReference,
    assembly: function (requireComplete) {
      var missing = [];
      var values = draft.values.map(function (value, index) {
        if (value.trim()) return value;
        var number = index + 1;
        missing.push(number);
        return hasOwn(fill.slots[index], 'indent') ? 'pass' : '__cx_unfilled_blank_' + number + '__';
      });
      if (requireComplete && missing.length) {
        showToast('请先填写第 ' + missing[0] + ' 空');
        pre.querySelectorAll('.fill-input')[missing[0] - 1].focus();
        return null;
      }
      return { code: assembleFillCode(fill, values), missing: missing };
    },
    submit: function () {
      draft.submitted = true;
      submittedValues.forEach(function (element, index) { element.textContent = draft.values[index]; });
      explanations.hidden = false;
      fullReference.hidden = false;
      save();
    }
  };
}

function loadPythonScript(id, src) {
  var embedded = $(id);
  return new Promise(function (resolve, reject) {
    var script = document.createElement('script');
    if (embedded) {
      script.text = embedded.textContent;
      document.head.appendChild(script);
      script.remove();
      resolve();
      return;
    }
    script.onload = function () { script.remove(); resolve(); };
    script.onerror = function () {
      script.remove();
      reject(new Error('无法加载 Python 运行库'));
    };
    script.src = src;
    document.head.appendChild(script);
  });
}

function loadPythonRuntime() {
  if (!pythonRuntimePromise) {
    pythonRuntimePromise = Promise.resolve().then(function () {
      if (typeof Sk === 'undefined' || !Sk.misceval) {
        return loadPythonScript('skulpt-core', 'vendor/skulpt-1.2.0.min.js');
      }
    }).then(function () {
      if (typeof Sk === 'undefined' || !Sk.misceval) throw new Error('Python 解释器初始化失败');
      if (!Sk.builtinFiles || !Sk.builtinFiles.files) {
        return loadPythonScript('skulpt-std', 'vendor/skulpt-stdlib-1.2.0.js');
      }
    }).then(function () {
      if (!Sk.builtinFiles || !Sk.builtinFiles.files) throw new Error('Python 标准库初始化失败');
      initSkulptShims();
    }).catch(function (err) {
      pythonRuntimePromise = null;
      throw err;
    });
  }
  return pythonRuntimePromise;
}

function initSkulptShims() {
  if (skulptShimsReady) return;
  if (typeof Sk === 'undefined' || !Sk.builtinFiles || !Sk.builtinFiles.files) return;
  var ojShims = JSON.parse($('oj-shims').textContent);
  for (var k in ojShims) {
    if (hasOwn(ojShims, k)) Sk.builtinFiles.files[k] = ojShims[k];
  }
  skulptShimsReady = true;
}

function cloneObj(src) {
  var out = {};
  if (!src) return out;
  for (var k in src) {
    if (hasOwn(src, k)) out[k] = src[k];
  }
  return out;
}

function getProgRunState(q, sol, fillMode) {
  var key = q.id + (fillMode ? ':fill' : '');
  if (!hasOwn(progRunState, key)) {
    var tests = (sol && sol.tests) ? sol.tests : (q.tests || []);
    var example = tests[q.io.sampleIndex || 0];
    var defStdin = example ? example.input || '' : '';
    progRunState[key] = {
      stdin: defStdin,
      files: cloneObj(q.files || {}),
      turtleAnimate: false,
      lastRun: null,
      judgeReport: null
    };
  }
  return progRunState[key];
}

function normOjOut(s) {
  var lines = String(s || '').replace(/\r\n/g, '\n').split('\n');
  for (var i = 0; i < lines.length; i++) {
    lines[i] = lines[i].replace(/[ \t]+$/g, '');
  }
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines.join('\n');
}

function adjustSkulptErrorLines(msg, prefixLines) {
  return String(msg || '').replace(/line\s+(\d+)/gi, function (m, num) {
    var n = parseInt(num, 10);
    if (!isNaN(n) && n > prefixLines) return 'line ' + (n - prefixLines);
    return m;
  });
}

var ojRunning = false;
var ojRunSeq = 0;
var pythonExecuting = false;
var draftSaveTimer = null;

function scheduleDraftSave() {
  if (draftSaveTimer) clearTimeout(draftSaveTimer);
  draftSaveTimer = setTimeout(function () {
    draftSaveTimer = null;
    save();
  }, 350);
}

function flushDraftSave() {
  if (draftSaveTimer) {
    clearTimeout(draftSaveTimer);
    draftSaveTimer = null;
    save();
  }
}

function cancelOjPending() {
  ojRunSeq++;
  ojRunning = false;
  setOjButtonsBusy(false);
}

function pythonRunError(error, loadFailed) {
  return { ok: false, tle: false, loadFailed: Boolean(loadFailed), stdout: '',
    error: error, written: {}, elapsedMs: 0 };
}

function runPythonCode(code, stdinText, vfiles, opts, seq) {
  return loadPythonRuntime().then(function () {
    if (seq !== undefined && seq !== ojRunSeq) return;
    if (pythonExecuting) return pythonRunError('还有一段代码在运行，请稍候再试。');
    pythonExecuting = true;
    return Promise.resolve().then(function () {
      return executePythonCode(code, stdinText, vfiles, opts);
    }).catch(function (err) {
      return pythonRunError(String(err));
    }).finally(function () {
      pythonExecuting = false;
    });
  }, function () {
    return pythonRunError('Python 运行库加载失败，请检查网络后再试。', true);
  });
}

function prepareInteractiveCode(code) {
  // 保留解释器示例的行号，把裸表达式的值显示出来。
  var lines = code.replace(/\r\n/g, '\n').split('\n');
  for (var start = 0; start < lines.length;) {
    if (!/^>>>/.test(lines[start])) { start++; continue; }
    var end = start + 1;
    while (end < lines.length && !/^>>>/.test(lines[end])) end++;
    lines[start] = lines[start].replace(/^>>> ?/, '');
    for (var i = start + 1; i < end; i++) lines[i] = lines[i].replace(/^\.\.\. ?/, '');
    var command = lines.slice(start, end).join('\n');
    try {
      var parsed = Sk.parse('<stdin>', command);
      var ast = Sk.astFromParse(parsed.cst, '<stdin>', parsed.flags);
      if (end === start + 1 && ast.body.length === 1 && ast.body[0]._astname === 'Expr') {
        lines[start] = '__cx_echo(' + lines[start] + ')';
      }
    } catch (err) {
      // 让正式执行报告无效命令的错误与行号。
    }
    start = end;
  }
  return lines.join('\n');
}

function executePythonCode(code, stdinText, vfiles, opts) {
  var t0 = Date.now();
  var stdout = '';
  var isMcq = Boolean(opts && opts.mcq);
  var outputLimit = isMcq ? 16000 : Infinity;
  var truncated = false;
  function captureOutput(text) {
    var room = outputLimit - stdout.length;
    if (text.length > room) truncated = true;
    if (room > 0) stdout += text.slice(0, room);
  }
  function getOutput() {
    return stdout + (truncated ? '\n（输出过长，已截断）' : '');
  }
  var rawStdin = String(stdinText || '');
  var hasStdin = rawStdin.length > 0;
  var lines = rawStdin.replace(/\r\n/g, '\n').split('\n');
  var lineIdx = 0;
  var isTurtle = Boolean(opts && opts.turtleTarget);

  Sk._ojVFiles = cloneObj(vfiles);
  Sk._ojWritten = {};

  if (isTurtle) {
    var el = opts.turtleTarget;
    try { delete el.turtleInstance; } catch (e1) { el.turtleInstance = null; }
    setChildren(el, []);
    var rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    var cw = Math.max(260, Math.floor((rect && rect.width) || el.clientWidth || 300));
    var ch = Math.max(240, Math.floor((rect && rect.height) || el.clientHeight || 300));
    var worldScale = Math.max(1, 520 / cw, 520 / ch);
    Sk.TurtleGraphics = {
      target: el,
      width: cw,
      height: ch,
      worldWidth: Math.round(cw * worldScale),
      worldHeight: Math.round(ch * worldScale),
      animate: Boolean(opts && opts.animate)
    };
  } else {
    Sk.TurtleGraphics = {};
  }

  Sk.configure({
    output: captureOutput,
    read: function (x) {
      if (typeof Sk.builtinFiles === 'undefined' || typeof Sk.builtinFiles.files[x] === 'undefined') {
        throw new Error("File not found: '" + x + "'");
      }
      return Sk.builtinFiles.files[x];
    },
    inputfun: function (promptText) {
      if (isMcq && promptText) captureOutput(String(promptText));
      if (!hasStdin || lineIdx >= lines.length) {
        throw new Sk.builtin.EOFError('EOF when reading a line');
      }
      return lines[lineIdx++];
    },
    inputfunTakesPrompt: isMcq,
    __future__: Sk.python3,
    execLimit: isMcq ? 2500 : isTurtle ? (opts && opts.animate ? null : 10000) : 6000
  });

  var source = String(code || '');
  var prefix = 'from _oj_shims import oj_open as open, oj_eval as eval\n';
  var prefixLines = 1;
  if (isMcq && /^>>>/.test(source)) {
    source = prepareInteractiveCode(source);
    prefix += 'def __cx_echo(value):\n    if value is not None: print(repr(value))\n';
    prefixLines += 2;
  }
  var wrapped = prefix + source;
  return Sk.misceval.asyncToPromise(function () {
    return Sk.importMainWithBody('<stdin>', false, wrapped, true);
  }).then(function () {
    return {
      ok: true,
      tle: false,
      stdout: getOutput(),
      error: '',
      written: cloneObj(Sk._ojWritten),
      elapsedMs: Date.now() - t0
    };
  }, function (err) {
    var errStr = adjustSkulptErrorLines(err, prefixLines);
    var isTle = errStr.indexOf('TimeLimitError') !== -1 || errStr.indexOf('exceeded run time limit') !== -1;
    return {
      ok: false,
      tle: isTle,
      stdout: getOutput(),
      error: isTle ? 'TLE · 运行超时（可能存在死循环或绘制耗时过长）' : errStr,
      written: cloneObj(Sk._ojWritten),
      elapsedMs: Date.now() - t0
    };
  });
}

function renderOjOutput(q, rs) {
  var mount = $('oj-output-mount');
  if (!mount) return;
  setChildren(mount, []);
  var res = rs.lastRun;
  if (!res) return;

  var panel = document.createElement('div');
  panel.className = 'oj-output-panel';

  var head = document.createElement('div');
  head.className = 'oj-output-head';
  var leftTxt = document.createElement('span');
  leftTxt.textContent = q.judgeType === 'turtle' ? '绘图执行日志' : '运行输出';

  var rightWrap = document.createElement('span');
  rightWrap.style.display = 'inline-flex';
  rightWrap.style.alignItems = 'center';
  rightWrap.style.gap = '6px';

  var msSpan = document.createElement('span');
  msSpan.textContent = res.elapsedMs + ' ms';
  var pill = document.createElement('span');
  pill.className = 'oj-status-pill ' + (res.ok ? 'ok' : res.tle ? 'tle' : 'bad');
  pill.textContent = res.ok ? '运行完成' : res.tle ? 'TLE 超时' : 'RE 运行报错';
  rightWrap.appendChild(msSpan);
  rightWrap.appendChild(pill);
  head.appendChild(leftTxt);
  head.appendChild(rightWrap);
  panel.appendChild(head);

  if (res.missingBlanks && res.missingBlanks.length) {
    var partial = document.createElement('p');
    partial.className = 'oj-action-note';
    partial.textContent = '部分自测 · 第 ' + res.missingBlanks.join('、') + ' 空留空';
    panel.appendChild(partial);
  }

  var writtenKeys = [];
  for (var wk in res.written) {
    if (hasOwn(res.written, wk)) writtenKeys.push(wk);
  }

  var pre = document.createElement('pre');
  pre.className = 'oj-stdout';
  if (res.stdout) {
    pre.textContent = res.stdout;
  } else if (res.ok) {
    pre.textContent = q.judgeType === 'turtle'
      ? '(绘图执行完毕，请查看上方画布效果)'
      : writtenKeys.length
        ? '(标准输出为空，已写入虚拟文件，见下方预览)'
        : '(程序运行结束，无标准输出)';
  } else {
    pre.textContent = '(无标准输出)';
  }
  panel.appendChild(pre);

  if (res.error) {
    var errBox = document.createElement('pre');
    errBox.className = 'oj-stderr';
    errBox.textContent = res.error;
    panel.appendChild(errBox);
  }

  for (var wi = 0; wi < writtenKeys.length; wi++) {
    var fname = writtenKeys[wi];
    var fbox = document.createElement('div');
    fbox.className = 'oj-written-box';
    var ftitle = document.createElement('div');
    ftitle.className = 'oj-written-title';
    ftitle.textContent = '生成文件：' + fname;
    var fpre = document.createElement('pre');
    fpre.className = 'oj-written-pre';
    fpre.textContent = res.written[fname] || '(空文件)';
    fbox.appendChild(ftitle);
    fbox.appendChild(fpre);
    panel.appendChild(fbox);
  }

  mount.appendChild(panel);
}

function appendJudgeDiff(card, rows) {
  var diff = document.createElement('div');
  diff.className = 'oj-case-diff';
  rows.forEach(function (entry) {
    var row = document.createElement('div');
    row.className = 'oj-diff-row';
    var label = document.createElement('span');
    label.className = 'oj-diff-label';
    label.textContent = entry[0];
    var pre = document.createElement('pre');
    pre.className = 'oj-diff-pre';
    pre.textContent = entry[1];
    row.appendChild(label);
    row.appendChild(pre);
    diff.appendChild(row);
  });
  card.appendChild(diff);
}

// 只读取语法树，不执行用户程序。行列信息用于定位，比较时只看节点类型和字段。
function parseReferenceCode(source) {
  var lines = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  var parsed = Sk.parse('practice.py', lines.join('\n'));
  return { tree: Sk.astFromParse(parsed.cst, 'practice.py', parsed.flags), lines: lines };
}

function collectCodeDifferences(actual, expected, mine, model, changes) {
  if (actual === expected) return;
  if (actual && actual.lineno) mine = actual;
  if (expected && expected.lineno) model = expected;
  var mismatch = { mine: mine, model: model };
  if (actual == null || expected == null || typeof actual !== typeof expected) return changes.push(mismatch);
  if (Array.isArray(actual)) {
    if (!Array.isArray(expected)) return changes.push(mismatch);
    // 增删一条语句时，先对齐尾部相同的语句，避免后面每行都标红。
    var left = actual.length;
    var right = expected.length;
    while (left !== right && left && right) {
      var tail = [];
      collectCodeDifferences(actual[left - 1], expected[right - 1], null, null, tail);
      if (tail.length) break;
      left--;
      right--;
    }
    for (var i = 0; i < Math.max(left, right); i++) {
      collectCodeDifferences(i < left ? actual[i] : undefined, i < right ? expected[i] : undefined,
        i < left ? mine : null, i < right ? model : null, changes);
    }
    return;
  }
  // 运算符在 Skulpt 里是构造函数。字面量同时比较 Python 类型和值。
  if (typeof actual !== 'object') return changes.push(mismatch);
  if (actual.tp$name || expected.tp$name) {
    if (actual.tp$name !== expected.tp$name) return changes.push(mismatch);
    if (actual.$r().v !== expected.$r().v) changes.push(mismatch);
    return;
  }
  if (!actual._fields || actual._astname !== expected._astname) return changes.push(mismatch);
  for (var k = 0; k < actual._fields.length; k += 2) {
    var name = actual._fields[k];
    collectCodeDifferences(actual[name], expected[name], mine, model, changes);
  }
  return;
}

function compareReferenceCode(code, reference) {
  if (!pythonExecuting) Sk.configure({ __future__: Sk.python3 });
  var expected = parseReferenceCode(reference);
  var actual;
  try {
    actual = parseReferenceCode(code);
  } catch (error) {
    if (!error.traceback) throw error;
    var number = error.traceback[0] && error.traceback[0].lineno;
    return { error: '请检查语法和缩进 · ' + String(error), rows: [{
      line: number, actual: code.split('\n')[number - 1], expected: expected.lines[number - 1], refLine: number
    }] };
  }
  var changes = [];
  collectCodeDifferences(actual.tree, expected.tree, null, null, changes);
  if (!changes.length) return null;
  var seen = new Set();
  var rows = [];
  changes.forEach(function (diff) {
    var line = diff.mine && diff.mine.lineno;
    var refLine = diff.model && diff.model.lineno;
    var key = line + '/' + refLine;
    if (seen.has(key)) return;
    seen.add(key);
    rows.push({ line: line, refLine: refLine, expected: expected.lines[refLine - 1], actual: actual.lines[line - 1] });
  });
  return { rows: rows };
}

function gradeSlots(q, reference) {
  var answers = q.fill.slots.map(function (slot) { return slot.answer; });
  var values = getFillDraft(q).values;
  return values.map(function (value, index) {
    var trial = answers.slice();
    trial[index] = value;
    return compareReferenceCode(assembleFillCode(q.fill, trial), reference);
  });
}

function submitReferenceCheck(q, code, reference, rs, fillEditor) {
  flushDraftSave();
  if (!code.trim()) {
    showToast('请先粘贴或编写完整代码');
    return;
  }
  if (typeof Sk === 'undefined' || !Sk.parse) {
    var seq = ++ojRunSeq;
    ojRunning = true;
    setOjButtonsBusy(true);
    loadPythonRuntime().then(function () {
      if (seq !== ojRunSeq) return;
      ojRunning = false;
      setOjButtonsBusy(false);
      submitReferenceCheck(q, code, reference, rs, fillEditor);
    }, function () {
      if (seq !== ojRunSeq) return;
      cancelOjPending();
      showToast('Python 解析器加载失败，请重试');
    });
    return;
  }
  var difference;
  try {
    var marks = fillEditor ? gradeSlots(q, reference) : null;
    difference = marks ? null : compareReferenceCode(code, reference);
  } catch (error) {
    console.error(error);
    showToast('解析器无法完成比对，本次未计分');
    return;
  }
  var wrong = [];
  if (marks) {
    marks.forEach(function (change, index) { if (change) wrong.push(index); });
    fillEditor.submit();
  }
  var passed = !difference && !wrong.length;
  var points = q.isMock ? q.score : marks ? marks.length : 1;
  var earned = marks ? roundedScore(points * (marks.length - wrong.length) / marks.length) : passed ? points : 0;
  rs.judgeReport = { sourceCheck: true, passedAll: passed, points: points, earned: earned,
    difference: difference, marks: marks };
  var other = progRunState[q.id + (fillEditor ? '' : ':fill')];
  if (other) other.judgeReport = null;
  if (passed) {
    delete state.progErrors[q.id];
  } else {
    state.progErrors[q.id] = { slots: wrong, solution: progSolIndex[q.id] || 0 };
    state.progMastered = setMembership(state.progMastered, q.id, false);
  }
  if (q.isMock) state.mockPassed = setMembership(state.mockPassed, q.id, passed);
  save();
  updateProgHeaderAndNav();
  renderOjJudge(q, rs);
}

function appendCodeChanges(parent, change) {
  if (change.error) {
    var error = document.createElement('p');
    error.textContent = change.error;
    parent.appendChild(error);
  }
  change.rows.forEach(function (row) {
    var pair = document.createElement('div');
    pair.className = 'source-pair';
    var mine = row.actual || '';
    var model = row.expected || '';
    var start = 0;
    var end = 0;
    while (start < mine.length && mine[start] === model[start]) start++;
    while (end < Math.min(mine.length, model.length) - start &&
      mine[mine.length - 1 - end] === model[model.length - 1 - end]) end++;
    function side(title, line, text) {
      var box = document.createElement('div');
      var label = document.createElement('strong');
      label.textContent = title + (line ? ' · 第 ' + line + ' 行' : '');
      var pre = document.createElement('pre');
      var mark = document.createElement('mark');
      mark.textContent = !line ? '（无对应语句）' : text.slice(start, text.length - end) || '▏';
      pre.append(text.slice(0, start), mark, text.slice(text.length - end));
      box.append(label, pre);
      pair.appendChild(box);
    }
    side('我的代码', row.line, mine);
    side('参考代码', row.refLine, model);
    parent.appendChild(pair);
  });
}

function renderOjJudge(q, rs) {
  var mount = $('oj-judge-mount');
  if (!mount) return;
  setChildren(mount, []);
  var rep = rs.judgeReport;
  if (!rep) return;

  var panel = document.createElement('div');
  panel.className = 'oj-judge-panel';

  var head = document.createElement('div');
  head.className = 'oj-judge-head' + (rep.passedAll ? '' : ' is-fail');
  var verdict = document.createElement('div');
  verdict.className = 'oj-judge-verdict';
  if (rep.sourceCheck) {
    verdict.setAttribute('role', 'status');
    var title = rep.marks ? '答对 ' + rep.marks.filter(function (change) { return !change; }).length + ' / ' + rep.marks.length + ' 空'
      : rep.passedAll ? '与参考代码一致' : '与参考代码不一致';
    verdict.textContent = title + ' · ' + rep.earned + ' / ' + rep.points + ' 分';
  } else {
    verdict.textContent = rep.passedAll
      ? ('AC · 全部 ' + rep.cases.length + ' 个测试点通过')
      : (rep.verdict + ' · 通过 ' + rep.passedCount + ' / ' + rep.cases.length + ' 个测试点');
  }
  head.appendChild(verdict);

  if (rep.passedAll && rep.sourceCheck && !q.isMock) {
    var mastered = contains(state.progMastered, q.id);
    var mBtn = makeButton(mastered ? '✓ 已标记掌握' : '✓ 一键标记已掌握', 'btn sm ' + (mastered ? 'soft' : 'green'), '', '');
    mBtn.addEventListener('click', function () {
      state.progMastered = setMembership(state.progMastered, q.id, true);
      state.progReview = setMembership(state.progReview, q.id, false);
      save();
      renderProgStudy();
      showToast('已标记为「已掌握」');
    });
    head.appendChild(mBtn);
  }
  panel.appendChild(head);

  var list = document.createElement('div');
  list.className = 'oj-case-list';
  if (rep.sourceCheck) {
    if (rep.marks) {
      rep.marks.forEach(function (change, index) {
        var item = document.createElement('div');
        item.className = 'oj-case-card';
        var label = document.createElement('strong');
        label.className = change ? 'slot-bad' : 'slot-ok';
        label.textContent = '第 ' + (index + 1) + ' 空 · ' + (change ? '✗ 错误' : '✓ 正确')
          + ' · ' + (change ? 0 : roundedScore(rep.points / rep.marks.length)) + ' 分';
        item.appendChild(label);
        if (change) appendCodeChanges(item, change);
        list.appendChild(item);
      });
      var entry = state.progErrors[q.id];
      if (!rep.passedAll && entry && entry.slots.length) {
        var retry = makeButton('只重练错空', 'btn soft sm', '', '');
        retry.id = 'retry-slots';
        retry.onclick = function () {
          retryWrongSlots(q);
          renderProgCodeStage(q);
          focusWrongSlot(q);
        };
        head.appendChild(retry);
      }
    } else if (rep.difference) {
      appendCodeChanges(list, rep.difference);
    }
    if (list.childNodes.length) panel.appendChild(list);
    mount.appendChild(panel);
    return;
  }
  for (var i = 0; i < rep.cases.length; i++) {
    var c = rep.cases[i];
    var card = document.createElement('div');
    card.className = 'oj-case-card';
    var top = document.createElement('div');
    top.className = 'oj-case-top';
    var lbl = document.createElement('span');
    lbl.textContent = (i + 1) + '. ' + c.label;
    var badge = document.createElement('span');
    badge.className = 'oj-status-pill ' + (c.status === 'AC' ? 'ok' : c.status === 'TLE' ? 'tle' : 'bad');
    badge.textContent = c.status + ' · ' + c.elapsedMs + 'ms';
    top.appendChild(lbl);
    top.appendChild(badge);
    card.appendChild(top);

    if (c.status !== 'AC') {
      appendJudgeDiff(card, [
        ['输入', c.input || '(无)'],
        ['期望输出' + (q.checkFile ? ' (' + q.checkFile + ')' : ''), c.expected],
        ['实际输出' + (q.checkFile ? ' (' + q.checkFile + ')' : ''), c.actual]
      ]);
    }
    list.appendChild(card);
  }
  panel.appendChild(list);
  mount.appendChild(panel);
}

function setOjButtonsBusy(busy) {
  var ids = ['oj-run-btn', 'oj-submit-btn', 'oj-tests-btn', 'oj-clear-canvas-btn'];
  for (var i = 0; i < ids.length; i++) {
    var b = $(ids[i]);
    if (b) b.disabled = busy;
  }
}

function runSelfTest(q, sol, code, rs, missingBlanks) {
  if (ojRunning) { showToast('正在执行中，请稍候...'); return; }
  flushDraftSave();
  if (code === undefined) code = state.progDrafts[q.id] || '';
  if (!code.trim()) {
    showToast('代码为空，可先点「填入参考代码」试跑');
    return;
  }
  if (!rs) rs = getProgRunState(q, sol);
  var seq = ++ojRunSeq;
  ojRunning = true;
  setOjButtonsBusy(true);

  var canvasEl = q.judgeType === 'turtle' ? $('oj-turtle-canvas') : null;
  runPythonCode(code, rs.stdin, rs.files, canvasEl ? { turtleTarget: canvasEl, animate: Boolean(rs.turtleAnimate) } : {}, seq).then(function (res) {
    if (seq !== ojRunSeq) return;
    ojRunning = false;
    if (missingBlanks && missingBlanks.length) {
      res.missingBlanks = missingBlanks;
      res.error = res.error.replace(/\b__cx_unfilled_blank_(\d+)__\b/g, '第 $1 空（未填写）');
    }
    rs.lastRun = res;
    setOjButtonsBusy(false);
    renderOjOutput(q, rs);
  });
}

function updateProgHeaderAndNav() {
  var p = state.progActive;
  if (!p) return;
  var curQ = allProgById[p.ids[p.index]];
  var isMockPaper = Boolean(p.isMock || (curQ && curQ.isMock));
  if (isMockPaper) {
    var maxSc = (mockExam && mockExam.totalScore) ? mockExam.totalScore : 60;
    $('status-text').textContent = '模拟卷得分 ' + calcMockScore() + ' / ' + maxSc + ' 分';
  } else {
    $('status-text').textContent = '已掌握 ' + state.progMastered.length + ' / 40 题';
  }
  refreshVisibleNav();
}

function renderProgNav(p) {
  var curQ = allProgById[p.ids[p.index]];
  var isMockPaper = Boolean(p.isMock || (curQ && curQ.isMock));
  var nav = $('nav');
  var nodes = [];
  for (var i = 0; i < p.ids.length; i++) {
    var qid = p.ids[i];
    var mq = allProgById[qid];
    var isM = isMockPaper ? contains(state.mockPassed, qid) : contains(state.progMastered, qid);
    var isR = state.progErrors[qid] || (!isMockPaper && contains(state.progReview, qid));
    var cls = 'nav-item' + (isR ? ' incorrect' : isM ? ' right' : '');
    var label = (isMockPaper && mq && mq.codeId) ? mq.codeId : String(i + 1);
    var el = makeButton(label, cls, 'index', i);
    if (i === p.index) el.setAttribute('aria-current', 'true');
    nodes.push(el);
  }
  setChildren(nav, nodes);
}

function submitJudge(q, code, rs) {
  if (ojRunning) { showToast('正在执行中，请稍候...'); return; }
  flushDraftSave();
  if (!code.trim()) {
    showToast('请先编写代码或填入参考答案再提交');
    return;
  }
  var tests = q.tests || [];
  if (!tests.length) {
    runSelfTest(q, null, code, rs);
    return;
  }

  var seq = ++ojRunSeq;
  ojRunning = true;
  setOjButtonsBusy(true);

  var results = [];
  var passedCount = 0;
  var firstFailVerdict = '';
  var idx = 0;

  function nextCase() {
    if (seq !== ojRunSeq) return;
    if (idx >= tests.length) {
      ojRunning = false;
      setOjButtonsBusy(false);
      rs.judgeReport = {
        passedAll: passedCount === tests.length,
        passedCount: passedCount,
        verdict: firstFailVerdict || 'AC',
        cases: results
      };
      renderOjJudge(q, rs);
      if (rs.judgeReport.passedAll) {
        showToast('AC · 全部测试点通过！');
      } else {
        showToast(rs.judgeReport.verdict + ' · 请查看差异详情');
      }
      return;
    }
    var tc = tests[idx++];
    runPythonCode(code, tc.input || '', tc.files || q.files || {}, {}, seq).then(function (res) {
      if (seq !== ojRunSeq) return;
      if (res.loadFailed) {
        ojRunning = false;
        setOjButtonsBusy(false);
        showToast(res.error);
        return;
      }
      var status = 'AC';
      var normStdout = normOjOut(res.stdout);
      var rawAct = q.checkFile
        ? (hasOwn(res.written, q.checkFile) ? res.written[q.checkFile] : '(未生成文件 ' + q.checkFile + ')')
        : res.stdout;
      var normAct = normOjOut(rawAct);
      var expText = '';
      var dispAct = normAct || '(空输出)';

      if (!res.ok) {
        status = res.tle ? 'TLE' : 'RE';
        expText = tc.expectedPattern ? ('正则匹配：' + tc.expectedPattern) : normOjOut(tc.expected);
        dispAct = res.error + (normStdout ? ('\n--- 标准输出 ---\n' + normStdout) : '');
      } else if (q.judgeType === 'format') {
        expText = '符合格式：' + tc.expectedPattern;
        var re = new RegExp(tc.expectedPattern);
        if (!re.test(normAct)) status = 'WA';
      } else {
        expText = normOjOut(tc.expected);
        if (normAct !== expText) status = 'WA';
        if (tc.expectedStdout !== undefined) {
          var expSo = normOjOut(tc.expectedStdout);
          if (normStdout !== expSo) status = 'WA';
          if (status !== 'AC') {
            expText = 'stdout: ' + expSo + '\n--- ' + q.checkFile + ' ---\n' + expText;
            dispAct = 'stdout: ' + (normStdout || '(空)') + '\n--- ' + q.checkFile + ' ---\n' + (normAct || '(空)');
          }
        }
      }

      if (status === 'AC') passedCount++;
      else if (!firstFailVerdict) firstFailVerdict = status;

      results.push({
        label: tc.label || ('测试点 ' + idx),
        status: status,
        input: tc.input || '',
        expected: expText,
        actual: dispAct,
        elapsedMs: res.elapsedMs
      });
      nextCase();
    });
  }

  nextCase();
}

function getProgExercise(q) {
  if (!q.fill) return q;
  var exercise = q;
  var mock = mockById[q.fill.mockId];
  if (!q.isMock && mock && mock.checkFile) {
    var prompt = mock.prompt.replace(/\s*请在官方模板 \.{6} 处补全。$/, '');
    exercise = Object.assign({}, q, {
      prompt: prompt, files: mock.files, tests: mock.tests, checkFile: mock.checkFile, judgeNote: mock.judgeNote
    });
  }
  if (q.fill.tests || q.fill.prompt) {
    exercise = Object.assign({}, exercise, { tests: q.fill.tests || exercise.tests, prompt: q.fill.prompt || exercise.prompt });
  }
  return exercise;
}

function drawingExample(q) {
  var canvas = document.createElement('canvas');
  canvas.width = 500;
  canvas.height = q.id === 'p1-7' ? 260 : 500;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', q.io.output);
  var ctx = canvas.getContext('2d');
  ctx.translate(250, 250);
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#17243d';
  if (q.id === 'p1-7') {
    ctx.lineWidth = 20;
    ['red','orange','yellow','green','cyan','blue','purple'].forEach(function (color, i) {
      ctx.beginPath();
      ctx.strokeStyle = color;
      ctx.arc(0, 0, 100 + 20 * i, Math.PI, Math.PI * 2);
      ctx.stroke();
    });
  } else if (q.id === 'p1-6') {
    for (var blade = 0; blade < 4; blade++) {
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 205, 0, Math.PI / 4);
      ctx.closePath();
      ctx.rotate(Math.PI / 2);
    }
    ctx.stroke();
  } else {
    var shape = { 'p1-1':[4,1], 'p1-2':[8,1], 'p1-3':[6,1], 'p1-4':[8,3], 'p1-5':[9,2], 'm-d14':[4,1] }[q.id];
    var angle = 2 * Math.PI * shape[1] / shape[0];
    for (var i = 0; i < shape[0]; i++) {
      var theta = Math.PI / 2 + angle / 2 - angle * i;
      ctx.lineTo(212 * Math.cos(theta), 212 * Math.sin(theta));
    }
    ctx.closePath();
    ctx.stroke();
    if (q.id === 'm-d14') {
      ctx.beginPath();
      ctx.arc(0, 0, 212, 0, 2 * Math.PI);
      ctx.stroke();
    }
  }
  return canvas;
}

function renderProgramPrompt(q, solution, fillMode) {
  var prompt = $('prog-prompt');
  var io = q.io;
  var alternate = solution && solution.tests && io.alternative;
  var text = q.prompt;
  if (q.id === 'p2-8' || q.id === 'm-d21') {
    text = allProgById['p2-8'].prompt;
    if (fillMode) text += q.isMock ? '第 3 空填写 print 括号内的完整表达式。'
      : '第 3 空填写含花括号的格式占位符，第 4 空填写要输出的变量。';
  }
  if (alternate) text = '输入圆盘数量 n，用递归函数将 n 个圆盘从 A 柱借助 C 柱移到 B 柱，输出带步号的移动过程。';
  if (q.checkFile === 'juanD31.txt') {
    text = '用 jieba.lcut() 分词，统计长度至少为 2 的词语，按词频从高到低排序。原卷题图要求并列第一时取 Unicode 顺序最大的词。老师的参考代码同频时按升序排列并取第一个，网页按参考代码评分。';
  }
  if (q.id === 'p5-1') text = text.split('输出示例为')[0];
  prompt.textContent = text;
  var spec = document.createElement('div');
  spec.className = 'output-spec';
  prompt.appendChild(spec);
  function section(parent, title, content) {
    var box = document.createElement('div');
    var label = document.createElement('strong');
    label.textContent = title;
    box.append(label, content);
    parent.appendChild(box);
  }
  function sample(parent, title, value) {
    var code = document.createElement('code');
    code.textContent = value;
    section(parent, title, code);
  }
  var formats = document.createElement('div');
  formats.className = 'io-columns';
  spec.appendChild(formats);
  section(formats, '输入格式', io.input);
  section(formats, '输出格式', alternate || io.output);
  if (q.judgeType === 'turtle') {
    section(spec, '绘图示例（按比例缩放）', drawingExample(q));
    return;
  }
  var tests = (solution && solution.tests) || q.tests;
  var test = tests[io.sampleIndex || 0];
  var files = test.files || q.files;
  var original = q.isMock && !files;
  if (q.checkFile === 'juanD31.txt') {
    sample(spec, '原卷控制台输出 · 完整文本', '史达琳');
    sample(spec, '原卷 juanD31.txt · 前五行', "史达琳                   701\n什么                    528\n没有                    486\n他们                    435\n我们                    411");
  }
  var examples = document.createElement('div');
  examples.className = 'io-examples';
  if (test.input) examples.classList.add('io-columns');
  spec.appendChild(examples);
  if (files) {
    Object.keys(files).forEach(function (name) {
      sample(examples, '样例输入文件 · ' + name, files[name]);
    });
  } else if (test.input) {
    sample(examples, original ? '原卷输入示例' : '补充输入示例', test.input);
  }
  if (q.checkFile) {
    if (test.expectedStdout !== undefined) sample(examples, '浏览器控制台输出 · 精简文本', test.expectedStdout);
    sample(examples, '浏览器样例输出文件 · ' + q.checkFile, test.expected);
  } else {
    var title = original || q.id === 'p2-8' ? '原卷输出示例' : '补充输出示例';
    sample(examples, io.example ? '一次运行示例（随机结果可能不同）' : title, io.example || test.expected);
  }
}

function renderProgCodeStage(q) {
  var judgeQuestion = getProgExercise(q);
  var stage = $('prog-code-stage');
  setChildren(stage, []);

  var sIdx = hasOwn(progSolIndex, q.id) ? progSolIndex[q.id] : 0;
  if (sIdx >= q.solutions.length) sIdx = 0;
  var sol = q.solutions[sIdx];
  var fillMode = progPracticeMode === 'blanks';
  renderProgramPrompt(judgeQuestion, fillMode ? null : sol, fillMode);
  var referenceCode = sol.code;
  if (sIdx === 0 && q.fill && !q.isMock && q.judgeType !== 'turtle') referenceCode = buildFillReference(q);

  /* 多解法切换 */
  var solSw = $('prog-sol-switch');
  if (!fillMode && q.solutions.length > 1) {
    solSw.hidden = false;
    var sBtns = [];
    for (var si = 0; si < q.solutions.length; si++) {
      (function (idx, lbl) {
        var b = makeButton(lbl, 'pill-opt' + (idx === sIdx ? ' is-active' : ''), '', '');
        b.addEventListener('click', function () {
          if (idx === sIdx) return;
          cancelOjPending();
          if (progRunState[q.id]) progRunState[q.id].judgeReport = null;
          progSolIndex[q.id] = idx;
          renderProgCodeStage(q);
        });
        sBtns.push(b);
      })(si, q.solutions[si].label);
    }
    setChildren(solSw, sBtns);
  } else {
    solSw.hidden = true;
  }

  /* 练习模式胶囊同步 */
  var mBtns = $('prog-mode-switch').querySelectorAll('[data-pmode]');
  for (var mi = 0; mi < mBtns.length; mi++) {
    var pm = mBtns[mi].getAttribute('data-pmode');
    mBtns[mi].hidden = pm === 'blanks' && !q.fill;
    mBtns[mi].className = 'pill-opt' + (pm === progPracticeMode ? ' is-active' : '');
  }

  if (progPracticeMode === 'full') {
    var fullActs = document.createElement('div');
    fullActs.className = 'oj-action-bar';
    var loadBtn = makeButton('载入参考程序检测', 'btn primary sm', '', '');
    loadBtn.addEventListener('click', function () {
      state.progDrafts[q.id] = referenceCode;
      if (progRunState[q.id]) {
        progRunState[q.id].judgeReport = null;
        progRunState[q.id].lastRun = null;
      }
      save();
      progPracticeMode = 'run';
      renderProgCodeStage(q);
      showToast('已载入参考代码，可提交比对');
    });
    fullActs.appendChild(loadBtn);
    stage.appendChild(fullActs);
    stage.appendChild(buildCodeCard(referenceCode, q.solutions.length > 1 ? sol.label : '完整参考程序（可复制）'));
    return;
  }

  var runSolution = fillMode ? null : sol;
  var rs = getProgRunState(judgeQuestion, runSolution, fillMode);
  var fillEditor = null;
  if (fillMode) {
    fillEditor = renderFillEditor(q, stage, rs);
  } else {
    if (q.isMock && !hasOwn(state.progDrafts, q.id) && q.starterCode) {
      state.progDrafts[q.id] = q.starterCode;
      save();
    }
    var curCode = hasOwn(state.progDrafts, q.id) ? state.progDrafts[q.id] : '';

    var pasteTip = document.createElement('p');
    pasteTip.className = 'oj-action-note';
    pasteTip.textContent = '粘贴完整程序后点「提交比对」。练习评分忽略注释、空行和排版空格，检查语句、缩进层级和字符串内容。';
    stage.appendChild(pasteTip);

    var edWrap = document.createElement('div');
    edWrap.className = 'oj-editor-wrap';
    var edHead = document.createElement('div');
    edHead.className = 'code-head';
    var edLeft = document.createElement('div');
    edLeft.className = 'code-head-left';
    var dots = document.createElement('span');
    dots.className = 'code-dots';
    dots.innerHTML = '<i></i><i></i><i></i>';
    edLeft.appendChild(dots);
    edLeft.appendChild(document.createTextNode('完整 Python 程序 · 本地自动保存'));

    var headActs = document.createElement('div');
    headActs.className = 'oj-head-actions';
    var tplBtn = q.isMock ? makeButton('恢复官方模板', 'copy-btn', '', '') : null;
    var fillBtn = makeButton('载入参考程序', 'copy-btn', '', '');
    var clearCodeBtn = makeButton('清空', 'copy-btn', '', '');
    var copyEdBtn = makeButton('复制', 'copy-btn', '', '');
    var pasteBtn = makeButton('粘贴整段代码', 'copy-btn', '', '');
    pasteBtn.id = 'oj-paste-code';
    if (tplBtn) headActs.appendChild(tplBtn);
    headActs.appendChild(fillBtn);
    headActs.appendChild(clearCodeBtn);
    headActs.appendChild(copyEdBtn);
    headActs.appendChild(pasteBtn);
    edHead.appendChild(edLeft);
    edHead.appendChild(headActs);

    var edBody = document.createElement('div');
    edBody.className = 'oj-editor-body';
    var gutter = document.createElement('div');
    gutter.className = 'oj-gutter';
    gutter.setAttribute('aria-hidden', 'true');
    var codeArea = document.createElement('div');
    codeArea.className = 'oj-code-area';
    var hlLayer = document.createElement('pre');
    hlLayer.className = 'oj-hl-layer';
    hlLayer.setAttribute('aria-hidden', 'true');
    var hlCode = document.createElement('code');
    hlCode.id = 'oj-hl-code';
    hlLayer.appendChild(hlCode);

    var ta = document.createElement('textarea');
    ta.id = 'oj-code-editor';
    ta.className = 'oj-textarea';
    ta.placeholder = '# 在此粘贴或编写完整的 Python 代码';
    ta.setAttribute('aria-label', '完整 Python 程序');
    ta.value = curCode;
    ta.setAttribute('autocomplete', 'off');
    ta.setAttribute('autocapitalize', 'off');
    ta.setAttribute('spellcheck', 'false');

    function syncOjEditor() {
      var val = ta.value || '';
      var disp = val + (val.slice(-1) === '\n' ? ' ' : '');
      setChildren(hlCode, []);
      if (disp) {
        var frag = document.createDocumentFragment();
        appendHighlightedText(frag, disp);
        hlCode.appendChild(frag);
      }
      var lines = val ? val.split('\n') : [''];
      var numText = '';
      for (var li = 0; li < lines.length; li++) {
        numText += (li + 1) + (li + 1 < lines.length ? '\n' : '');
      }
      gutter.textContent = numText;
      var cs = window.getComputedStyle ? window.getComputedStyle(ta) : null;
      var lh = cs ? parseFloat(cs.lineHeight) : 23;
      if (!lh || isNaN(lh)) lh = 23;
      var targetH = Math.max(210, Math.min(920, Math.ceil((lines.length + 1) * lh + 32)));
      edBody.style.height = targetH + 'px';
      hlLayer.scrollTop = ta.scrollTop;
      hlLayer.scrollLeft = ta.scrollLeft;
      gutter.scrollTop = ta.scrollTop;
    }

    function updateEditorDraft() {
      if (ojRunning) cancelOjPending();
      state.progDrafts[q.id] = ta.value;
      rs.lastRun = null;
      rs.judgeReport = null;
      syncOjEditor();
      renderOjOutput(judgeQuestion, rs);
      renderOjJudge(judgeQuestion, rs);
      setOjButtonsBusy(false);
      scheduleDraftSave();
    }
    ta.addEventListener('input', updateEditorDraft);

    pasteBtn.addEventListener('click', async function () {
      var previous = ta.value;
      ta.focus();
      ta.select();
      try {
        if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') throw new Error('Clipboard unavailable');
        var pasted = await navigator.clipboard.readText();
        if (!ta.isConnected || ta.value !== previous || document.activeElement !== ta) return;
        if (!pasted.trim()) {
          showToast('剪贴板里没有代码');
          return;
        }
        ta.value = pasted.replace(/^\uFEFF/, '');
        updateEditorDraft();
        showToast('已粘贴完整代码');
      } catch (e) {
        if (ta.isConnected && document.activeElement === ta) showToast('请在代码框按 Ctrl+V，或长按后点「粘贴」');
      }
    });
    ta.addEventListener('scroll', function () {
      hlLayer.scrollTop = ta.scrollTop;
      hlLayer.scrollLeft = ta.scrollLeft;
      gutter.scrollTop = ta.scrollTop;
    });
    ta.addEventListener('blur', flushDraftSave);
    ta.addEventListener('keydown', function (e) {
      if (e.key === 'Tab') {
        e.preventDefault();
        var s = ta.selectionStart;
        var endPos = ta.selectionEnd;
        ta.value = ta.value.slice(0, s) + '    ' + ta.value.slice(endPos);
        ta.selectionStart = ta.selectionEnd = s + 4;
        updateEditorDraft();
      } else if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229 && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
        var s2 = ta.selectionStart;
        var e2 = ta.selectionEnd;
        var lineStart = ta.value.lastIndexOf('\n', s2 - 1) + 1;
        var curLine = ta.value.slice(lineStart, s2);
        var mIndent = curLine.match(/^[ \t]*/);
        var indent = mIndent ? mIndent[0] : '';
        var trimmed = curLine.replace(/[ \t]+$/, '');
        if (trimmed && trimmed.slice(-1) === ':') indent += '    ';
        if (indent) {
          e.preventDefault();
          var ins = '\n' + indent;
          ta.value = ta.value.slice(0, s2) + ins + ta.value.slice(e2);
          ta.selectionStart = ta.selectionEnd = s2 + ins.length;
          updateEditorDraft();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        runCurrentCode();
      }
    });

    if (tplBtn) {
      tplBtn.addEventListener('click', function () {
        ta.value = q.starterCode || '';
        updateEditorDraft();
        showToast('已恢复官方 ...... 模板');
      });
    }
    fillBtn.addEventListener('click', function () {
      ta.value = referenceCode;
      updateEditorDraft();
      showToast('已载入完整参考程序');
    });
    clearCodeBtn.addEventListener('click', function () {
      ta.value = '';
      updateEditorDraft();
      ta.focus();
    });
    copyEdBtn.addEventListener('click', function () {
      copyText(copyEdBtn, ta.value);
    });

    codeArea.appendChild(hlLayer);
    codeArea.appendChild(ta);
    edBody.appendChild(gutter);
    edBody.appendChild(codeArea);
    edWrap.appendChild(edHead);
    edWrap.appendChild(edBody);
    stage.appendChild(edWrap);
    syncOjEditor();
  }

  var actBar = document.createElement('div');
  actBar.className = 'oj-action-bar';
  function runCurrentCode() {
    var assembly = fillEditor && fillEditor.assembly(false);
    runSelfTest(judgeQuestion, runSolution, assembly ? assembly.code : undefined, rs, assembly && assembly.missing);
  }

  function submitCurrentCode() {
    var assembly = fillEditor ? fillEditor.assembly(true) : undefined;
    if (assembly === null) return;
    submitReferenceCheck(q, fillEditor ? assembly.code : ta.value,
      fillEditor ? buildFillReference(q) : referenceCode, rs, fillEditor);
  }

  var isTurtle = q.judgeType === 'turtle';
  var subBtn = makeButton(fillEditor ? '提交并看解析' : '提交比对', 'btn primary', '', '');
  subBtn.id = 'oj-submit-btn';
  subBtn.addEventListener('click', submitCurrentCode);
  actBar.appendChild(subBtn);

  var runBtn = makeButton(isTurtle ? '▶ 运行绘图' : '▶ 运行自测', 'btn', '', '');
  runBtn.id = 'oj-run-btn';
  runBtn.addEventListener('click', runCurrentCode);
  actBar.appendChild(runBtn);
  if (fillEditor && !isTurtle && judgeQuestion.tests && judgeQuestion.tests.length) {
    var testsBtn = makeButton('测试输出', 'btn', '', '');
    testsBtn.id = 'oj-tests-btn';
    testsBtn.onclick = function () {
      var assembly = fillEditor.assembly(true);
      if (assembly) submitJudge(judgeQuestion, assembly.code, rs);
    };
    actBar.appendChild(testsBtn);
  }

  if (isTurtle) {
    var clrCanvasBtn = makeButton('清空画布', 'btn', '', '');
    clrCanvasBtn.id = 'oj-clear-canvas-btn';
    clrCanvasBtn.addEventListener('click', function () {
      var cEl = $('oj-turtle-canvas');
      if (cEl) setChildren(cEl, []);
      rs.lastRun = null;
      renderOjOutput(q, rs);
      setOjButtonsBusy(false);
    });
    actBar.appendChild(clrCanvasBtn);
  }
  stage.appendChild(actBar);

  var judgeMount = document.createElement('div');
  judgeMount.id = 'oj-judge-mount';
  stage.appendChild(judgeMount);

  var noteText = fillEditor ? (q.isMock ? '本题 ' + q.score + ' 分，各空均分。' : '每空 1 分。')
    + '逐空比对语句，忽略注释和排版。自测仅用于调试。' : '';
  if (judgeQuestion.checkFile) noteText += ' 浏览器使用精简语料，写入 ' + judgeQuestion.checkFile + '。';
  if (noteText) {
    var infoNote = document.createElement('div');
    infoNote.className = 'oj-action-note';
    infoNote.textContent = noteText;
    stage.appendChild(infoNote);
  }

  if (q.judgeType === 'turtle') {
    var tStage = document.createElement('div');
    tStage.className = 'oj-turtle-stage';
    var tHead = document.createElement('div');
    tHead.className = 'oj-turtle-head';
    var tTitle = document.createElement('span');
    tTitle.textContent = 'Turtle 绘图画布';
    var animLbl = document.createElement('label');
    animLbl.style.display = 'inline-flex';
    animLbl.style.alignItems = 'center';
    animLbl.style.gap = '5px';
    animLbl.style.cursor = 'pointer';
    var animCb = document.createElement('input');
    animCb.type = 'checkbox';
    animCb.id = 'oj-turtle-anim';
    animCb.checked = Boolean(rs.turtleAnimate);
    animCb.addEventListener('change', function () { rs.turtleAnimate = Boolean(animCb.checked); });
    var animTxt = document.createElement('span');
    animTxt.textContent = '动画过程';
    animLbl.appendChild(animCb);
    animLbl.appendChild(animTxt);
    tHead.appendChild(tTitle);
    tHead.appendChild(animLbl);
    var tCanvas = document.createElement('div');
    tCanvas.id = 'oj-turtle-canvas';
    tCanvas.className = 'oj-turtle-canvas';
    tStage.appendChild(tHead);
    tStage.appendChild(tCanvas);
    stage.appendChild(tStage);
  } else {
    var drawer = document.createElement('details');
    drawer.className = 'oj-io-drawer';
    var sum = document.createElement('summary');
    var fileCount = 0;
    if (judgeQuestion.files) fileCount = Object.keys(judgeQuestion.files).length;
    sum.textContent = fileCount
      ? ('自测输入 (stdin) 与预置虚拟文件（共 ' + fileCount + ' 个文件）')
      : '自测标准输入 (stdin) · 运行自测时读取';
    drawer.appendChild(sum);

    var ioBody = document.createElement('div');
    ioBody.className = 'oj-io-body';

    var sinWrap = document.createElement('div');
    var sinLbl = document.createElement('div');
    sinLbl.className = 'oj-io-label';
    sinLbl.textContent = '标准输入 stdin（每行对应一次 input()）';
    var sinTa = document.createElement('textarea');
    sinTa.className = 'oj-io-textarea';
    sinTa.placeholder = '若程序需要 input() 输入，请在此填写测试输入（多行输入按换行分隔）';
    sinTa.value = rs.stdin;
    sinTa.addEventListener('input', function () { rs.stdin = sinTa.value; });
    sinWrap.appendChild(sinLbl);
    sinWrap.appendChild(sinTa);
    ioBody.appendChild(sinWrap);

    if (fileCount) {
      var resetFilesBtn = makeButton('恢复默认虚拟文件内容', 'btn sm', '', '');
      resetFilesBtn.addEventListener('click', function () {
        rs.files = cloneObj(judgeQuestion.files || {});
        renderProgCodeStage(q);
        showToast('已恢复默认测试文件');
      });
      ioBody.appendChild(resetFilesBtn);

      for (var fKey in rs.files) {
        if (!hasOwn(rs.files, fKey)) continue;
        (function (fname) {
          var fw = document.createElement('div');
          var fl = document.createElement('div');
          fl.className = 'oj-io-label';
          fl.textContent = '虚拟文件：' + fname;
          var fta = document.createElement('textarea');
          fta.className = 'oj-io-textarea';
          fta.value = rs.files[fname];
          fta.addEventListener('input', function () { rs.files[fname] = fta.value; });
          fw.appendChild(fl);
          fw.appendChild(fta);
          ioBody.appendChild(fw);
        })(fKey);
      }
    }

    drawer.appendChild(ioBody);
    stage.appendChild(drawer);
  }

  var outMount = document.createElement('div');
  outMount.id = 'oj-output-mount';
  stage.appendChild(outMount);

  renderOjOutput(q, rs);
  renderOjJudge(judgeQuestion, rs);
  setOjButtonsBusy(ojRunning);
  if (fillEditor) {
    stage.appendChild(fillEditor.explanations);
    stage.appendChild(fillEditor.fullReference);
  }
}

function renderProgStudy() {
  var p = state.progActive;
  var q = allProgById[p.ids[p.index]];
  if (displayedProgId !== q.id) {
    displayedProgId = q.id;
    progPracticeMode = q.fill ? 'blanks' : 'run';
  }
  var isMockPaper = Boolean(p.isMock || q.isMock);
  var topic = q.isMock ? null : progTopicById[q.topic];

  $('result').hidden = true;
  $('mcq-view-tools').hidden = true;
  $('question-card').classList.remove('mcq-page-active');
  $('mcq-study-body').hidden = true;
  $('prog-study-body').hidden = false;
  $('flag').hidden = true;
  $('toggle-wrong-btn').hidden = true;
  $('bookmark').hidden = true;
  $('prog-master-btn').hidden = isMockPaper;
  $('prog-review-btn').hidden = isMockPaper;
  $('prog-star-btn').hidden = isMockPaper;
  $('nav-filters').hidden = true;
  $('shortcuts-hint').hidden = true;
  $('nav-drawer-title').textContent = isMockPaper ? '模拟卷题号卡' : '编程题号卡';

  $('study-title').textContent = p.title || (topic ? topic.name : '模拟卷');
  $('position-text').textContent = '第 ' + (p.index + 1) + ' / ' + p.ids.length + ' 题';
  $('top-progress-fill').style.width = Math.round((p.index + 1) * 100 / p.ids.length) + '%';

  if (isMockPaper) {
    $('source').textContent = q.section + ' · ' + q.score + ' 分 · ' + q.source;
  } else {
    $('source').textContent = topic.name + ' · ' + q.source;
    var mastered = contains(state.progMastered, q.id);
    $('prog-master-btn').setAttribute('aria-pressed', String(mastered));
    $('prog-master-btn').textContent = mastered ? '✓ 已掌握' : '✓ 标记掌握';

    var inRev = contains(state.progReview, q.id);
    $('prog-review-btn').setAttribute('aria-pressed', String(inRev));
    $('prog-review-btn').textContent = inRev ? '⚑ 待复习中' : '⚑ 待复习';

    var starred = contains(state.progStars, q.id);
    $('prog-star-btn').setAttribute('aria-pressed', String(starred));
    $('prog-star-btn').textContent = starred ? '★ 已收藏' : '☆ 收藏';
  }

  $('prog-title').textContent = q.title;

  var tagNodes = [];
  for (var ti3 = 0; ti3 < q.tags.length; ti3++) {
    var sp = document.createElement('span');
    sp.className = 'prog-tag';
    sp.textContent = q.tags[ti3];
    tagNodes.push(sp);
  }
  setChildren($('prog-tags'), tagNodes);

  renderProgCodeStage(q);

  var atStart = p.index === 0;
  var atEnd = p.index === p.ids.length - 1;
  $('previous').disabled = atStart;
  $('next').disabled = atEnd;
  $('next').textContent = atEnd ? '最后一题' : '下一题 ›';
  $('m-prev').disabled = atStart;
  $('m-next').disabled = atEnd;
  $('m-next').textContent = atEnd ? '最后一题' : '下一题 ›';
  $('m-sheet').textContent = '题号 ' + (p.index + 1) + '/' + p.ids.length;

  updateProgHeaderAndNav();
  updateTimerDisplay();
  $('nav-legend').textContent = isMockPaper ? '绿底已通过得分 · 白底未通过' : '绿底已掌握 · 红底待复习 · 白底未标记';
}

/* ========= 频道 3：考点速查 ========= */
function renderTemplates() {
  var wrap = $('ref-templates');
  var cards = [];
  for (var i = 0; i < progData.templates.length; i++) {
    var tpl = progData.templates[i];
    var card = document.createElement('article');
    card.className = 'tpl-card';

    var head = document.createElement('div');
    head.className = 'tpl-head';
    var h3 = document.createElement('h3');
    h3.textContent = tpl.title;
    var badge = document.createElement('span');
    badge.className = 'tag-pill';
    badge.textContent = tpl.source;
    head.appendChild(h3);
    head.appendChild(badge);
    card.appendChild(head);

    var sum = document.createElement('p');
    sum.className = 'muted';
    sum.textContent = tpl.summary;
    card.appendChild(sum);

    for (var bi2 = 0; bi2 < tpl.blocks.length; bi2++) {
      var blk = tpl.blocks[bi2];
      var sub = document.createElement('div');
      sub.className = 'tpl-sub';
      sub.textContent = blk.subtitle;
      card.appendChild(sub);
      card.appendChild(buildCodeCard(blk.code, 'Python · 高亮为考点关键行', blk.highlights));
      if (blk.note) {
        var note = document.createElement('p');
        note.className = 'tpl-note';
        note.textContent = blk.note;
        card.appendChild(note);
      }
    }

    if (tpl.table && tpl.table.length) {
      var tbl = document.createElement('table');
      tbl.className = 'ref-table';
      tbl.innerHTML = '<thead><tr><th>写入方法</th><th>说明与示例</th></tr></thead>';
      var tbody = document.createElement('tbody');
      for (var ri = 0; ri < tpl.table.length; ri++) {
        var row = tpl.table[ri];
        var tr = document.createElement('tr');
        var td1 = document.createElement('td');
        var c1 = document.createElement('code');
        c1.textContent = row.method;
        td1.appendChild(c1);
        var td2 = document.createElement('td');
        var dSpan = document.createElement('div');
        dSpan.textContent = row.desc;
        var exPre = document.createElement('div');
        exPre.style.marginTop = '4px';
        exPre.style.fontFamily = 'Consolas,monospace';
        exPre.style.fontSize = '12.5px';
        exPre.style.whiteSpace = 'pre-wrap';
        exPre.textContent = row.example;
        td2.appendChild(dSpan);
        td2.appendChild(exPre);
        tr.appendChild(td1);
        tr.appendChild(td2);
        tbody.appendChild(tr);
      }
      tbl.appendChild(tbody);
      var tableScroll = document.createElement('div');
      tableScroll.className = 'ref-table-scroll';
      tableScroll.appendChild(tbl);
      card.appendChild(tableScroll);
    }
    cards.push(card);
  }
  setChildren(wrap, cards);
}

function renderRefLibs() {
  var pills = $('ref-cat-filters').querySelectorAll('[data-ref-cat]');
  for (var pi2 = 0; pi2 < pills.length; pi2++) {
    var cv = pills[pi2].getAttribute('data-ref-cat');
    pills[pi2].className = 'filter-pill' + (cv === refCat ? ' is-active' : '');
  }
  var kw = $('ref-search').value.trim().toLowerCase();
  var cards = [];
  for (var i = 0; i < progData.libraries.length; i++) {
    var grp = progData.libraries[i];
    if (refCat !== 'all' && grp.category !== refCat) continue;
    var filteredItems = [];
    for (var j = 0; j < grp.items.length; j++) {
      var it = grp.items[j];
      if (!kw) {
        filteredItems.push(it);
      } else {
        var hay = (grp.name + ' ' + grp.importHint + ' ' + it.label + ' ' + it.values.join(' ')).toLowerCase();
        if (hay.indexOf(kw) !== -1) filteredItems.push(it);
      }
    }
    if (!filteredItems.length) continue;

    var card = document.createElement('article');
    card.className = 'lib-card';
    var top = document.createElement('div');
    top.className = 'browse-top';
    var title = document.createElement('strong');
    title.textContent = grp.name;
    var tag = document.createElement('span');
    tag.className = 'tag-pill';
    tag.textContent = grp.category;
    top.appendChild(title);
    top.appendChild(tag);
    card.appendChild(top);

    var hint = document.createElement('p');
    hint.className = 'muted';
    hint.style.fontSize = '13px';
    hint.textContent = grp.importHint;
    card.appendChild(hint);

    for (var k = 0; k < filteredItems.length; k++) {
      var row = document.createElement('div');
      row.className = 'lib-row';
      var rk = document.createElement('div');
      rk.className = 'lib-k';
      rk.textContent = filteredItems[k].label;
      var rv = document.createElement('div');
      rv.className = 'lib-v';
      for (var vi = 0; vi < filteredItems[k].values.length; vi++) {
        var chip = document.createElement('code');
        chip.className = 'lib-chip';
        chip.textContent = filteredItems[k].values[vi];
        rv.appendChild(chip);
      }
      row.appendChild(rk);
      row.appendChild(rv);
      card.appendChild(row);
    }
    cards.push(card);
  }
  if (!cards.length) {
    var empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = '未匹配到相关函数或库';
    cards.push(empty);
  }
  setChildren($('ref-libs'), cards);
}

/* ========= 首页总控与事件 ========= */
function refreshVisibleNav() {
  if ($('study').hidden) return;
  if (mobileNavLayout.matches && !$('nav-drawer').classList.contains('is-open')) return;
  if (studyKind === 'prog' && state.progActive) renderProgNav(state.progActive);
  else if (studyKind === 'mcq' && state.active) renderNav(state.active);
}

function openDrawer() {
  $('sheet-backdrop').hidden = false;
  $('nav-drawer').classList.add('is-open');
  $('m-sheet').setAttribute('aria-expanded', 'true');
  refreshVisibleNav();
}
function closeDrawer() {
  $('sheet-backdrop').hidden = true;
  $('nav-drawer').classList.remove('is-open');
  $('m-sheet').setAttribute('aria-expanded', 'false');
}

function onNavLayoutChange() {
  if (!mobileNavLayout.matches) closeDrawer();
  refreshVisibleNav();
}
if (mobileNavLayout.addEventListener) mobileNavLayout.addEventListener('change', onNavLayoutChange);
else mobileNavLayout.addListener(onNavLayoutChange);

function showHomeChannel(ch) {
  $('view-mcq').hidden = ch !== 'mcq';
  $('view-prog').hidden = ch !== 'prog';
  $('view-mock').hidden = ch !== 'mock';
  $('view-ref').hidden = ch !== 'ref';
}

function renderProgramChannel(ch) {
  if (ch === 'prog') renderProgHome();
  else if (ch === 'mock') renderMockHome();
  else if (ch === 'ref') {
    renderTemplates();
    renderRefLibs();
  }
}

function switchChannel(ch) {
  currentChannel = ch;
  var btns = document.querySelectorAll('[data-channel]');
  for (var i = 0; i < btns.length; i++) {
    btns[i].setAttribute('aria-pressed', String(btns[i].getAttribute('data-channel') === ch));
  }

  var status = $('prog-load-status');
  if (ch === 'mcq' || progData) {
    status.hidden = true;
    showHomeChannel(ch);
    renderProgramChannel(ch);
    return;
  }

  showHomeChannel('');
  status.textContent = '正在加载题库…';
  status.hidden = false;
  ensureProgData().then(function () {
    if (currentChannel !== ch) return;
    status.hidden = true;
    showHomeChannel(ch);
    renderProgramChannel(ch);
  }, function () {
    if (currentChannel !== ch) return;
    status.textContent = '题库加载失败。再点一次这个频道可重试。';
  });
}

function updateReviewShortcuts() {
  $('wrong-count').textContent = String(state.wrong.length);
  $('star-count').textContent = String(state.stars.length);
  $('wrong-shuffle').disabled = !state.wrong.length;
  $('wrong-seq').disabled = !state.wrong.length;
  $('star').disabled = !state.stars.length;
  $('wrong-list').disabled = !state.wrong.length;
  $('star-list').disabled = !state.stars.length;
}

function getPracticeHistory() {
  return window.history.state && window.history.state.pythonPractice;
}

function setPracticeHistory(entry, append) {
  try {
    var history = window.history;
    if (append) history.pushState({ pythonPractice: entry }, '');
    else history.replaceState({ pythonPractice: entry }, '');
  } catch (err) {
    // The page buttons still work if this browser restricts history changes.
  }
}

var practiceNavigationRevision = 0;
var returningHome = false;

function recordStudyNavigation(kind) {
  practiceNavigationRevision++;
  var entry = getPracticeHistory();
  var alreadyStudying = entry && entry.view === 'study';
  if (!alreadyStudying) {
    setPracticeHistory({ view: 'home', channel: currentChannel }, false);
  }
  var study = { view: 'study', kind: kind, channel: currentChannel };
  if (kind === 'mcq') study.key = state.activeKey;
  setPracticeHistory(study, !alreadyStudying);
}

function returnHome() {
  var entry = getPracticeHistory();
  if (entry && entry.view === 'study') {
    if (returningHome) return;
    returningHome = true;
    window.history.back();
    return;
  }
  goHome();
}

function restorePracticeView() {
  practiceNavigationRevision++;
  returningHome = false;
  if (!$('modal-backdrop').hidden) closeModal();
  var entry = getPracticeHistory();
  if (entry && contains(['mcq', 'prog', 'mock', 'ref'], entry.channel) && currentChannel !== entry.channel) {
    switchChannel(entry.channel);
  }

  if (entry && entry.view === 'study') {
    if (entry.kind === 'mcq' && hasOwn(state.sessions, entry.key)) {
      state.activeKey = entry.key;
      state.active = state.sessions[entry.key];
      navFilter = 'all';
      save();
      openSession(true);
      return;
    }
    if (entry.kind === 'prog' && state.progActive) {
      openProgSession(true);
      return;
    }
    setPracticeHistory({ view: 'home', channel: currentChannel }, false);
  }

  goHome();
}

function goHome() {
  practiceNavigationRevision++;
  stopExamTimer();
  if (autoNextTimer) { clearTimeout(autoNextTimer); autoNextTimer = null; }
  cancelOjPending();
  flushDraftSave();
  document.body.className = '';
  $('home').hidden = false;
  $('study').hidden = true;
  $('mobile-bar').hidden = true;
  $('brand').hidden = false;
  $('top-study-left').hidden = true;
  $('timer-badge').hidden = true;
  $('finish').hidden = true;
  $('top-progress-track').hidden = true;
  closeDrawer();

  var solved = state.solved.length;
  var circ = 2 * Math.PI * 35;
  $('hero-solved').textContent = String(solved);
  $('hero-ring').style.strokeDashoffset = String(circ * (1 - solved / bank.length));

  var a = state.active;
  $('resume-strip').hidden = !a;
  if (a) {
    $('resume-title').textContent = a.finished ? (a.mode === 'single' ? '查看上次单题作答' : '查看上次成绩与错题') : '继续上次练习';
    $('resume-sub').textContent = modeTitle(a) + ' · 已答 ' + Object.keys(a.answers).length + ' / ' + a.ids.length + ' 题';
    $('resume-btn-text').textContent = a.finished ? '查看 ›' : '继续 ›';
  }

  updateReviewShortcuts();
  renderSets();
  if (mode === 'browse') renderBrowse();
  if (progData) renderProgramChannel(currentChannel);
  window.scrollTo(0, 0);
}

/* 事件绑定 */
document.querySelector('.channel-bar').addEventListener('click', function (e) {
  var btn = e.target.closest('[data-channel]');
  if (btn) switchChannel(btn.getAttribute('data-channel'));
});

document.querySelector('.seg-tabs').addEventListener('click', function (e) {
  var tab = e.target.closest('[data-mode]');
  if (!tab) return;
  mode = tab.getAttribute('data-mode');
  var tabs = document.querySelectorAll('[data-mode]');
  for (var i = 0; i < tabs.length; i++) {
    tabs[i].setAttribute('aria-pressed', String(tabs[i] === tab));
  }
  $('mode-info').textContent = modeConfig[mode].description;
  var isBrowse = mode === 'browse';
  $('practice-setup').hidden = isBrowse;
  $('browse-panel').hidden = !isBrowse;
  if (isBrowse) {
    browseLimit = 30;
    renderBrowse();
    return;
  }
  $('chapter-order-switch').hidden = mode !== 'chapter';
  $('all-sets').hidden = mode === 'chapter';
  $('amount-row').hidden = mode !== 'exam';
  $('cta-row').hidden = mode === 'chapter';
  renderSets();
});

$('chapter-order-switch').addEventListener('click', function (e) {
  var btn = e.target.closest('[data-chapter-order]');
  if (!btn) return;
  chapterOrder = btn.getAttribute('data-chapter-order');
  var btns = $('chapter-order-switch').querySelectorAll('[data-chapter-order]');
  for (var i = 0; i < btns.length; i++) btns[i].className = 'pill-opt' + (btns[i] === btn ? ' is-active' : '');
});

$('prog-order-switch').addEventListener('click', function (e) {
  var btn = e.target.closest('[data-prog-order]');
  if (!btn) return;
  progOrder = btn.getAttribute('data-prog-order');
  var btns = $('prog-order-switch').querySelectorAll('[data-prog-order]');
  for (var i = 0; i < btns.length; i++) btns[i].className = 'pill-opt' + (btns[i] === btn ? ' is-active' : '');
});

$('all-sets').addEventListener('click', function () {
  scopes[mode] = scopes[mode].length === chapters.length ? [] : [1, 2, 3, 4, 5, 6, 7, 8];
  renderSets();
});

$('amount-presets').addEventListener('click', function (e) {
  var btn = e.target.closest('[data-preset]');
  if (!btn || btn.disabled) return;
  $('amount').value = btn.getAttribute('data-preset');
  renderMultiControls();
});
$('amount').addEventListener('input', renderMultiControls);

$('start').addEventListener('click', function () {
  var qs = availableMultiQuestions();
  var ids = [];
  for (var i = 0; i < qs.length; i++) ids.push(qs[i].id);
  if (!ids.length) return;
  if (mode === 'random') startSession('random', shuffle(ids));
  else if (mode === 'exam') {
    var count = parseInt($('amount').value, 10) || 50;
    startSession('exam', shuffle(ids).slice(0, count));
  }
});

$('theme-toggle').addEventListener('click', function () {
  state.prefs.theme = state.prefs.theme === 'dark' ? 'light' : 'dark';
  applyTheme();
  save();
});
$('settings-open').addEventListener('click', openSettingsModal);
$('brand').addEventListener('click', returnHome);
$('back').addEventListener('click', returnHome);
$('resume-strip').addEventListener('click', openSession);
$('prog-resume-strip').addEventListener('click', openProgSession);

$('wrong-shuffle').addEventListener('click', function () { startSession('wrong', shuffle(state.wrong)); });
$('wrong-seq').addEventListener('click', function () { startSession('wrong', state.wrong.slice()); });
$('star').addEventListener('click', function () { startSession('star', shuffle(state.stars)); });

function openBrowseScope(scope) {
  browseScope = scope;
  browseSet = 0;
  browseLimit = 30;
  browseShowAns = false;
  $('browse-search').value = '';
  $('browse-toggle-ans').setAttribute('aria-pressed', 'false');
  $('browse-toggle-ans').textContent = '显示答案';
  document.querySelector('[data-mode="browse"]').click();
  $('browse-panel').scrollIntoView({ block: 'start' });
}
$('wrong-list').addEventListener('click', function () { openBrowseScope('wrong'); });
$('star-list').addEventListener('click', function () { openBrowseScope('star'); });
$('browse-clear-scope').addEventListener('click', function () { openBrowseScope('all'); });

$('prog-start-review').addEventListener('click', function () { startProgSession('待复习编程题', state.progReview.slice()); });
$('prog-start-random').addEventListener('click', function () {
  var allIds = [];
  for (var i = 0; i < progData.questions.length; i++) allIds.push(progData.questions[i].id);
  startProgSession('随机刷全部 40 题', shuffle(allIds));
});
$('prog-start-star').addEventListener('click', function () { startProgSession('收藏编程题', state.progStars.slice()); });
$('prog-search').addEventListener('input', renderProgHome);
$('mock-timer-toggle').addEventListener('click', function () {
  if (mockTimerRunning) pauseMockTimer();
  else startMockTimer();
});
$('mock-timer-reset').addEventListener('click', resetMockTimer);
$('mock-start-all').addEventListener('click', function () { startMockSession(0); });
$('timer-badge').addEventListener('click', function () {
  if (studyKind === 'prog' && state.progActive && state.progActive.isMock) {
    if (mockTimerRunning) pauseMockTimer();
    else startMockTimer();
  }
});

function goPrev() {
  var cur = studyKind === 'prog' ? state.progActive : state.active;
  if (cur) jump(cur.index - 1);
}
function goNext(clickEvent) {
  if (studyKind === 'prog') {
    var p = state.progActive;
    if (p && p.index + 1 < p.ids.length) jump(p.index + 1);
    return;
  }
  var a = state.active;
  if (!a) return;
  if (a.mode === 'single' && a.finished) {
    if (clickEvent) activateMcqSession(state.activeKey, makeMcqSession('single', a.ids.slice()));
  } else if (a.index + 1 < a.ids.length) jump(a.index + 1);
  else finish();
}
$('previous').addEventListener('click', goPrev);
$('next').addEventListener('click', goNext);
$('m-prev').addEventListener('click', goPrev);
$('m-next').addEventListener('click', goNext);
$('m-sheet').addEventListener('click', openDrawer);
$('sheet-close').addEventListener('click', closeDrawer);
$('sheet-backdrop').addEventListener('click', closeDrawer);
$('finish').addEventListener('click', finish);

$('review-wrong').addEventListener('click', function () { review('wrong'); });
$('review-blank').addEventListener('click', function () { review('blank'); });
$('retry-session-wrong').addEventListener('click', function () {
  var a = state.active;
  if (!a) return;
  var wrongs = [];
  for (var i = 0; i < a.ids.length; i++) {
    if (reviewMatch(byId[a.ids[i]], a, 'wrong')) wrongs.push(a.ids[i]);
  }
  if (wrongs.length) startSession('wrong', shuffle(wrongs));
});

$('bookmark').addEventListener('click', function () {
  var a = state.active;
  if (!a) return;
  var id = a.ids[a.index];
  var starred = !contains(state.stars, id);
  state.stars = setMembership(state.stars, id, starred);
  save();
  $('bookmark').setAttribute('aria-pressed', String(starred));
  $('bookmark').textContent = starred ? '★ 已收藏' : '☆ 收藏';
  if (state.prefs.mcqPage) updateMcqActions(a, byId[id], mcqPageCards[a.index].actions);
});

$('toggle-wrong-btn').addEventListener('click', function () {
  var a = state.active;
  if (!a) return;
  var id = a.ids[a.index];
  var next = !contains(state.wrong, id);
  state.wrong = setMembership(state.wrong, id, next);
  save();
  $('toggle-wrong-btn').setAttribute('aria-pressed', String(next));
  $('toggle-wrong-btn').textContent = next ? '✓ 已在错题本' : '+ 错题';
  if (state.prefs.mcqPage) updateMcqActions(a, byId[id], mcqPageCards[a.index].actions);
  showToast(next ? '已加入错题本' : '已从错题本移出');
});

$('flag').addEventListener('click', function () {
  var a = state.active;
  if (!a) return;
  var id = a.ids[a.index];
  a.flags = setMembership(a.flags, id, !contains(a.flags, id));
  save();
  renderStudy();
});

$('prog-master-btn').addEventListener('click', function () {
  var p = state.progActive;
  if (!p) return;
  var id = p.ids[p.index];
  var next = !contains(state.progMastered, id);
  state.progMastered = setMembership(state.progMastered, id, next);
  if (next) state.progReview = setMembership(state.progReview, id, false);
  save();
  renderProgStudy();
  showToast(next ? '已标记掌握' : '已取消掌握');
});

$('prog-review-btn').addEventListener('click', function () {
  var p = state.progActive;
  if (!p) return;
  var id = p.ids[p.index];
  var next = !contains(state.progReview, id);
  state.progReview = setMembership(state.progReview, id, next);
  save();
  renderProgStudy();
  showToast(next ? '已加入待复习' : '已移出待复习');
});

$('copy-ai-btn').addEventListener('click', function () {
  var promptText = buildAskAiPrompt();
  if (!promptText) return;
  copyText($('copy-ai-btn'), promptText, '已复制整题，可直接粘贴去问 AI');
});

$('prog-star-btn').addEventListener('click', function () {
  var p = state.progActive;
  if (!p) return;
  var id = p.ids[p.index];
  var next = !contains(state.progStars, id);
  state.progStars = setMembership(state.progStars, id, next);
  save();
  renderProgStudy();
});

$('prog-mode-switch').addEventListener('click', function (e) {
  var btn = e.target.closest('[data-pmode]');
  if (!btn || !state.progActive) return;
  cancelOjPending();
  flushDraftSave();
  progPracticeMode = btn.getAttribute('data-pmode');
  var q = allProgById[state.progActive.ids[state.progActive.index]];
  renderProgCodeStage(q);
  if (progPracticeMode === 'run') {
    var editor = $('oj-code-editor');
    editor.focus({ preventScroll: true });
    if (q.starterCode && editor.value === q.starterCode) editor.select();
  }
});

function updateMcqToolbarOffset() {
  $('study').style.setProperty('--mcq-toolbar-top', document.querySelector('.topbar').offsetHeight + 'px');
  $('study').style.setProperty('--mcq-toolbar-height', $('study-heading').offsetHeight + 'px');
}

$('mcq-view-layout').addEventListener('click', function () {
  if (!state.active || studyKind !== 'mcq') return;
  state.prefs.mcqPage = !state.prefs.mcqPage;
  if (autoNextTimer) { clearTimeout(autoNextTimer); autoNextTimer = null; }
  save();
  renderStudy();
  if (state.prefs.mcqPage) scrollToMcqPageQuestion(state.active);
  else window.scrollTo(0, 0);
});

$('mcq-view-grade').addEventListener('change', function (e) {
  if (!state.active || studyKind !== 'mcq' || state.active.mode === 'exam') return;
  state.prefs.mcqGrade = e.target.value;
  if (autoNextTimer) { clearTimeout(autoNextTimer); autoNextTimer = null; }
  save();
  renderStudy();
});

window.addEventListener('scroll', trackMcqPageScroll, { passive: true });
window.addEventListener('resize', updateMcqToolbarOffset);

$('mcq-study-body').addEventListener('click', function (e) {
  if (e.target.closest('[data-copy], [data-run-code]')) return;
  var row = e.target.closest('[data-pick-orig]');
  var confirm = e.target.closest('[data-confirm-mcq]');
  var action = e.target.closest('[data-mcq-action]');
  var a = state.active;
  var sel = window.getSelection ? window.getSelection().toString() : '';
  if (!a || (!row && !confirm && !action) || (row && sel && !e.target.closest('[data-answer]'))) return;
  var card = e.target.closest('[data-mcq-index]');
  if (card) {
    a.index = Number(card.dataset.mcqIndex);
    updateMcqPosition(a);
  }
  if (action) {
    var id = action.getAttribute('data-mcq-action');
    if (id === 'copy-ai-btn') copyText(action, buildAskAiPrompt(), '已复制整题，可直接粘贴去问 AI');
    else $(id).click();
    save();
    refreshVisibleNav();
    return;
  }
  if (confirm) {
    var qid = a.ids[a.index];
    if (!a.finished && a.mode !== 'exam' && mcqGradeMode() === 'confirm' &&
        !a.answers[qid] && a.pendingAnswers && a.pendingAnswers[qid]) {
      commitMcqAnswer(a, qid, a.pendingAnswers[qid]);
    }
    return;
  }
  if (card && (a.finished || (a.mode !== 'exam' && a.answers[a.ids[a.index]]))) {
    save();
    refreshVisibleNav();
  }
  choose(row.getAttribute('data-pick-orig'));
});

$('nav-filters').addEventListener('click', function (e) {
  var chip = e.target.closest('[data-nav-filter]');
  if (!chip) return;
  navFilter = chip.getAttribute('data-nav-filter');
  refreshVisibleNav();
});

$('nav').addEventListener('click', function (e) {
  var target = e.target.closest('[data-index]');
  if (!target) return;
  closeDrawer();
  jump(parseInt(target.getAttribute('data-index'), 10));
});

$('browse-filters').addEventListener('click', function (e) {
  var pill = e.target.closest('[data-bset]');
  if (!pill) return;
  browseSet = parseInt(pill.getAttribute('data-bset'), 10) || 0;
  browseLimit = 30;
  renderBrowse();
});
$('browse-search').addEventListener('input', function () {
  browseLimit = 30;
  renderBrowse();
});
$('browse-toggle-ans').addEventListener('click', function () {
  browseShowAns = !browseShowAns;
  $('browse-toggle-ans').setAttribute('aria-pressed', String(browseShowAns));
  $('browse-toggle-ans').textContent = browseShowAns ? '显示答案' : '隐藏答案';
  renderBrowse();
});
$('browse-more').addEventListener('click', function () {
  browseLimit += 30;
  renderBrowse();
});

$('ref-cat-filters').addEventListener('click', function (e) {
  var pill = e.target.closest('[data-ref-cat]');
  if (!pill) return;
  refCat = pill.getAttribute('data-ref-cat');
  renderRefLibs();
});
$('ref-search').addEventListener('input', renderRefLibs);

$('modal-x').addEventListener('click', closeModal);
$('modal-backdrop').addEventListener('click', function (e) {
  if (e.target === $('modal-backdrop')) closeModal();
});

/* 手机端左右滑动切题（代码块、编辑器、画布、折叠区豁免） */
(function setupSwipe() {
  var startX = 0;
  var startY = 0;
  var tracking = false;
  var card = $('question-card');
  card.addEventListener('touchstart', function (e) {
    if (!e.touches || e.touches.length !== 1) return;
    if (studyKind === 'mcq' && state.prefs.mcqPage) { tracking = false; return; }
    if (e.target.closest('pre, .code-wrap, button, textarea, input, canvas, .oj-turtle-stage, .oj-editor-wrap, .oj-editor-body, .oj-code-area, .oj-gutter, details, summary')) {
      tracking = false;
      return;
    }
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    tracking = true;
  }, { passive: true });
  card.addEventListener('touchend', function (e) {
    if (!tracking || !e.changedTouches || e.changedTouches.length !== 1) return;
    tracking = false;
    var dx = e.changedTouches[0].clientX - startX;
    var dy = e.changedTouches[0].clientY - startY;
    if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      if (dx < 0) goNext();
      else goPrev();
    }
  }, { passive: true });
})();

document.addEventListener('keydown', function (e) {
  if (!$('modal-backdrop').hidden) {
    if (e.key === 'Escape') closeModal();
    return;
  }
  if ($('study').hidden || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.repeat || e.isComposing) return;
  if (e.target && e.target.closest && e.target.closest('input, textarea, select, [contenteditable="true"]')) return;

  if (studyKind === 'mcq') {
    var upper = e.key.toUpperCase();
    var idx = LETTERS.indexOf(upper);
    if (idx === -1 && (e.key === '1' || e.key === '2' || e.key === '3' || e.key === '4')) {
      idx = parseInt(e.key, 10) - 1;
    }
    if (idx !== -1 && state.active) {
      e.preventDefault();
      var focusedCard = e.target && e.target.closest && e.target.closest('[data-mcq-index]');
      if (focusedCard) {
        state.active.index = Number(focusedCard.dataset.mcqIndex);
        updateMcqPosition(state.active);
      }
      var qid = state.active.ids[state.active.index];
      var order = getOrderForQuestion(state.active, qid);
      choose(LETTERS[order[idx]]);
      return;
    }
  }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    if (e.target && e.target.closest && e.target.closest('pre, .code-wrap')) return;
    e.preventDefault();
    if (e.key === 'ArrowLeft') goPrev();
    else goNext();
  }
});

window.addEventListener('pagehide', flushDraftSave);
window.addEventListener('popstate', restorePracticeView);

initBrowseFilters();
applyTheme();
document.querySelector('[data-mode="chapter"]').click();
restorePracticeView();
