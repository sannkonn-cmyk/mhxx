// 画面まわり。中身の判定は GosekiCore にある。
(() => {
  const C = GosekiCore;
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  const st = {
    slots: [], // 各セーブデータの { n, used, name, hr, charms, err }
    slot: null, charms: [], hr: 7, x: new Set(),
    res: [], newIds: new Set(), baseline: null, baselineLabel: '', storageOk: true,
    gone: new Set(), // 売却・マカ錬金で処分済みにした護石の i
  };

  // ---- localStorage（file:// では使えないことがあるので全部 try/catch）----
  const store = {
    get(k) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch (e) { st.storageOk = false; return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { st.storageOk = false; return false; } },
  };
  try { localStorage.getItem('goseki.test'); } catch (e) { st.storageOk = false; }

  function showError(msg) {
    const el = $('error');
    el.textContent = msg; el.hidden = !msg;
    if (msg) $('main').hidden = true;
  }

  // ---- ファイル読み込み ----
  async function loadSystem(file) {
    showError('');
    $('filename').textContent = file ? `${file.name}（${file.size.toLocaleString()}バイト）` : '';
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const slots = C.readSlots(buf);
      const used = slots.filter(s => s.used);
      if (!used.length) throw new C.GosekiError('セーブデータ1〜3が全部空いてる（キャラがいない）みたい。キャラのいるセーブの system を入れてね。');
      const read = slots.map(s => {
        const o = { n: s.n, used: s.used, name: s.name, hr: s.hr, charms: [], err: '' };
        if (s.used) try { o.charms = C.readCharms(buf, s, DATA); } catch (e) { if (!(e instanceof C.GosekiError)) throw e; o.err = e.message; }
        return o;
      });
      if (read.some(s => s.charms.length)) store.set(LAST_KEY, { at: new Date().toISOString(), slots: read });
      openSlots(read);
    } catch (e) {
      showError(e instanceof C.GosekiError ? e.message : `読み込みに失敗した：${e.message}`);
      setupLast();
    }
  }

  function openSlots(slots) {
    st.slots = slots;
    const used = slots.filter(s => s.used);
    $('lastbar').hidden = true;
    const sel = $('charsel');
    sel.innerHTML = slots.map(s => `<option value="${s.n}"${s.used ? '' : ' disabled'}>セーブデータ${s.n}：${s.used ? esc(s.name || '（名前なし）') + ' HR' + s.hr : '（空き）'}</option>`).join('');
    $('charsel-wrap').hidden = used.length < 2;
    selectSlot(used[0].n);
  }

  // ---- 前回のデータ ----
  // 一覧に必要な分（キャラ名・HR・護石）だけをブラウザに覚えておく。system そのものは保存しない
  const LAST_KEY = 'goseki.v1.last';
  function getLast() {
    const d = store.get(LAST_KEY);
    const okCharm = c => c && Number.isInteger(c.i) && DATA.kinds.includes(c.kind) && c.slot >= 0 && c.slot <= 3 &&
      Array.isArray(c.S) && c.S.every(t => Array.isArray(t) && DATA.skills.includes(t[0]) && Number.isInteger(t[1]));
    const good = d && !isNaN(new Date(d.at)) && Array.isArray(d.slots) && d.slots.length === 3 && d.slots.some(s => s && s.used) &&
      d.slots.every((s, k) => s && s.n === k + 1 && Array.isArray(s.charms) && s.charms.every(okCharm));
    return good ? d : null;
  }
  const lastWhen = d => new Date(d.at).toLocaleString('ja-JP');
  function setupLast() {
    const d = getLast();
    $('lastbar').hidden = !d;
    if (d) $('lastinfo').textContent = `${lastWhen(d)} に読み込んだもの（` +
      d.slots.filter(s => s.used).map(s => `${s.name || '名前なし'}：護石${s.charms.length}個`).join('、') + '）';
  }
  function openLast() {
    const d = getLast();
    if (!d) { setupLast(); return; }
    showError('');
    $('filename').textContent = `前回のデータを表示中（${lastWhen(d)} に読み込んだもの）。護石が増えたら system を入れ直してね`;
    openSlots(d.slots);
  }

  function selectSlot(n) {
    showError('');
    try {
      const slot = st.slots[n - 1];
      if (slot.err) throw new C.GosekiError(slot.err);
      const charms = slot.charms;
      if (!charms.length) throw new C.GosekiError(`セーブデータ${n}の装備ボックスに護石が1個もなかった。`);
      st.slot = slot; st.charms = charms;
      $('charsel').value = String(n);
      $('charinfo').textContent = `セーブデータ${n}：${slot.name || '（名前なし）'}（HR${slot.hr}）`;
      setupHr(slot.hr);
      setupNew();
      setupGone();
      $('main').hidden = false;
      rejudge();
    } catch (e) {
      showError(e instanceof C.GosekiError ? e.message : `読み込みに失敗した：${e.message}`);
    }
  }

  function setupHr(saveHr) {
    const max = Math.max(...DATA.decos.filter(d => d.hr < 99).map(d => d.hr));
    const opts = [];
    for (let h = 1; h <= max; h++) opts.push(`<option value="${h}">HR${h}まで</option>`);
    opts.push('<option value="99">全部</option>');
    $('hrsel').innerHTML = opts.join('');
    st.hr = Math.min(Math.max(saveHr || 1, 1), max);
    $('hrsel').value = String(st.hr);
  }

  // ---- NEW（前回から増えた護石）----
  const histKey = () => `goseki.v1.history.slot${st.slot.n}`;
  const sameKeys = (a, b) => a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n');
  function setupNew() {
    const keys = st.charms.map(C.charmKey);
    const now = new Date().toISOString();
    const h = store.get(histKey()) || {};
    let base;
    if (h.cur && sameKeys(h.cur.keys, keys)) base = h.prev || null; // 同じセーブを入れ直したときは前回の比較を続ける
    else { base = h.cur || null; store.set(histKey(), { prev: base, cur: { keys, at: now } }); }
    st.baseline = base ? base.keys : null;
    st.baselineLabel = base ? `前回（${new Date(base.at).toLocaleString('ja-JP')}、${base.keys.length}個）` : '';
  }
  function updateNewInfo() {
    st.newIds = st.baseline ? C.newSet(st.charms, st.baseline) : new Set();
    let t;
    if (st.baseline) t = `${st.baselineLabel}から増えた護石：<b>${st.newIds.size}個</b>（NEW）`;
    else if (st.storageOk) t = '初めて（またはこのブラウザで初めて）なので NEW はなし。次回から前回との差に NEW がつくよ。';
    else t = 'このブラウザでは前回の記録を残せないみたい。前回保存した CHARM.csv を入れれば NEW がつくよ。';
    $('newinfo').innerHTML = t;
  }
  async function loadPrevCsv(file) {
    try {
      const buf = await file.arrayBuffer();
      const text = new TextDecoder('shift_jis').decode(buf);
      st.baseline = C.keysFromCsv(text);
      st.baselineLabel = `前回の CHARM.csv「${file.name}」（${st.baseline.length}個）`;
      render();
    } catch (e) {
      alert(`CHARM.csv を読めなかった：${e.message}`);
    }
  }

  // ---- 処分済み（売却・マカ錬金）----
  // 印は「場所と中身」の組で覚える。取り直した system にその護石がもうなければ、印は自然に消える
  const goneKey = () => `goseki.v1.gone.slot${st.slot.n}`;
  const goneId = c => `${c.i}|${C.charmKey(c)}`;
  function setupGone() {
    const saved = new Set(store.get(goneKey()) || []);
    st.gone = new Set(st.charms.filter(c => saved.has(goneId(c))).map(c => c.i));
    saveGone();
  }
  function saveGone() {
    store.set(goneKey(), st.charms.filter(c => st.gone.has(c.i)).map(goneId));
  }
  function toggleGone(i) {
    if (st.gone.has(i)) st.gone.delete(i); else st.gone.add(i);
    saveGone();
    rejudge();
  }
  const live = () => st.charms.filter(c => !st.gone.has(c.i));

  // ---- ×（使わないスキル）の記憶とファイル ----
  // ×の一覧はセーブデータ1〜3で共通。手持ちにないスキルの×も消さずに持っておく
  const X_KEY = 'goseki.v1.x';
  const X_HEAD = '# 護石仕分けツール ×の一覧';
  const knownSkills = names => DATA.skills.filter(s => names.includes(s));
  function restoreX() {
    const saved = store.get(X_KEY);
    st.x = new Set(Array.isArray(saved) ? knownSkills(saved) : []);
  }
  function xChanged() {
    store.set(X_KEY, knownSkills([...st.x]));
    $('xmsg').textContent = '';
    rejudge();
  }
  function saveXFile() {
    const lines = [X_HEAD, ...knownSkills([...st.x])];
    // 先頭のBOMは、メモ帳などで文字化けしないようにするため
    return saveFile(new TextEncoder().encode('\uFEFF' + lines.join('\r\n') + '\r\n'), 'goseki_x.txt', 'テキスト', 'text/plain', '.txt');
  }
  async function loadXFile(file) {
    try {
      const lines = new TextDecoder('utf-8').decode(await file.arrayBuffer()).split(/\r?\n/).map(l => l.trim()).filter(l => l);
      if (lines[0] !== X_HEAD) throw new Error('このツールで書き出した×の一覧ではないみたい。');
      const names = [...new Set(lines.filter(l => !l.startsWith('#')))];
      const known = knownSkills(names), unknown = names.filter(s => !known.includes(s));
      if (names.length && !known.length) throw new Error('知っているスキル名が1つもなかった。');
      st.x = new Set(known);
      xChanged();
      $('xmsg').textContent = `「${file.name}」の× ${known.length}スキルに置き換えたよ。` +
        (unknown.length ? `分からない名前は飛ばした：${unknown.join('、')}` : '');
    } catch (e) {
      alert(`×の一覧を読めなかった（今の×はそのまま）：${e.message}`);
    }
  }

  // ---- 判定と表示 ----
  // 処分済みの護石は無いものとして判定し、一覧の最後に灰色で出す
  function rejudge() {
    const res = C.judgeAll(live(), DATA, { hr: st.hr, x: st.x });
    for (const c of st.charms) {
      if (!st.gone.has(c.i)) continue;
      res.push({ j: '処分済み', kind: c.kind, slot: c.slot, S: c.S, why: '売却・マカ錬金で処分済み', rule: 'gone',
        other: '', page: Math.floor(c.i / 100) + 1, no: c.i % 100 + 1, i: c.i, deco: c.deco });
    }
    st.res = res;
    render();
  }

  // 理論値：そのスキルが護石で出る最大値に届いているか（表示だけで、判定には使わない）
  const isMax = ([s, p]) => p > 0 && p >= (DATA.smax[s] || Infinity);
  const maxCount = r => r.S.filter(isMax).length;

  function skillCell(r) {
    return r.S.map(([s, p]) => {
      const cls = [p < 0 ? 'neg' : '', p > 0 && st.x.has(s) ? 'xs' : '', isMax([s, p]) ? 'mx' : ''].join(' ').trim();
      return `<span class="${cls}">${isMax([s, p]) ? '★' : ''}${esc(s)}${C.sign(p)}</span>`;
    }).join('<br>');
  }

  function render() {
    updateNewInfo();
    const cnt = { '残す': 0, 'キープ': 0, 'いらない': 0, '処分済み': 0 };
    for (const r of st.res) cnt[r.j]++;
    $('summary').innerHTML =
      `<span class="chip">護石 <b>${st.res.length - cnt['処分済み']}</b>個</span>` +
      ['いらない', 'キープ', '残す'].map(j => `<span class="chip"><span class="j j-${j}">${j}</span> <b>${cnt[j]}</b></span>`).join('') +
      (cnt['処分済み'] ? `<span class="chip"><span class="j j-処分済み">処分済み</span> <b>${cnt['処分済み']}</b>（判定と CHARM.csv から外してる）</span>` : '') +
      (cnt['処分済み'] && !st.storageOk ? '<span class="chip">⚠ このブラウザでは処分済みの印を覚えられないので、閉じると消えるよ</span>' : '') +
      `<span class="chip"><span class="max">理論値</span> <b>${st.res.filter(r => r.j !== '処分済み' && maxCount(r)).length}</b></span>` +
      (st.x.size ? `<span class="chip">× ${st.x.size}スキル</span>` : '');

    // スキルの絞り込み候補（手持ちに出てくるスキル）
    const fs = $('fs'), cur = fs.value;
    const names = DATA.skills.filter(s => st.charms.some(c => c.S.some(t => t[0] === s)));
    fs.innerHTML = '<option value="">すべて</option>' + names.map(s => `<option${s === cur ? ' selected' : ''}>${esc(s)}</option>`).join('');

    const fj = $('fj').value, fsv = fs.value, fnew = $('fnew').checked, fmax = $('fmax').checked;
    const rows = st.res.filter(r => (!fj || r.j === fj) && (!fsv || r.S.some(t => t[0] === fsv)) && (!fnew || st.newIds.has(r.i)) && (!fmax || maxCount(r)));
    $('shown').textContent = `${rows.length}件表示`;
    $('tbl').tBodies[0].innerHTML = rows.map(r => {
      let why = esc(r.why);
      if (r.rule === 'deco') why += '<span class="sub">※装飾品のおまけのマイナスは計算に入れていない</span>';
      const gone = r.j === '処分済み', mx = maxCount(r);
      return `<tr class="${gone ? 'gone' : mx ? 'mxrow' : ''}">
        <td><span class="j j-${r.j}">${r.j}</span>${st.newIds.has(r.i) ? '<span class="new">NEW</span>' : ''}${mx ? `<span class="max">理論値${mx > 1 ? '×2' : ''}</span>` : ''}</td>
        <td class="nw">${esc(r.kind)}</td>
        <td class="num">${r.slot}</td>
        <td>${skillCell(r)}</td>
        <td class="num">${r.page}ページ ${r.no}番</td>
        <td class="why">${why}</td>
        <td class="other">${esc(r.other)}</td>
        <td><button class="small" data-gone="${r.i}" title="${gone ? '処分済みの印を外して、判定に戻す' : 'ゲームで売った・マカ錬金に入れたので、無いものとして扱う'}">${gone ? '戻す' : '処分済みに'}</button></td>
      </tr>`;
    }).join('');

    $('xinfo').textContent = st.storageOk
      ? '×はこのブラウザに覚えておくよ。'
      : '⚠ このブラウザでは×を覚えられないみたい。閉じる前に書き出して、次に開いたとき読み込んでね。';
    const sum = C.skillSummary(live(), DATA);
    // 手持ちにないスキルの×も、外せるように最後に出す
    for (const s of knownSkills([...st.x])) if (!sum.some(t => t.s === s)) sum.push({ s, n: 0, max: 0 });
    $('sktbl').tBodies[0].innerHTML = sum.map(({ s, n, max }) => `<tr class="${st.x.has(s) ? 'x' : ''}">
        <td><input type="checkbox" data-s="${esc(s)}"${st.x.has(s) ? ' checked' : ''}></td>
        <td class="sn">${esc(s)}</td><td class="num">${n}</td><td class="num">${n ? '+' + max : '-'}</td></tr>`).join('');
  }

  // ---- ファイルの保存 ----
  async function saveCsv() {
    let bytes;
    try { bytes = C.encodeSjis(C.charmCsvText(live()), DATA); }
    catch (e) { alert(e.message); return; }
    await saveFile(bytes, 'CHARM.csv', 'CSV', 'text/csv', '.csv');
  }
  async function saveFile(bytes, name, description, mime, ext) {
    if (window.showSaveFilePicker) {
      try {
        const h = await window.showSaveFilePicker({ suggestedName: name, types: [{ description, accept: { [mime]: [ext] } }] });
        const w = await h.createWritable(); await w.write(bytes); await w.close();
        return;
      } catch (e) {
        if (e && e.name === 'AbortError') return;
        // 使えない環境ではふつうのダウンロードにする
      }
    }
    const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  // ---- イベント ----
  $('sysfile').addEventListener('change', e => { const f = e.target.files[0]; if (f) loadSystem(f); e.target.value = ''; });
  $('prevfile').addEventListener('change', e => { const f = e.target.files[0]; if (f) loadPrevCsv(f); e.target.value = ''; });
  const drop = $('drop');
  ['dragenter', 'dragover'].forEach(t => document.addEventListener(t, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(t => document.addEventListener(t, e => { e.preventDefault(); drop.classList.remove('over'); }));
  document.addEventListener('drop', e => { const f = e.dataTransfer.files[0]; if (f) loadSystem(f); });
  $('charsel').addEventListener('change', e => selectSlot(Number(e.target.value)));
  $('hrsel').addEventListener('change', e => { st.hr = Number(e.target.value); rejudge(); });
  $('savecsv').addEventListener('click', saveCsv);
  ['fj', 'fs', 'fnew', 'fmax'].forEach(id => $(id).addEventListener('change', render));
  $('sktbl').addEventListener('change', e => {
    const s = e.target.dataset.s; if (!s) return;
    if (e.target.checked) st.x.add(s); else st.x.delete(s);
    xChanged();
  });
  $('tbl').addEventListener('click', e => {
    const b = e.target.closest('button[data-gone]'); if (!b) return;
    toggleGone(Number(b.dataset.gone));
  });
  $('clearx').addEventListener('click', () => { st.x.clear(); xChanged(); });
  $('savex').addEventListener('click', saveXFile);
  $('xfile').addEventListener('change', e => { const f = e.target.files[0]; if (f) loadXFile(f); e.target.value = ''; });
  $('openlast').addEventListener('click', openLast);

  restoreX();
  setupLast();

  // 動作確認用
  window.__goseki = { st, rejudge, toggleGone };
})();
