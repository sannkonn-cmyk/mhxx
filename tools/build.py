# goseki.html を作る。使い方: python tools/build.py
# data/ の頑シミュデータと、スキル名・護石名に出る文字だけの Shift JIS 変換表を埋め込む。
import csv, json, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA = ROOT / 'data'
SRC = ROOT / 'src'


def rows(path, enc):
    with open(path, encoding=enc, newline='') as f:
        return [r for r in csv.reader(f) if r and not r[0].startswith('#')]


def num(x):
    return int(x) if x else 99


skills = []
for r in rows(DATA / 'MHXX_SKILL.csv', 'cp932'):
    if r[1] not in skills:
        skills.append(r[1])

kinds = [r[0] for r in rows(DATA / 'MHXX_CHARM.csv', 'utf-8-sig')]

decos = []
for r in rows(DATA / 'MHXX_DECO.csv', 'utf-8-sig'):
    sk = [[r[a], int(r[a + 1])] for a in (6, 8) if r[a] and r[a + 1]]
    decos.append(dict(name=r[0], slot=int(r[2]), hr=num(r[3]), vil=num(r[4]), sk=sk))

# CHARM.csv に出る文字（スキル系統名と護石名）だけの変換表
chars = sorted({ch for s in skills + kinds for ch in s if ord(ch) >= 0x80})
sjis = {ch: list(ch.encode('cp932')) for ch in chars}

# スキルごとの理論値（お守りの種類とスキル1・2の位置を問わない最大値。護石に出ないスキルは入れない）
smax = {}
for r in rows(DATA / 'MHXX_CHARM_MAX.csv', 'utf-8'):
    assert r[0] in skills and r[0] not in smax, r
    smax[r[0]] = max(int(x or 0) for x in r[1:])
assert len(smax) == len(skills), len(smax)
smax = {s: v for s, v in smax.items() if v}

data = dict(skills=skills, kinds=kinds, decos=decos, sjis=sjis, smax=smax)
assert len(skills) == 204, len(skills)
assert len(kinds) == 10, len(kinds)

html = (SRC / 'template.html').read_text(encoding='utf-8')
parts = {
    '/*@STYLE@*/': (SRC / 'style.css').read_text(encoding='utf-8'),
    '/*@DATA@*/': 'const DATA = ' + json.dumps(data, ensure_ascii=False, separators=(',', ':')) + ';',
    '/*@CORE@*/': (SRC / 'core.js').read_text(encoding='utf-8'),
    '/*@APP@*/': (SRC / 'app.js').read_text(encoding='utf-8'),
}
for k, v in parts.items():
    assert html.count(k) == 1, k
    assert '</script' not in v.lower() and '</style' not in v.lower(), k
    html = html.replace(k, v)
out = ROOT / 'goseki.html'
out.write_text(html, encoding='utf-8', newline='\n')
print(f'{out.name}: {len(html.encode("utf-8")):,} bytes, スキル{len(skills)} 護石{len(kinds)} 装飾品{len(decos)} 変換表{len(sjis)}文字')
