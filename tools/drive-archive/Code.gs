/**
 * 테크 브리핑 Drive 보관 — Google Apps Script
 *
 * Gmail로 받은 "테크 브리핑" 메일을 Google Drive에 날짜별 .md 파일로 저장하고,
 * (선택) 기사 1건을 1행으로 구글 시트에 쌓는다. 처음 실행하면 지난 메일도 모두 저장한다.
 * 메일 본문을 그대로 옮길 뿐 내용을 고쳐 쓰지 않는다.
 *
 * 설치: script.google.com → 새 프로젝트 → 이 코드 전체를 붙여넣고 저장 → setup 실행 → 권한 승인.
 *       그 뒤로는 매일 자동으로 실행된다.
 * 멈추기: teardown 실행 (저장된 파일과 시트는 그대로 남는다).
 * 설명서: morning-tech-briefing 저장소의 tools/drive-archive/README.md
 */

// ===== 설정 (필요하면 여기만 바꾸세요. 바꾼 뒤에는 저장하고 setup을 한 번 더 실행) =====
const CONFIG = {
  // 찾을 메일 (Gmail 검색어). 발신 주소나 메일 제목이 바뀌면 여기도 바꾼다.
  searchQuery: 'from:onboarding@resend.dev subject:(테크 브리핑)',
  // 내 드라이브에 만들 폴더
  folderName: '테크 브리핑 보관',
  // 파일 이름 뒷부분 → "2026-12-18 테크 브리핑.md"
  fileTitle: '테크 브리핑',
  // true면 2026-12 같은 월별 하위 폴더에 나눠 저장
  monthlySubfolders: true,
  // true면 기사 1건 = 1행으로 구글 시트에 쌓는다
  saveSheet: true,
  sheetName: '테크 브리핑 기사 목록',
  // true면 메일 HTML도 .html로 저장 (본문을 기사 단위로 못 나눈 메일은 이 값과 상관없이 저장)
  saveHtml: false,
  // 저장한 메일에 붙일 Gmail 라벨 ('' 이면 붙이지 않음)
  gmailLabel: '테크 브리핑 저장됨',
  // 매일 실행 시각: 이 시(時)의 15~45분 사이 (정확한 분은 Google이 정함)
  dailyHour: 9,
  timeZone: 'Asia/Seoul',
};
// =====================================================================================

const MAX_RUN_MS = 4.5 * 60 * 1000; // 실행 1회 6분 제한 전에 멈추고 1분 뒤 이어서 저장
const COMMIT_EVERY = 50;            // 이만큼 처리할 때마다 시트·라벨·진행 상황을 기록
const SHEET_TAB = '기사';
const SHEET_HEADER = ['날짜', '번호', '분야', '헤드라인', '요약', '출처', '링크', '링크 종류', '받은 시각', '메일 제목', 'Gmail ID'];
const PROP = { last: 'lastSavedMs', lastId: 'lastSavedId', folder: 'folderId', sheet: 'sheetId' };

/** 처음 한 번 실행: 권한 승인, 매일 자동 실행 등록, 지난 메일 저장 */
function setup() {
  if (typeof ScriptApp.requireAllScopes === 'function') {
    // 권한 항목 중 하나라도 빠졌으면 여기서 멈추고 승인 화면을 다시 띄운다
    ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL);
  }
  installDailyTrigger_();
  console.log(`매일 ${CONFIG.dailyHour}시 15~45분쯤(${CONFIG.timeZone}) 자동으로 실행되도록 등록했습니다.`);
  archive();
  const folder = getArchiveFolder_();
  console.log(`보관 폴더: ${folder.getUrl()}`);
  if (CONFIG.saveSheet) console.log(`기사 목록 시트: ${getSheet_(folder).getParent().getUrl()}`);
}

/** 매일 자동 실행되는 함수. 직접 실행해도 된다 (새 메일만 저장). */
function archive() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10 * 1000)) {
    console.log('다른 실행이 진행 중이라 이번에는 건너뜁니다.');
    return;
  }
  try {
    deleteTriggers_('continueArchive');
    runArchive_();
  } finally {
    lock.releaseLock();
  }
}

