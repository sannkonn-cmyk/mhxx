# 護石仕分けツール（MHXX 3DS版）

`goseki.html` をダブルクリックで開いて、Checkpointでバックアップした `system` を入れるだけ。インストール・通信なし。

- 頑シミュ（ver.0.9）用の `CHARM.csv` を保存できる（Shift JIS・CRLF）
- 護石を「残す／キープ／いらない」に仕分けて一覧表示（ルールは `SPEC.md` 4章）
- スキル一覧で使わないスキルに × をつけると、その場で判定し直す。×はブラウザに記録し、次に開いたときに戻る。「× を書き出す」「× を読み込む」でファイル（`goseki_x.txt`）にも残せる
- 装飾品を作れる範囲（HR）を選べる。初期値はセーブのHR
- ゲームで売った・マカ錬金に入れた護石は「処分済みに」で消し込める（無いものとして判定し直し、CHARM.csv からも外す。印はブラウザに記録）
- 前回から増えた護石に NEW（ブラウザに記録。記録が使えないときは前回の `CHARM.csv` を入れて比べる）

`system` は読むだけで、書き換え・書き出しはしない。装備中・マイセットで使っている護石は見分けられないので、売る前にゲーム内で確認すること。

## 作り直し・確認

```
python tools/build.py      # src/ と data/ から goseki.html を作る
node tests/x_tests.js      # ×の記憶・書き出し・読み込みを確認（合成したセーブを使うので testdata/ は不要）
node tests/run_tests.js    # 実ブラウザで合格条件を確認（testdata/ と Playwright が必要）
```

- `src/`：画面（template.html / style.css / app.js）と判定の中身（core.js）
- `reference/goseki_ref.py`：参照実装。`--hr N`・`--x スキル,スキル` で HR と × を指定できる（テストの突き合わせ用）
- `testdata/` は本人のセーブなのでリポジトリに入れない
