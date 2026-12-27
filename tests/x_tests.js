// ×（使わないスキル）の記憶・書き出し・読み込みを実ブラウザで確かめる。
// 使い方: python tools/build.py && node tests/x_tests.js [比べる goseki.html]
// セーブは決まった乱数で合成するので testdata/ は不要。引数に変更前の goseki.html を渡すと、×なしの結果も突き合わせる。
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const HTML = path.join(ROOT, 'goseki.html');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'goseki-x-'));
let fail = 0;
const ok = (cond, msg) => { console.log((cond ? '  OK  ' : '  NG  ') + msg); if (!cond) fail++; };

// 護石300個入りの合成セーブ（セーブデータ1と2を使用中にする）
function makeSystem() {
  let seed = 777;
  const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); };
  const b = Buffer.alloc(4726152);
  [0x1000, 0x1000 + 0x11D088].forEach((base, n) => {
    b[4 + n] = 1;
    b.writeUInt32LE(base, 0x10 + 4 * n);
    b.write('テスト' + (n + 1), base, 'utf8');
    b.writeUInt16LE(7, base + 0x28);
    for (let i = 0; i < 300; i++) {
      const o = base + 0x62EE + 36 * i;
      b[o] = 6; b[o + 2] = 1 + rnd(10);
      const s1 = 1 + rnd(30);
      b[o + 12] = s1; b.writeInt8(1 + rnd(12), o + 14);
      if (rnd(3)) { b[o + 13] = 1 + (s1 + rnd(28)) % 30; b.writeInt8(rnd(18) - 7 || 1, o + 15); if (b[o + 13] === s1) b[o + 13] = b[o + 15] = 0; }
      b[o + 16] = rnd(4);
      if (rnd(20) === 0) b[o + 6] = 1;
    }
  });
  return b;
}
const SYS = path.join(TMP, 'system');
fs.writeFileSync(SYS, makeSystem());

const flat = r => { const S = [...r.S, ['', '']]; return [r.j, r.kind, r.slot, S[0][0], S[0][1], S[1][0], S[1][1], r.why, r.other, r.page, r.no].join(','); };
function pyRef(x) {
  const args = ['-I', path.join(ROOT, 'reference', 'goseki_ref.py'), SYS, TMP, '--hr', '7'];
  if (x.length) args.push('--x', x.join(','));
  execFileSync('python3', args, { stdio: 'pipe' });
  return { res: JSON.parse(fs.readFileSync(path.join(TMP, 'result.json'), 'utf8')).res.map(r => r.join(',')).join('\n'), csv: fs.readFileSync(path.join(TMP, 'CHARM.csv')) };
}
async function open(page, html = HTML) {
  await page.goto('file://' + html);
  await page.evaluate(() => { delete window.showSaveFilePicker; });
  await page.setInputFiles('#sysfile', SYS);
  await page.waitForSelector('#main', { state: 'visible' });
}
const result = async page => (await page.evaluate(() => window.__goseki.st.res)).map(flat).join('\n');
const xs = page => page.evaluate(() => [...window.__goseki.st.x].sort());
const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
async function download(page, sel) {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click(sel)]);
  const p = path.join(fs.mkdtempSync(path.join(TMP, 'dl-')), dl.suggestedFilename()); await dl.saveAs(p);
  return { name: dl.suggestedFilename(), p, buf: fs.readFileSync(p) };
}