/** 저장할 메일이 많아 시간 제한에 걸렸을 때 1분 뒤 자동으로 이어서 실행된다. */
function continueArchive() {
  archive();
}

/** 자동 실행을 끈다. 저장된 파일과 시트는 그대로 남는다. */
function teardown() {
  deleteTriggers_(null);
  console.log('자동 실행을 껐습니다. 저장된 파일과 시트는 그대로 있습니다. 다시 켜려면 setup을 실행하세요.');
}

// ---------------------------------------------------------------- 저장 흐름

function runArchive_() {
  const started = Date.now();
  const props = PropertiesService.getScriptProperties();
  const root = getArchiveFolder_();
  const sheet = CONFIG.saveSheet ? getSheet_(root) : null;
  const label = CONFIG.gmailLabel ? getLabel_() : null;
  // 폴더나 시트를 새로 만들었으면 위 두 줄이 진행 기록을 지운다 → 처음부터 다시 훑는다
  const lastMs = Number(props.getProperty(PROP.last) || 0);
  const lastId = props.getProperty(PROP.lastId) || '';

  const messages = findNewMessages_(lastMs, lastId);
  if (!messages.length) {
    console.log('새로 저장할 메일이 없습니다.');
    return;
  }
  console.log(`저장할 메일 ${messages.length}통 (${fmt_(messages[0].getDate(), 'yyyy-MM-dd')} ~ ` +
    `${fmt_(messages[messages.length - 1].getDate(), 'yyyy-MM-dd')})`);

  const sheetIds = sheet ? existingIds_(sheet) : null;
  const subfolders = {};
  const count = { mails: 0, files: 0, rows: 0, unparsed: 0 };
  let rows = [];
  let threads = {};
  let mark = null;

  const commit = () => {
    if (sheet && rows.length) {
      sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, SHEET_HEADER.length).setValues(rows);
      count.rows += rows.length;
      rows = [];
    }
    const list = Object.keys(threads).map((k) => threads[k]);
    for (let i = 0; label && i < list.length; i += 100) label.addToThreads(list.slice(i, i + 100));
    threads = {};
    if (mark) props.setProperties({ [PROP.last]: String(mark.ms), [PROP.lastId]: mark.id });
  };

  for (let i = 0; i < messages.length; i++) {
    if (Date.now() - started > MAX_RUN_MS) {
      commit();
      scheduleContinue_();
      console.log(`실행 시간 제한 때문에 여기서 멈춥니다. 남은 ${messages.length - i}통은 1분 뒤 자동으로 이어서 저장합니다.`);
      logSummary_(count);
      return;
    }
    const msg = messages[i];
    const saved = saveMessage_(msg, root, subfolders);
    count.mails++;
    count.files += saved.files;
    if (!saved.parsed) count.unparsed++;
    if (sheet && !sheetIds.has(msg.getId())) {
      saved.rows.forEach((r) => rows.push(r));
      sheetIds.add(msg.getId());
    }
    if (label) {
      const t = msg.getThread();
      threads[t.getId()] = t;
    }
    mark = { ms: msg.getDate().getTime(), id: msg.getId() };
    if (count.mails % COMMIT_EVERY === 0) commit();
  }
  commit();
  logSummary_(count);
}

function logSummary_(count) {
  let line = `저장 완료: 메일 ${count.mails}통, 새 파일 ${count.files}개`;
  if (CONFIG.saveSheet) line += `, 시트 ${count.rows}행`;
  if (count.unparsed) line += ` (기사 단위로 못 나눈 메일 ${count.unparsed}통은 본문 전체와 HTML을 저장)`;
  console.log(line);
}

