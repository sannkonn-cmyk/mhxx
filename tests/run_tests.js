// goseki.html を実ブラウザ（Playwright/Chromium）で開いて合格条件を確かめる。
// 使い方: python tools/build.py && node tests/run_tests.js
// testdata/（本人のセーブ。リポジトリには入れない）が必要。
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const T = p => path.join(ROOT, 'testdata', p);
const HTML = 'file://' + path.join(ROOT, 'goseki.html');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'goseki-test-'));
let fail = 0;
const ok = (cond, msg) => { console.log((cond ? '  OK  ' : '  NG  ') + msg); if (!cond) fail++; };

function csvRows(text) {
  return text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => l).map(l => l.split(','));
}
// 判定結果を expected_result.csv と同じ並びの文字列にする
const flat = r => {
  const S = [...r.S, ['', '']];
  return [r.j, r.kind, r.slot, S[0][0], S[0][1], S[1][0], S[1][1], r.why, r.other, r.page, r.no].map(String);
};

function pyRef(system, hr, x) {
  const out = fs.mkdtempSync(path.join(TMP, 'py-'));
  const args = ['-I', path.join(ROOT, 'reference', 'goseki_ref.py'), system, out, '--hr', String(hr)];
  if (x.length) args.push('--x', x.join(','));
  execFileSync('python3', args, { stdio: 'pipe' });
  return JSON.parse(fs.readFileSync(path.join(out, 'result.json'), 'utf8')).res.map(r => r.map(String));
}

async function openWith(browser, file) {
  const ctx = await browser.newContext({ acceptDownloads: true });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  await page.goto(HTML);
  await page.evaluate(() => { delete window.showSaveFilePicker; });
  await page.setInputFiles('#sysfile', file);
  await page.waitForFunction(() => !document.getElementById('main').hidden || !document.getElementById('error').hidden);
  return { ctx, page, errs };
}

async function setHr(page, hr) {
  await page.selectOption('#hrsel', String(hr));
}
const getRes = page => page.evaluate(() => window.__goseki.st.res);