(async () => {
  const browser = await chromium.launch();
  const errs = [], alerts = [];
  const newPage = async init => {
    const ctx = await browser.newContext({ acceptDownloads: true });
    if (init) await ctx.addInitScript(init);
    const page = await ctx.newPage();
    page.on('pageerror', e => errs.push(e.message));
    page.on('dialog', d => { alerts.push(d.message()); d.accept(); });
    return page;
  };
  const none = pyRef([]);
  let xfile, picked;

  console.log('[×なし]');
  {
    const page = await newPage();
    await open(page);
    ok(await result(page) === none.res, '判定が参照実装と一致');
    ok((await download(page, '#savecsv')).buf.equals(none.csv), 'CHARM.csv が参照実装とバイト一致');
    if (process.argv[2]) {
      const old = await newPage();
      await open(old, path.resolve(process.argv[2]));
      ok(await result(old) === await result(page), '変更前の goseki.html と判定が一致');
    }

    console.log('[ブラウザに記憶]');
    const skills = await page.$$eval('#sktbl input[data-s]', els => els.map(e => e.dataset.s));
    picked = [skills[0], skills[4], skills[9]];
    for (const s of picked) await page.click(`#sktbl input[data-s="${s}"]`);
    const ref = pyRef(picked).res;
    ok(ref !== none.res && await result(page) === ref, '×3個の判定が参照実装と一致');
    await page.reload(); await open(page);
    ok(same(await xs(page), picked) && await result(page) === ref, '開き直しても×と判定が戻る');
    ok(await page.$$eval('#sktbl input:checked', e => e.length) === 3, 'チェックも戻る');
    await page.selectOption('#charsel', '2');
    ok(same(await xs(page), picked), 'セーブデータを切り替えても×はそのまま');
    await page.selectOption('#charsel', '1');

    console.log('[書き出し・読み込み]');
    xfile = await download(page, '#savex');
    ok(xfile.name === 'goseki_x.txt', `保存名 ${xfile.name}`);
    await page.click('#clearx');
    ok(await result(page) === none.res, '全部外すと×なしの結果に戻る');
    await page.reload(); await open(page);
    ok((await xs(page)).length === 0, '外したことも覚えている');
    await page.setInputFiles('#xfile', xfile.p);
    await page.waitForFunction(() => window.__goseki.st.x.size === 3);
    ok(same(await xs(page), picked) && await result(page) === ref, '読み込むと×と判定が戻る');
    await page.reload(); await open(page);
    ok(same(await xs(page), picked), '読み込んだ×もブラウザに残る');

    for (const [label, body] of [['CHARM.csv', none.csv], ['空のファイル', ''], ['知らない名前だけ', xfile.buf.toString().split('\r\n')[0] + '\r\nなぞスキル\r\n']]) {
      const f = path.join(TMP, 'bad.txt'); fs.writeFileSync(f, body);
      const n = alerts.length;
      await page.setInputFiles('#xfile', f);
      for (let t = 0; t < 50 && alerts.length === n; t++) await page.waitForTimeout(20);
      ok(alerts.length === n + 1 && same(await xs(page), picked), `${label}：${alerts[n]}`);
    }
    // 手持ちにないスキルの×と、知らない名前
    const absent = await page.evaluate(() => DATA.skills.find(s => !window.__goseki.st.charms.some(c => c.S.some(t => t[0] === s))));
    const f = path.join(TMP, 'mixed.txt'); fs.writeFileSync(f, xfile.buf.toString().split('\r\n')[0] + `\n${absent}\nなぞスキル\n`);
    await page.setInputFiles('#xfile', f);
    await page.waitForFunction(() => window.__goseki.st.x.size === 1);
    ok(/なぞスキル/.test(await page.textContent('#xmsg')), await page.textContent('#xmsg'));
    ok(await page.isChecked(`#sktbl input[data-s="${absent}"]`), `手持ちにない「${absent}」の×も一覧に出る`);
    ok(await result(page) === none.res, '手持ちにないスキルの×では判定が変わらない');
    await page.click(`#sktbl input[data-s="${absent}"]`);
    ok((await xs(page)).length === 0, 'その×を外せる');

    for (const bad of ['{"a":1}', 'こわれた', '["なぞスキル",5]']) {
      await page.evaluate(v => localStorage.setItem('goseki.v1.x', v), bad);
      await page.reload(); await open(page);
      ok(await result(page) === none.res, `記録が壊れていても開ける: ${bad}`);
    }
  }

  console.log('[理論値の強調]');
  {
    const page = await newPage();
    await open(page);
    // CSV を直接読んで、画面とは別に数える
    const max = {};
    for (const l of fs.readFileSync(path.join(ROOT, 'data', 'MHXX_CHARM_MAX.csv'), 'utf8').split('\n')) {
      if (l && l[0] !== '#') { const [s, ...v] = l.split(','); max[s] = Math.max(...v.map(Number)); }
    }
    const S = await page.evaluate(() => window.__goseki.st.res.map(r => r.S));
    const want = S.map(ss => ss.filter(([s, p]) => p > 0 && max[s] > 0 && p >= max[s]).length);
    const got = await page.$$eval('#tbl tbody tr', trs => trs.map(t => t.querySelectorAll('.mx').length));
    const n = want.filter(k => k).length, n2 = want.filter(k => k === 2).length;
    ok(n > 0 && n < want.length && JSON.stringify(want) === JSON.stringify(got), `★の付き方がCSVと一致（${n}個、うち×2が${n2}個）`);
    ok(await page.$$eval('#tbl .max', e => e.filter(x => x.textContent === '理論値×2').length) === n2, '「理論値×2」の数が一致');
    await page.check('#fmax');
    ok(await page.$$eval('#tbl tbody tr', t => t.length) === n, `「理論値だけ」で${n}行`);
    ok(await result(page) === none.res, '判定は変わらない');
    if (process.env.SHOT_MAX) { await page.setViewportSize({ width: 1300, height: 800 }); await page.screenshot({ path: process.env.SHOT_MAX }); }
  }

  console.log('[前回のデータを開く]');
  {
    const page = await newPage();
    const start = async () => { await page.goto('file://' + HTML); await page.evaluate(() => { delete window.showSaveFilePicker; }); };
    await start();
    ok(!(await page.isVisible('#lastbar')), '初回はボタンなし');
    await open(page);
    ok(!(await page.isVisible('#lastbar')), '一覧を開いている間はボタンなし');
    const all1 = await result(page);
    await page.selectOption('#charsel', '2');
    const all2 = await result(page);
    ok(all1 === none.res && all1 !== all2, 'セーブデータ1と2で中身が違う');
    await page.selectOption('#charsel', '1');
    await page.click(`#sktbl input[data-s="${picked[0]}"]`);
    await page.click('#tbl button[data-gone]');
    const before = await result(page);
    const csv = (await download(page, '#savecsv')).buf;
    await start();
    ok(await page.isVisible('#openlast') && !(await page.isVisible('#main')), `開き直すとボタンが出る: ${await page.textContent('#lastinfo')}`);
    if (process.env.SHOT_LAST) { await page.setViewportSize({ width: 1000, height: 300 }); await page.screenshot({ path: process.env.SHOT_LAST }); }
    await page.click('#openlast');
    ok(await page.isVisible('#main') && await result(page) === before, '×・処分済みも含めて同じ一覧が戻る');
    ok((await download(page, '#savecsv')).buf.equals(csv), 'CHARM.csv もバイト一致');
    ok(await page.evaluate(() => window.__goseki.st.newIds.size) === 0, 'NEW は増えない');
    await page.click('#clearx');
    await page.selectOption('#charsel', '2');
    ok(await result(page) === all2, 'セーブデータ2にも切り替えられる');
    // 違うファイルを入れてしまっても、前回のデータは残る
    await start();
    const bad = path.join(TMP, 'bad_system'); fs.writeFileSync(bad, 'x');
    await page.setInputFiles('#sysfile', bad);
    await page.waitForSelector('#error', { state: 'visible' });
    ok(await page.isVisible('#openlast'), '違うファイルでエラーになっても前回のデータは残る');
    await page.click('#openlast');
    ok(await page.isVisible('#main') && !(await page.isVisible('#error')), 'そこから前回のデータを開ける');
    for (const v of ['こわれた', '{}', '{"at":"2026-01-01","slots":[null,null,null]}']) {
      await page.evaluate(x => localStorage.setItem('goseki.v1.last', x), v);
      await start();
      ok(!(await page.isVisible('#lastbar')), `記録が壊れていたらボタンを出さない: ${v}`);
    }
  }

  console.log('[保存できないブラウザ]');
  for (const [label, init] of [
    ['localStorage が使えない', () => Object.defineProperty(window, 'localStorage', { get() { throw new Error('denied'); } })],
    ['書き込みだけ失敗', () => { Storage.prototype.setItem = () => { throw new Error('quota'); }; }],
  ]) {
    const page = await newPage(init);
    await open(page);
    ok(!(await page.isVisible('#lastbar')), `${label}: 前回のデータのボタンは出ない`);
    ok(/覚えられない/.test(await page.textContent('#xinfo')), `${label}: 案内が出る`);
    await page.click(`#sktbl input[data-s="${picked[0]}"]`);
    ok(same(await xs(page), [picked[0]]), `${label}: ×はつけられる`);
    ok((await download(page, '#savex')).buf.toString().includes(picked[0]), `${label}: 書き出せる`);
    await page.reload(); await open(page);
    await page.setInputFiles('#xfile', xfile.p);
    await page.waitForFunction(() => window.__goseki.st.x.size === 3);
    ok(await result(page) === pyRef(picked).res, `${label}: 読み込みで戻る`);
  }
  ok(errs.length === 0, `ページのエラーなし ${errs.join(' / ')}`);

  if (process.env.SHOT) {
    const page = await newPage();
    await page.setViewportSize({ width: 1300, height: 800 });
    await open(page);
    await page.setInputFiles('#xfile', xfile.p);
    await page.waitForTimeout(200);
    await page.screenshot({ path: process.env.SHOT });
  }
  await browser.close();
  console.log(fail ? `\n${fail}件 NG` : '\nぜんぶ OK');
  process.exit(fail ? 1 : 0);
})();