/** 마지막으로 저장한 메일 뒤에 온 브리핑 메일을 오래된 순서로 돌려준다. */
function findNewMessages_(lastMs, lastId) {
  let query = CONFIG.searchQuery;
  // Gmail의 after:는 날짜 단위(태평양 시간 기준)라 이틀 여유를 두고, 정확한 비교는 아래에서 한다
  if (lastMs > 0) query += ` after:${fmt_(new Date(lastMs - 2 * 86400000), 'yyyy/MM/dd')}`;
  const from = (CONFIG.searchQuery.match(/from:\s*([^\s()]+)/i) || [])[1];
  const found = [];
  for (let start = 0; ; start += 100) {
    const threads = GmailApp.search(query, start, 100);
    if (!threads.length) break;
    GmailApp.getMessagesForThreads(threads).forEach((list) => list.forEach((m) => {
      if (m.isDraft() || m.isInTrash()) return;
      // 같은 스레드의 내 답장 같은 다른 메일은 빼고 브리핑 발신 주소만
      if (from && String(m.getFrom()).toLowerCase().indexOf(from.toLowerCase()) < 0) return;
      const t = m.getDate().getTime();
      if (t > lastMs || (t === lastMs && m.getId() !== lastId)) found.push(m);
    }));
    if (threads.length < 100) break;
  }
  return found.sort((a, b) => a.getDate().getTime() - b.getDate().getTime());
}

/** 메일 1통을 .md(필요하면 .html)로 저장하고 시트에 넣을 행을 돌려준다. */
function saveMessage_(msg, root, subfolders) {
  const received = msg.getDate();
  const text = msg.getPlainBody() || '';
  const parsed = parseBriefing_(text);
  const ok = parsed.items.length > 0;
  const date = parsed.date || fmt_(received, 'yyyy-MM-dd');
  const folder = CONFIG.monthlySubfolders ? subfolder_(root, date.slice(0, 7), subfolders) : root;
  const meta = { date: date, received: isoTime_(received), subject: msg.getSubject(), id: msg.getId() };

  // 같은 날 메일이 여러 통이면 "… (2).md", "… (3).md". 이미 저장한 메일이면 그 이름을 다시 쓴다.
  const slot = fileSlot_(folder, `${date} ${CONFIG.fileTitle}`, meta.id);
  let files = 0;
  if (!slot.saved) {
    createTagged_(folder, `${slot.stem}.md`, briefingToMarkdown_(meta, parsed, text), MimeType.PLAIN_TEXT, meta.id);
    files++;
  }
  if ((CONFIG.saveHtml || !ok) && nameState_(folder, `${slot.stem}.html`, meta.id) === 'free') {
    createTagged_(folder, `${slot.stem}.html`, msg.getBody(), MimeType.HTML, meta.id);
    files++;
  }
  const rows = ok ? briefingToRows_(meta, parsed, fmt_(received, 'yyyy-MM-dd HH:mm')) : [];
  return { files: files, rows: rows, parsed: ok };
}

// ---------------------------------------------------------------- 메일 본문 → 기사

/**
 * 메일의 텍스트 본문(src/email-template.mjs의 buildEmailText 형식)을 기사 목록으로 나눈다.
 *   Morning Tech Briefing — 2026년 12월 18일 금요일 (KST)
 *   ⚠️ (비용 경고, 있을 때만)
 *   [01] (AI) 헤드라인
 *        요약
 *        출처: 매체
 *        https://… 또는 관련 기사 검색: https://…
 *   — 꼬리말
 */
function parseBriefing_(text) {
  const out = { title: '', date: '', alert: '', items: [], footer: [] };
  let item = null;
  String(text || '').replace(/\r\n?/g, '\n').split('\n').forEach((raw) => {
    const line = raw.trim();
    if (!line) {
      item = null;
      return;
    }
    const head = line.match(/^\[(\d{1,3})\]\s*\(([^)]*)\)\s*(.*)$/);
    if (head) {
      item = { no: ('0' + head[1]).slice(-Math.max(2, head[1].length)), category: head[2].trim(),
        headline: head[3].trim(), summary: '', source: '', url: '', linkType: '' };
      out.items.push(item);
      return;
    }
    if (item) {
      const source = line.match(/^출처\s*[:：]\s*(.*)$/);
      const link = line.match(/^(관련 기사 검색\s*[:：]\s*)?(https?:\/\/\S+)$/);
      if (source && !item.source) item.source = source[1].trim();
      else if (link && !item.url) {
        item.url = link[2];
        item.linkType = link[1] ? '검색' : '원문';
      } else item.summary = item.summary ? `${item.summary} ${line}` : line;
      return;
    }
    if (!out.title && !out.items.length) out.title = line;
    else if (!out.items.length && line.indexOf('⚠') === 0) out.alert = line;
    else out.footer.push(line);
  });
  const d = out.title.match(/(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일/);
  if (d) out.date = `${d[1]}-${('0' + d[2]).slice(-2)}-${('0' + d[3]).slice(-2)}`;
  return out;
}