(async () => {
  const browser = await chromium.launch();
  const expCsv = fs.readFileSync(T('expected_CHARM.csv'));
  const expRes = csvRows(fs.readFileSync(T('expected_result.csv'), 'utf8')).slice(1);

  for (const name of ['system', 'system_dlc']) {
    console.log(`\n[${name}]`);
    const { ctx, page, errs } = await openWith(browser, T(name));
    ok(await page.isVisible('#main'), '読み込めた');
    ok(await page.inputValue('#hrsel') === '8', `HRの初期値がセーブのHR（8）: ${await page.inputValue('#hrsel')}`);
    await setHr(page, 7);
    const res = await getRes(page);
    const cnt = {}; res.forEach(r => cnt[r.j] = (cnt[r.j] || 0) + 1);
    ok(res.length === 167 && cnt['残す'] === 129 && cnt['キープ'] === 22 && cnt['いらない'] === 16,
      `条件1 護石${res.length}個 残す${cnt['残す']} キープ${cnt['キープ']} いらない${cnt['いらない']}`);
    const summary = await page.textContent('#summary');
    ok(/護石 167個/.test(summary.replace(/\s+/g, ' ')), `画面の集計: ${summary.replace(/\s+/g, ' ').trim()}`);

    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#savecsv')]);
    const p = path.join(TMP, name + '_CHARM.csv');
    await dl.saveAs(p);
    ok(dl.suggestedFilename() === 'CHARM.csv', `保存名 ${dl.suggestedFilename()}`);
    ok(Buffer.compare(fs.readFileSync(p), expCsv) === 0, '条件2 CHARM.csv がバイト単位で一致');

    const mine = res.map(flat);
    const diff = mine.map((r, i) => [r, expRes[i]]).filter(([a, b]) => !b || a.join(',') !== b.join(','));
    ok(mine.length === expRes.length && diff.length === 0, `条件3 1件ごとの判定が一致（違い${diff.length}件）`);
    diff.slice(0, 3).forEach(([a, b]) => console.log('     mine', a.join(','), '\n     exp ', b && b.join(',')));

    const rows = await page.$$eval('#tbl tbody tr', trs => trs.length);
    ok(rows === 167, `一覧に${rows}行`);
    ok(errs.length === 0, `ページのエラーなし ${errs.join(' / ')}`);
    await ctx.close();
  }

  console.log('\n[条件4 おかしなファイル]');
  const sys = fs.readFileSync(T('system'));
  const cases = [
    ['short', sys.subarray(0, 1000), /大きさが違う/],
    ['long', Buffer.concat([sys, Buffer.alloc(16)]), /大きさが違う/],
    ['empty', Buffer.alloc(0), /大きさが違う/],
  ];
  const noChar = Buffer.from(sys); noChar[4] = 0; noChar[5] = 0; noChar[6] = 0;
  cases.push(['no_character', noChar, /セーブデータ1〜3が全部空/]);
  for (const [label, buf, re] of cases) {
    const f = path.join(TMP, 'bad_' + label);
    fs.writeFileSync(f, buf);
    const { ctx, page, errs } = await openWith(browser, f);
    const msg = (await page.textContent('#error')) || '';
    ok(await page.isVisible('#error') && re.test(msg) && !(await page.isVisible('#main')), `${label}: ${msg}`);
    ok(errs.length === 0, `${label}: ページのエラーなし`);
    await ctx.close();
  }

  console.log('\n[× と HR を変えて Python 参照実装と突き合わせ]');
  {
    const { ctx, page } = await openWith(browser, T('system'));
    const skills = await page.$$eval('#sktbl input[data-s]', els => els.map(e => e.dataset.s));
    // 決まった乱数で × の組み合わせを作る
    let seed = 12345;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const trials = [[7, []], [8, []], [99, []], [1, []]];
    for (let t = 0; t < 8; t++) {
      const x = skills.filter(() => rnd() < [0.1, 0.3, 0.6, 0.9][t % 4]);
      trials.push([[7, 8, 3, 99][t % 4], x]);
    }
    trials.push([7, skills]);
    for (const [hr, x] of trials) {
      await setHr(page, hr);
      await page.evaluate(xs => { const g = window.__goseki; g.st.x = new Set(xs); g.rejudge(); }, x);
      const mine = (await getRes(page)).map(flat);
      const ref = pyRef(T('system'), hr, x);
      const d = mine.filter((r, i) => r.join(',') !== (ref[i] || []).join(','));
      const c = {}; mine.forEach(r => c[r[0]] = (c[r[0]] || 0) + 1);
      ok(d.length === 0 && mine.length === ref.length, `HR${hr} ×${x.length}個: 違い${d.length}件（残す${c['残す'] || 0} キープ${c['キープ'] || 0} いらない${c['いらない'] || 0}）`);
    }
    // 画面のチェックボックスで×をつけても判定が変わる
    await setHr(page, 7);
    await page.click('#clearx');
    const before = (await getRes(page)).filter(r => r.j === '残す').length;
    const first = await page.$('#sktbl input[data-s]');
    const s = await first.getAttribute('data-s');
    await first.click();
    const after = await getRes(page);
    const ref = pyRef(T('system'), 7, [s]);
    ok(after.map(flat).join('\n') === ref.map(r => r.join(',')).join('\n'), `チェックボックスで「${s}」に× → 参照実装と一致（残す ${before}→${after.filter(r => r.j === '残す').length}）`);
    await ctx.close();
  }

  console.log('\n[NEW]');
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(HTML);
    await page.setInputFiles('#sysfile', T('system'));
    await page.waitForSelector('#main', { state: 'visible' });
    ok(/NEW はなし/.test(await page.textContent('#newinfo')), '初回は NEW なし');
    // 前回分として、護石を3個減らした CHARM.csv を作って入れる
    const lines = fs.readFileSync(T('expected_CHARM.csv'));
    const prev = Buffer.from(lines.toString('latin1').split('\r\n').filter((l, i) => ![5, 50, 100].includes(i)).join('\r\n'), 'latin1');
    const pf = path.join(TMP, 'prev_CHARM.csv'); fs.writeFileSync(pf, prev);
    await page.setInputFiles('#prevfile', pf);
    const n = await page.evaluate(() => window.__goseki.st.newIds.size);
    ok(n === 3, `前回の CHARM.csv と比べて NEW ${n}個（3個のはず）`);
    await page.check('#fnew');
    ok(await page.$$eval('#tbl tbody tr', t => t.length) === 3, 'NEWだけの絞り込みで3行');
    // 同じブラウザで入れ直すと、記録が使われる
    await page.reload();
    await page.setInputFiles('#sysfile', T('system'));
    await page.waitForSelector('#main', { state: 'visible' });
    ok(/NEW はなし|増えた護石：0個/.test(await page.textContent('#newinfo')), `入れ直し: ${await page.textContent('#newinfo')}`);
    await ctx.close();
  }
  {
    // ブラウザの記録で比べる：護石を3個消したセーブ（前回）→ 本物（今回）
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(HTML);
    const old = Buffer.from(sys);
    const base = old.readUInt32LE(0x10);
    let removed = 0;
    for (let i = 0; i < 2000 && removed < 3; i++) {
      const o = base + 0x62EE + 36 * i;
      if (old[o] === 6 && i % 7 === 0) { old[o] = 0; removed++; }
    }
    const of = path.join(TMP, 'system_old'); fs.writeFileSync(of, old);
    const load = async f => { await page.setInputFiles('#sysfile', f); await page.waitForSelector('#main', { state: 'visible' }); };
    await load(of);
    ok(await page.evaluate(() => window.__goseki.st.charms.length) === 164, '前回のセーブ 164個');
    await load(T('system'));
    await page.waitForFunction(() => window.__goseki.st.charms.length === 167);
    let n = await page.evaluate(() => window.__goseki.st.newIds.size);
    ok(n === 3, `今回のセーブで NEW ${n}個（3個のはず）: ${await page.textContent('#newinfo')}`);
    await page.reload();
    await load(T('system'));
    n = await page.evaluate(() => window.__goseki.st.newIds.size);
    ok(n === 3, `同じセーブを入れ直しても前回と比べたまま NEW ${n}個`);
    await ctx.close();
  }

  console.log('\n[処分済み（売却・マカ錬金）]');
  {
    const ctx = await browser.newContext({ acceptDownloads: true });
    const page = await ctx.newPage();
    await page.goto(HTML);
    await page.evaluate(() => { delete window.showSaveFilePicker; });
    const load = async (f, n) => {
      await page.setInputFiles('#sysfile', f);
      await page.waitForSelector('#main', { state: 'visible' });
      await page.waitForFunction(k => window.__goseki.st.charms.length === k, n);
    };
    await load(T('system'), 167);
    await setHr(page, 7);
    // 「いらない」に勝っている護石なども含むよう、いくつか選ぶ
    const charms = await page.evaluate(() => window.__goseki.st.charms.map(c => c.i));
    const pick = charms.filter((_, k) => k % 11 === 3);
    // 1個は画面のボタンで、残りはまとめて
    await page.click(`#tbl button[data-gone="${pick[0]}"]`);
    await page.evaluate(ids => ids.forEach(i => window.__goseki.toggleGone(i)), pick.slice(1));
    const res = await getRes(page);
    const live = res.filter(r => r.j !== '処分済み').map(flat);
    // 処分した護石をセーブから消した system を作り、参照実装で判定させる
    const cut = Buffer.from(sys);
    const base = cut.readUInt32LE(0x10);
    pick.forEach(i => { cut[base + 0x62EE + 36 * i] = 0; });
    const cf = path.join(TMP, 'system_cut'); fs.writeFileSync(cf, cut);
    const ref = pyRef(cf, 7, []);
    const d = live.filter((r, k) => r.join(',') !== (ref[k] || []).join(','));
    ok(live.length === 167 - pick.length && d.length === 0, `${pick.length}個を処分済み → 残りの判定が参照実装と一致（違い${d.length}件）`);
    ok(res.filter(r => r.j === '処分済み').length === pick.length, '処分済みは一覧に灰色で残る');
    ok(await page.$$eval('#tbl tbody tr.gone', t => t.length) === pick.length, `灰色の行 ${pick.length}行`);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#savecsv')]);
    const p = path.join(TMP, 'cut_CHARM.csv'); await dl.saveAs(p);
    const refOut = fs.mkdtempSync(path.join(TMP, 'py-'));
    execFileSync('python3', ['-I', path.join(ROOT, 'reference', 'goseki_ref.py'), cf, refOut], { stdio: 'pipe' });
    ok(Buffer.compare(fs.readFileSync(p), fs.readFileSync(path.join(refOut, 'CHARM.csv'))) === 0, 'CHARM.csv からも外れている（参照実装とバイト一致）');
    // 戻す
    await page.click(`#tbl button[data-gone="${pick[0]}"]`);
    ok(await page.evaluate(() => window.__goseki.st.gone.size) === pick.length - 1, '「戻す」で1個戻る');
    // 閉じて開き直しても覚えている
    await page.reload();
    await load(T('system'), 167);
    ok(await page.evaluate(() => window.__goseki.st.gone.size) === pick.length - 1, '開き直しても処分済みを覚えている');
    // system を取り直して（処分した護石が消えて）いれば、印は自然に消える
    await load(cf, 167 - pick.length);
    ok(await page.evaluate(() => window.__goseki.st.gone.size) === 0, '取り直した system では印が消える');
    await load(T('system'), 167);
    ok(await page.evaluate(() => window.__goseki.st.gone.size) === 0, 'その後に古い system を入れても印は戻らない');
    await ctx.close();
  }

  await browser.close();
  console.log(fail ? `\n${fail}件 NG` : '\nぜんぶ OK');
  process.exit(fail ? 1 : 0);
})();
