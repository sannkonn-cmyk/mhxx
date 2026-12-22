// 護石仕分けの中身（画面に依存しない部分）。reference/goseki_ref.py と同じ判定をする。
// system は読むだけ。書き換え・書き出しはしない。
const GosekiCore = (() => {
  const SYSTEM_SIZE = 4726152;
  const SLOT_BLOCK = 0x11D088;
  const BOX = 0x62EE, ENTRY = 36, BOX_COUNT = 2000;
  const ORDER = ['いらない', 'キープ', '残す'];

  class GosekiError extends Error {}

  // ---- system の読み取り ----
  function readSlots(bytes) {
    if (bytes.length !== SYSTEM_SIZE) {
      throw new GosekiError(
        `ファイルの大きさが違うよ（${bytes.length.toLocaleString()}バイト）。` +
        `3DS日本版MHXXの system は ${SYSTEM_SIZE.toLocaleString()}バイトのはず。` +
        'Checkpointでバックアップしたフォルダの system ファイルをそのまま入れてね。');
    }
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const slots = [];
    for (let n = 0; n < 3; n++) {
      const used = bytes[4 + n] === 1;
      const base = dv.getUint32(0x10 + 4 * n, true);
      let name = '', hr = 0, ok = used && base > 0 && base + SLOT_BLOCK <= bytes.length;
      if (ok) {
        const raw = bytes.subarray(base, base + 32);
        const end = raw.indexOf(0);
        try {
          name = new TextDecoder('utf-8', { fatal: false }).decode(end < 0 ? raw : raw.subarray(0, end));
        } catch (e) { name = ''; }
        hr = dv.getUint16(base + 0x28, true);
      }
      slots.push({ n: n + 1, used, ok, base, name, hr });
    }
    return slots;
  }

  function readCharms(bytes, slot, DATA) {
    if (!slot.used) throw new GosekiError(`セーブデータ${slot.n}は空いてる（使われてない）みたい。キャラのいるセーブデータを選んでね。`);
    if (!slot.ok) throw new GosekiError(`セーブデータ${slot.n}の位置情報がおかしくて読めなかった。systemが壊れてないか確認してね。`);
    const charms = [];
    const nSkill = DATA.skills.length, nKind = DATA.kinds.length;
    for (let i = 0; i < BOX_COUNT; i++) {
      const o = slot.base + BOX + ENTRY * i;
      const e = bytes.subarray(o, o + ENTRY);
      if (e[0] !== 6) continue;
      const pos = `${Math.floor(i / 100) + 1}ページ${i % 100 + 1}番`;
      if (e[2] < 1 || e[2] > nKind) throw new GosekiError(`${pos}の護石の種類（${e[2]}）が分からない。読み方が合ってないかも。`);
      const S = [];
      for (const [a, p] of [[12, 14], [13, 15]]) {
        if (!e[a]) continue;
        if (e[a] > nSkill) throw new GosekiError(`${pos}の護石のスキル番号（${e[a]}）が分からない。読み方が合ってないかも。`);
        const v = e[p] > 127 ? e[p] - 256 : e[p];
        const name = DATA.skills[e[a] - 1];
        const k = S.findIndex(x => x[0] === name);
        if (k >= 0) S[k][1] = v; else S.push([name, v]);
      }
      if (e[16] > 3) throw new GosekiError(`${pos}の護石のスロット数（${e[16]}）がおかしい。読み方が合ってないかも。`);
      charms.push({ i, kind: DATA.kinds[e[2] - 1], slot: e[16], S, deco: e.subarray(6, 12).some(x => x) });
    }
    return charms;
  }

  // ---- 装飾品の表 ----
  // スロ数ごとに1スキルへ詰めた最大値。ok(deco) を満たす装飾品だけを使う
  function decoTable(DATA, ok) {
    const best = new Map();
    for (const d of DATA.decos) {
      if (!ok(d)) continue;
      for (const [s, v] of d.sk) {
        if (v > 0) {
          const k = s + '\t' + d.slot;
          best.set(k, Math.max(best.get(k) || 0, v));
        }
      }
    }
    const out = {};
    for (const s of DATA.skills) {
      const f = [0, 0, 0, 0];
      for (let n = 1; n <= 3; n++) {
        let m = f[n - 1];
        for (let w = 1; w <= n; w++) m = Math.max(m, f[n - w] + (best.get(s + '\t' + w) || 0));
        f[n] = m;
      }
      out[s] = f;
    }
    return out;
  }
  // HR h 以下、または村★9以下で作れる装飾品
  const craftable = h => d => d.hr <= h || d.vil <= 9;

  // ---- 判定 ----
  const get = (c, s) => { const x = c.S.find(t => t[0] === s); return x ? x[1] : 0; };
  const plus = c => c.S.filter(t => t[1] > 0);
  const minus = c => c.S.filter(t => t[1] < 0);

  // B が A 以上（素の値）
  function beats(B, A) {
    return B.slot >= A.slot &&
      A.S.every(([s, p]) => get(B, s) >= p) &&
      minus(B).every(([s, p]) => get(A, s) <= p);
  }
  // B の余ったスロに装飾品を詰めれば A の代わりになる
  function beatsDeco(B, A, t) {
    const rem = B.slot - A.slot;
    if (rem <= 0) return false;
    if (minus(B).some(([s, p]) => get(A, s) > p)) return false;
    let use = 0;
    for (const [s, p] of A.S) {
      if (p < 0) continue;
      const need = p - get(B, s);
      if (need <= 0) continue;
      let k = 9;
      for (let n = 1; n <= 3; n++) if (t[s][n] >= need) { k = n; break; }
      use += k;
    }
    return use <= rem;
  }

  const posOf = i => [Math.floor(i / 100) + 1, i % 100 + 1];
  const sign = v => (v >= 0 ? '+' : '') + v;
  const fmt = c => `${c.kind.slice(0, -3)} スロ${c.slot} ` + c.S.map(([s, p]) => s + sign(p)).join(' ');
  const fmtPos = c => { const [pg, no] = posOf(c.i); return `${fmt(c)}（${pg}ページ${no}番）`; };

  // opts: { hr: 数値, x: Set(×のスキル) }
  function judgeAll(charms, DATA, opts) {
    const X = opts.x || new Set();
    const allf = decoTable(DATA, () => true);
    const nowf = decoTable(DATA, craftable(opts.hr));
    const res = [];
    for (const c of charms) {
      const solo = [], slot = [], top = [];
      for (const [s, p] of plus(c)) {
        if (X.has(s)) continue;
        if (p >= 10) solo.push(s);
        else if (p + allf[s][c.slot] >= 10) slot.push([s, p + nowf[s][c.slot] >= 10]);
        const riv = charms.filter(o => o !== c && o.slot >= c.slot).map(o => get(o, s));
        const mx = riv.length ? Math.max(...riv) : 0;
        if (p > mx) top.push([s, '単独']);
        else if (p === mx) top.push([s, 'タイ']);
      }
      const w = charms.filter(o => o !== c && beats(o, c) && !(beats(c, o) && o.i > c.i));
      const wd = charms.filter(o => o !== c && beatsDeco(o, c, nowf));
      const ws = w.filter(o => beats(c, o)), wb = w.filter(o => !ws.includes(o));
      const pl = plus(c);
      const allx = pl.length > 0 && pl.every(([s]) => X.has(s)) && c.slot === 0;

      const R = [];
      if (c.deco) R.push('装飾品がはまっている（使用中かも）');
      if (solo.length) R.push('単体で発動: ' + solo.join('・'));
      if (slot.length) R.push('スロ込みで発動: ' + slot.map(([s, n]) => s + (n ? '' : '（今は装飾品が未入手かも）')).join('・'));
      if (top.some(t => t[1] === '単独')) R.push('手持ち最高: ' + top.filter(t => t[1] === '単独').map(t => t[0]).join('・'));
      const tie = top.filter(t => t[1] === 'タイ').map(t => t[0]);
      if (tie.length && !w.length && !wd.length && !allx) R.push('手持ち最高（同値あり）: ' + tie.join('・'));

      let j, why, rule = '', o = [];
      if (R.length) { j = '残す'; why = R.join(' / '); o = w; }
      else if (wb.length) { j = 'いらない'; why = '全部負けている'; rule = 'beat'; o = wb; }
      else if (ws.length) { j = 'いらない'; why = '全く同じ護石が別にある'; rule = 'same'; o = ws; }
      else if (wd.length) { j = 'いらない'; why = '装飾品を詰めれば代わりになる'; rule = 'deco'; o = wd; }
      else if (allx) { j = 'いらない'; why = 'プラスのスキルが全部×で空きスロなし'; rule = 'allx'; }
      else { j = 'キープ'; why = 'どちらでもない'; }
      const [pg, no] = posOf(c.i);
      res.push({
        j, kind: c.kind, slot: c.slot, S: c.S, why, rule,
        other: o.length ? fmtPos(o[0]) : '', page: pg, no, i: c.i, deco: c.deco,
      });
    }
    res.sort((a, b) => ORDER.indexOf(a.j) - ORDER.indexOf(b.j) || a.page - b.page || a.no - b.no);
    return res;
  }

  // 手持ちのスキル一覧（プラスのものだけ）。並びはスキル番号順
  function skillSummary(charms, DATA) {
    const cnt = new Map(), mx = new Map();
    for (const c of charms) for (const [s, p] of plus(c)) {
      cnt.set(s, (cnt.get(s) || 0) + 1);
      mx.set(s, Math.max(mx.get(s) || 0, p));
    }
    return DATA.skills.filter(s => cnt.has(s)).map(s => ({ s, n: cnt.get(s), max: mx.get(s) }));
  }

  // ---- CHARM.csv（Shift JIS, CRLF）----
  function charmCsvText(charms) {
    return charms.map(c => [c.kind, c.slot, ...c.S.flat()].join(',') + '\r\n').join('');
  }
  function encodeSjis(text, DATA) {
    const out = [];
    for (const ch of text) {
      const code = ch.codePointAt(0);
      if (code < 0x80) { out.push(code); continue; }
      const b = DATA.sjis[ch];
      if (!b) throw new GosekiError(`「${ch}」をShift JISに変換できなかった。`);
      out.push(...b);
    }
    return new Uint8Array(out);
  }

  // ---- NEW 判定用のキー ----
  const charmKey = c => [c.kind, c.slot, ...c.S.flat()].join(',');
  // 前回のキー一覧と比べて、増えたものの i を返す（同じ護石が増えた分は、後ろのものをNEWにする）
  function newSet(charms, prevKeys) {
    const left = new Map();
    for (const k of prevKeys) left.set(k, (left.get(k) || 0) + 1);
    const out = new Set();
    for (const c of charms) {
      const k = charmKey(c), n = left.get(k) || 0;
      if (n > 0) left.set(k, n - 1); else out.add(c.i);
    }
    return out;
  }
  // CHARM.csv（前回分）の中身からキー一覧を作る
  function keysFromCsv(text) {
    return text.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  }

  return {
    SYSTEM_SIZE, GosekiError, readSlots, readCharms, decoTable, craftable, judgeAll,
    skillSummary, charmCsvText, encodeSjis, charmKey, newSet, keysFromCsv, fmt, sign,
  };
})();
if (typeof module !== 'undefined') module.exports = GosekiCore;