function briefingToMarkdown_(meta, parsed, text) {
  const out = [
    '---',
    `date: ${meta.date}`,
    `received: ${meta.received}`,
    `subject: ${JSON.stringify(meta.subject)}`,
    `gmail_id: ${meta.id}`,
    '---',
    '',
  ];
  if (!parsed.items.length) {
    // 기사 단위로 나누지 못한 메일은 본문을 그대로 둔다
    out.push(`# ${meta.subject}`, '', String(text || '').trim(), '');
    return out.join('\n');
  }
  out.push(`# ${parsed.title || meta.subject}`, '');
  if (parsed.alert) out.push(`> ${parsed.alert}`, '');
  parsed.items.forEach((it) => {
    out.push(`## ${it.no}. [${it.category}] ${it.headline}`, '');
    if (it.summary) out.push(it.summary, '');
    if (it.source) out.push(`- 출처: ${it.source}`);
    if (it.url) out.push(`- ${it.linkType === '검색' ? '관련 기사 검색' : '원문'}: ${it.url}`);
    out.push('');
  });
  if (parsed.footer.length) {
    out.push('---', '');
    parsed.footer.forEach((line) => out.push(line, ''));
  }
  return out.join('\n').replace(/\n+$/, '\n');
}

function briefingToRows_(meta, parsed, receivedText) {
  return parsed.items.map((it) => [
    meta.date, Number(it.no), asText_(it.category), asText_(it.headline), asText_(it.summary),
    asText_(it.source), asText_(it.url), it.linkType, receivedText, asText_(meta.subject), `'${meta.id}`,
  ]);
}

/** 시트가 글을 수식으로 읽지 않도록 = + - @ 로 시작하면 앞에 '를 붙인다 (시트에는 보이지 않음). */
function asText_(v) {
  const s = String(v || '');
  return /^[=+\-@]/.test(s) ? `'${s}` : s;
}

// ---------------------------------------------------------------- Drive · 시트 · Gmail

/** 보관 폴더. 처음 만들거나 다른 폴더로 바뀌면 진행 기록을 지워 처음부터 다시 저장하게 한다. */
function getArchiveFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty(PROP.folder);
  if (id) {
    try {
      const saved = DriveApp.getFolderById(id);
      if (!saved.isTrashed()) return saved;
    } catch (e) {
      // 지워졌거나 열 수 없는 폴더 → 아래에서 다시 찾거나 만든다
    }
  }
  const folder = firstAlive_(DriveApp.getRootFolder().getFoldersByName(CONFIG.folderName)) ||
    DriveApp.createFolder(CONFIG.folderName);
  props.deleteProperty(PROP.last);
  props.deleteProperty(PROP.lastId);
  props.deleteProperty(PROP.sheet);
  props.setProperty(PROP.folder, folder.getId());
  return folder;
}

