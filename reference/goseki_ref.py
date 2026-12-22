# 参照実装（読み取り・仕分け・CSV出力）。使い方: python goseki_ref.py [systemのパス] [出力フォルダ]
# system は読むだけで書き換えない。枠1だけを読む。
# 追加オプション（goseki.html との突き合わせ用。省略時は元の動作と同じ＝×なし・HR7以下）:
#   --hr N        装飾品を作れるHR（村★9以下はHRに関係なく作れる扱い）
#   --x A,B,...   ×（使わないスキル）
import struct,csv,collections as C,functools
import sys,json,pathlib
ROOT=pathlib.Path(__file__).resolve().parent.parent
D=str(ROOT/'data')+'/'
ARGS=[];HR=7;X=set()
_a=sys.argv[1:]
while _a:
    t=_a.pop(0)
    if t=='--hr': HR=int(_a.pop(0))
    elif t=='--x': X=set(x for x in _a.pop(0).split(',') if x)
    else: ARGS.append(t)
SYS=ARGS[0] if len(ARGS)>0 else str(ROOT/'testdata'/'system')
OUT=pathlib.Path(ARGS[1] if len(ARGS)>1 else '.')
rows=[r for r in csv.reader(open(D+'MHXX_SKILL.csv',encoding='cp932')) if r and r[0][0]!='#']
sk=[]
thr={}
for r in rows:
    if r[1] not in sk: sk.append(r[1])
    if int(r[2])>0: thr.setdefault(r[1],[]).append((int(r[2]),r[0]))
for v in thr.values(): v.sort()
kinds=[r[0] for r in csv.reader(open(D+'MHXX_CHARM.csv',encoding='utf-8-sig')) if r and r[0][0]!='#']
decos=[]
for r in csv.reader(open(D+'MHXX_DECO.csv',encoding='utf-8-sig')):
    if r and r[0][0]!='#': decos.append(r)
d=open(SYS,'rb').read()
b=struct.unpack('<I',d[16:20])[0]; v=d[b:b+0x11D088]
s8=lambda x:x-256 if x>127 else x
charms=[]
for i in range(2000):
    e=v[0x62EE+36*i:0x62EE+36*i+36]
    if e[0]==6:
        S={}
        for a,p in((12,14),(13,15)):
            if e[a]: S[sk[e[a]-1]]=s8(e[p])
        charms.append(dict(i=i,kind=kinds[e[2]-1],k=e[2],slot=e[16],S=S,deco=any(e[6:12]),raw=e))
# 装飾品: スロ数ごとに1スキルへ詰めた最大値（今作れる=HR7以下 or 村★10以下）
def table(ok):
    best={}
    for r in decos:
        if not ok(r): continue
        for a in(6,8):
            if r[a] and r[a+1] and int(r[a+1])>0:
                k=(r[a],int(r[2])); best[k]=max(best.get(k,0),int(r[a+1]))
    out={}
    for s in sk:
        f=[0]*4
        for n in range(1,4): f[n]=max([f[n-1]]+[f[n-m]+best.get((s,m),0) for m in range(1,n+1)])
        out[s]=f
    return out
I=lambda x:int(x) if x else 99
allf=table(lambda r:True)
nowf=table(lambda r:I(r[3])<=HR or I(r[4])<=9)
P=lambda c:{s:p for s,p in c['S'].items() if p>0}
N=lambda c:{s:p for s,p in c['S'].items() if p<0}
def beats(B,A):
    """BがA以上(素の値)"""
    return B['slot']>=A['slot'] and all(B['S'].get(s,0)>=p for s,p in A['S'].items()) and all(A['S'].get(s,0)<=p for s,p in N(B).items())
def beats_deco(B,A,t):
    rem=B['slot']-A['slot']
    if rem<=0: return False
    if any(A['S'].get(s,0)>p for s,p in N(B).items()): return False
    use=0
    for s,p in A['S'].items():
        if p<0: continue
        need=p-B['S'].get(s,0)
        if need<=0: continue
        k=next((n for n in range(1,4) if t[s][n]>=need),9); use+=k
    return use<=rem
def judge(c,cs):
    solo=[];slot=[];top=[]
    for s,p in P(c).items():
        if s in X: continue
        if p>=10: solo.append(s)
        elif p+allf[s][c['slot']]>=10: slot.append((s,p+allf[s][c['slot']],p+nowf[s][c['slot']]>=10))
        riv=[o['S'].get(s,0) for o in cs if o is not c and o['slot']>=c['slot']]
        if p>max(riv or[0]): top.append((s,'単独'))
        elif p==max(riv): top.append((s,'タイ'))
    w=[o for o in cs if o is not c and beats(o,c) and not(beats(c,o) and o['i']>c['i'])]
    wd=[o for o in cs if o is not c and beats_deco(o,c,nowf)]
    return solo,slot,top,w,wd
res=[]
fmt=lambda c:f"{c['kind'][:-3]} スロ{c['slot']} "+' '.join(f"{s}{p:+d}" for s,p in c['S'].items())
pos=lambda i:(i//100+1,i%100+1)
for c in charms:
    so,sl,tp,w,wd=judge(c,charms)
    R=[]
    if c['deco']: R.append('装飾品がはまっている（使用中かも）')
    if so: R.append('単体で発動: '+'・'.join(so))
    if sl: R.append('スロ込みで発動: '+'・'.join(s+('' if n else '（今は装飾品が未入手かも）') for s,_,n in sl))
    if any(t[1]=='単独' for t in tp): R.append('手持ち最高: '+'・'.join(s for s,k in tp if k=='単独'))
    tie=[s for s,k in tp if k=='タイ']
    allx=bool(P(c)) and all(s in X for s in P(c)) and c['slot']==0
    ws=[o for o in w if beats(c,o)]; wb=[o for o in w if o not in ws]
    if tie and not w and not wd and not allx: R.append('手持ち最高（同値あり）: '+'・'.join(tie))
    if R: j='残す'; why=' / '.join(R); 
    elif wb: j='いらない'; why='全部負けている'
    elif ws: j='いらない'; why='全く同じ護石が別にある'
    elif wd: j='いらない'; why='装飾品を詰めれば代わりになる'
    elif allx: j='いらない'; why='プラスのスキルが全部×で空きスロなし'
    else: j='キープ'; why='どちらでもない'
    o=w if j=='残す' else (wb or ws or wd if j=='いらない' else (w or wd)); ot='' if not o else fmt(o[0])+f"（{pos(o[0]['i'])[0]}ページ{pos(o[0]['i'])[1]}番）"
    if j=='残す' and not w: ot=''
    L=list(c['S'].items())+[('','')]
    res.append([j,c['kind'],c['slot'],L[0][0],L[0][1],L[1][0],L[1][1],why,ot,*pos(c['i'])])
res.sort(key=lambda r:(['いらない','キープ','残す'].index(r[0]),r[9],r[10]))
cnt=C.Counter(r[0] for r in res)
skl=C.Counter(); mx={}
for c in charms:
    for s,p in P(c).items(): skl[s]+=1; mx[s]=max(mx.get(s,0),p)
sg=[[s,skl[s],mx[s]] for s in sk if s in skl]
json.dump(dict(res=res,sg=sg),open(OUT/'result.json','w',encoding='utf-8'),ensure_ascii=False)
b=''.join(','.join(map(str,[c['kind'],c['slot'],*[x for kv in c['S'].items() for x in kv]]))+'\r\n' for c in charms).encode('cp932')
open(OUT/'CHARM.csv','wb').write(b)
print(len(charms),dict(cnt))