/** 기사 목록 시트. 새로 만들면 진행 기록을 지워 지난 기사도 다시 채우게 한다. */
function getSheet_(folder) {
  const props = PropertiesService.getScriptProperties();
  let ss = null;
  const id = props.getProperty(PROP.sheet);
  if (id) {
    try {
      if (!DriveApp.getFileById(id).isTrashed()) ss = SpreadsheetApp.openById(id);
    } catch (e) {
      // 지워진 시트 → 아래에서 다시 찾거나 만든다
    }
  }
  if (!ss) {
    const it = folder.getFilesByName(CONFIG.sheetName);
    while (it.hasNext() && !ss) {
      const f = it.next();
      if (!f.isTrashed() && f.getMimeType() === MimeType.GOOGLE_SHEETS) ss = SpreadsheetApp.openById(f.getId());
    }
  }
  if (!ss) {
    ss = SpreadsheetApp.create(CONFIG.sheetName);
    DriveApp.getFileById(ss.getId()).moveTo(folder);
    const tab = ss.getSheets()[0];
    tab.setName(SHEET_TAB);
    tab.getRange(1, 1, 1, SHEET_HEADER.length).setValues([SHEET_HEADER]).setFontWeight('bold');
    tab.setFrozenRows(1);
    props.deleteProperty(PROP.last);
    props.deleteProperty(PROP.lastId);
  }
  props.setProperty(PROP.sheet, ss.getId());
  return ss.getSheetByName(SHEET_TAB) || ss.getSheets()[0];
}

function existingIds_(sheet) {
  const ids = new Set();
  const n = sheet.getLastRow() - 1;
  if (n > 0) sheet.getRange(2, SHEET_HEADER.length, n, 1).getValues().forEach((r) => ids.add(String(r[0])));
  return ids;
}

function subfolder_(root, name, cache) {
  if (!cache[name]) cache[name] = firstAlive_(root.getFoldersByName(name)) || root.createFolder(name);
  return cache[name];
}

function firstAlive_(it) {
  while (it.hasNext()) {
    const f = it.next();
    if (!f.isTrashed()) return f;
  }
  return null;
}

/** 이 메일(id)을 이미 저장한 이름이 있으면 그것을, 없으면 비어 있는 이름을 고른다. */
function fileSlot_(folder, base, id) {
  for (let n = 1; n <= 99; n++) {
    const stem = n === 1 ? base : `${base} (${n})`;
    const state = nameState_(folder, `${stem}.md`, id);
    if (state !== 'other') return { stem: stem, saved: state === 'mine' };
  }
  throw new Error(`파일 이름을 정하지 못했습니다: ${base}`);
}

/** 'mine' = 이 메일을 저장한 파일이 있음, 'other' = 다른 메일이 쓰는 이름, 'free' = 비어 있음 */
function nameState_(folder, name, id) {
  const it = folder.getFilesByName(name);
  let state = 'free';
  while (it.hasNext()) {
    const f = it.next();
    if (f.isTrashed()) continue;
    if (f.getDescription() === tag_(id)) return 'mine';
    state = 'other';
  }
  return state;
}

function createTagged_(folder, name, content, mimeType, id) {
  return folder.createFile(name, content, mimeType).setDescription(tag_(id));
}

function tag_(id) {
  return `gmail:${id}`;
}

function getLabel_() {
  return GmailApp.getUserLabelByName(CONFIG.gmailLabel) || GmailApp.createLabel(CONFIG.gmailLabel);
}

// ---------------------------------------------------------------- 트리거 · 시간

function installDailyTrigger_() {
  deleteTriggers_('archive');
  ScriptApp.newTrigger('archive').timeBased()
    .atHour(CONFIG.dailyHour).nearMinute(30).everyDays(1).inTimezone(CONFIG.timeZone)
    .create();
}

function scheduleContinue_() {
  deleteTriggers_('continueArchive');
  ScriptApp.newTrigger('continueArchive').timeBased().after(60 * 1000).create();
}

/** handler가 null이면 이 프로젝트의 트리거를 모두 지운다. */
function deleteTriggers_(handler) {
  ScriptApp.getProjectTriggers().forEach((t) => {
    if (!handler || t.getHandlerFunction() === handler) ScriptApp.deleteTrigger(t);
  });
}

function fmt_(date, pattern) {
  return Utilities.formatDate(date, CONFIG.timeZone, pattern);
}

/** 2026-12-18T07:51:39+09:00 */
function isoTime_(date) {
  return fmt_(date, "yyyy-MM-dd'T'HH:mm:ss") + fmt_(date, 'Z').replace(/(\d{2})(\d{2})$/, '$1:$2');
}
