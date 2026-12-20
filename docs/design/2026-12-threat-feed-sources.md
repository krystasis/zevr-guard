# 脅威の一覧(malware.json)の作り直し — 2026-12

持ち主の基準: **正しいサイトを拒否せずに、悪いものだけちゃんと弾く。どちらも。**

## 1. 何が問題だったか(2026-12-20 時点の事実)
- 一覧は abuse.ch URLhaus・ThreatFox の古い URL から作っていた。2026-10-21 から abuse.ch は Auth-Key 必須になり古い URL は 410。取得に失敗しても前回の一覧を出し続けたので、**一覧は 2026-10-20 で止まっていた**(2,400 件 = ThreatFox 1,955・URLhaus 444・試験用 1。初出日は 2026-09-15〜10-20、全部 61 日以上前)。
- 持ち越し(seed)は「枠が余ったら前回の物で埋める」で、古くなっても抜けなかった。
- 拡張は `||host` の urlFilter で止めている。Chrome の文書のとおり "`||google.com` incorrectly matches `https://google.company`" で、`||x.co` は `x.com` も止める(下の §3)。

## 2. 出どころと、枠に入れる基準(`scripts/malware-feed.ts` の `MALWARE_FEED_POLICY` が正)

| 出どころ | 入れる物 | 並べ方 | 予約枠 |
|---|---|---|---|
| ThreatFox(`full.csv.zip`) | `ioc_type` が domain / url、`confidence_level` ≥ 75、`is_compromised` でない、last_seen(無ければ first_seen)が 30 日以内 | 新しい順、同じ日は確度の高い順 | 900 |
| URLhaus(`recent.csv`) | `url_status` が online、dateadded が 30 日以内、IP でない | dateadded の新しい順 | 700 |
| Phishing.Database | ACTIVE のうち **90 日前の版に無かった物**(足された物) | 7 日以内に足された物が先、その中は固定のハッシュ順(毎日入れ替わらない) | 600 |

- 予約を使い切らなかった分と、どこにも予約していない 199 枠は、残りの候補から「2 つ以上の出どころに載る物 → 日付の新しい物」の順で埋める。出どころが落ちても穴が空かない。
- **持ち越し**: どの出どころにも今日載っていない物は、最後に生きた出どころに載った日(meta の `l`。無ければ初出日 `f`)から **14 日**で落とす。出どころが数日落ちても消えず、止まったまま 2 か月残ることはない。
- 数字の根拠(2026-12-20):
  - Phishing.Database の ACTIVE は 393,367 件だが、2026-12-10 の版から +127、2026-10-02 の版から +1,210 しか動かない。古い大半は「今も名前が引ける」だけで「今フィッシングをしている」根拠にならない。新着 1,206(保護を通った数)を全部入れると枠の半分を取るので、600 を予約して残りは他と競わせる。
  - abuse.ch の 2 つは鍵が使えず(下の §6)、今回は数えられていない。**予約 900 / 700 と confidence の線 75 は仮置き**で、鍵を入れたあと `scripts/dev/malware-feed-report.ts` の数字(confidence の分布・取りこぼし)を見て決め直す。

## 3. 正しいサイトを止めない仕組み(`guardReason`)
上から順に見て、当たれば理由つきで落とし、ビルドのログに `safelist dropped <host> (<出どころ>: <理由>)` を出す。
1. **人気サイト**: 拡張が持つ 2026-07 の Tranco 上位 1 万と、今日の上位 1 万の両方を、配下ごと保護(`popular:`)。公開サフィックスそのもの(`public-suffix`)。
2. **順位に関係なく止めない物**(`safelist.manual.json` の `never_block`): URL 短縮(bit.ly ほか)・クラウドストレージ(google.com・dropbox.com・live.com・1drv.ms ほか)・コード置き場(github.com・githubusercontent.com・gitlab.com ほか)・チャット(t.me・discord の CDN・whatsapp ほか)・CDN(jsdelivr.net ほか)。共有の 1 ホストは従来どおり `shared_hosts`。
3. **出どころごとの深さ**: Phishing.Database は登録ドメインが Tranco **10 万位以内**なら落とす(フィッシングのドメインは数日で、順位を持たない。2026-12-20 の新着 1,210 のうち当たったのは 2)。abuse.ch は 1 万位のまま(C2 は自分で順位を得る。`okiloveyoupleasedonttouchme.net` #11,453)。
4. **共有ホスティングの apex**: PSL に無いが、サブドメインが別人の物になるドメイン(weebly.com・000webhostapp.com・sharepoint.com・infura-ipfs.io など、`tenant_hosting`)は apex と www を止めない。手の一覧に無くても、Tranco に載り、出どころ全体で 10 以上の別のサブドメインが載っているドメインは同じ扱い(`tenant-hosting-detected`。ログに候補を出す)。
5. **拡張が受け取って捨てる物**: 出した版の拡張は `popular.json` で親を全部たどる(`x.s3.amazonaws.com` は amazonaws.com として捨てる)。枠の無駄なので配信に入れない(`client-refuses`)。
6. **`||` の前方一致**: `||host` が Tranco 上位 10 万の別のドメインにも当たる物(`x.co` → `x.com`)は落とす(`prefix-collision`)。2026-12-20 の Phishing.Database ACTIVE 全体で 22 件(上位 1 万に当たるのは `x.co` だけ、残りは 1 万〜100 万位)。根本の直しは §7。

ホストとドメインの扱いの確認: 拡張は**一覧のホストとその配下**だけを止める(`||evil.github.io` は github.io も他の利用者も止めない。`isMalware` も `findSelfOrParent` で同じ向き)。登録ドメインへ広げる処理は無い。PSL の private の節にある共有サービス(github.io・pages.dev・workers.dev・blogspot.com・web.app・vercel.app・netlify.app・duckdns.org など)の利用者は、ホスト単位で入る。PSL に無い共有ホスティング(weebly.com・wordpress.com・sharepoint.com など)の利用者は、Tranco 上位 1 万なら拡張側でも捨てられるので入れない(§7 で直す)。

## 4. 計測(2026-12-20、abuse.ch なし)
`scripts/dev/malware-feed-report.ts` で数えた。鍵を入れたら同じ手順で数え直す。
- Phishing.Database: ACTIVE 393,353 → 90 日の新着 1,210 → 保護を通過 1,206(落とした 4: 10 万位以内 2、`awstrack.me`(人気)1、拡張が捨てる `*.amazonaws.com` 1)。
- できた一覧 1,207 件(試験用 1 + フィッシング 1,206)。前回の 2,400 件から 2,399 件が消える(全部 61 日以上前の abuse.ch で、持ち越しの 14 日を過ぎた)。
- 登録ドメインが Tranco 10 万〜100 万位に入るのに残った物: 5 件(全部 Phishing.Database。`1688360.cc` #471,701 など)。
- 共有の PSL private の利用者(その利用者だけを止める): 379 件。
- uBlock Origin uAssets `badware.txt`(GPL-3.0、**入れていない**): `||domain^` 3,219 件(うち 3,176 は `$doc` などの付記つき)。Phishing.Database ACTIVE との重なり 267、前回の一覧との重なり 3、できた一覧との重なり 9(0.3%)。上位 1 万の保護で落ちるのが 51、`||` の前方一致に当たるのが 11。

## 5. 黙って止まらないようにする
- 出どころごとに 1 行: `source <key>: ok (段ごとの件数)` / `WARN source <key>: failed (理由)` / `WARN source <key>: no key`。
- **全部の出どころが失敗したら非 0 で終わり、何も書かない**(前回の一覧はそのまま)。一部だけなら WARN を出して続ける。
- 日次の `feed_daily.sh` の `malware_staleness`(初出日の最大が 7 日より古ければ警告)はそのまま。

## 6. 確かめられなかったこと
- **abuse.ch の鍵**: Keychain の `abuse-ch-auth-key`(account `zevr-guard`)は項目はあるが値が空だった(2026-12-20)。URLhaus・ThreatFox の取得・件数・confidence の分布・予約枠の妥当性は未確認。解析は abuse.ch の文書の例と見出しの列名で書き、合成のデータで試験した(実データの見出しが違えば「失敗」になり、推測では読まない)。
- Phishing.Database の 90 日前の版の代わりに 2026-10-02 の版(79 日前)で数えた(日次の本番は commits API で 90 日前の版を選ぶ)。

## 7. 段階 2(拡張の更新が要る): 2,400 件の上限を外す
今の作り: 1 ドメインにつき session rule 2 つ(main_frame の redirect と、それ以外の block。どちらも `urlFilter: ||domain`)。

Chrome の文書(https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest、2026-12-20 に読んだ)から:
- `requestDomains`: "The rule will only match network requests when the domain matches one from the list of `requestDomains`." "Sub-domains of the listed domains are also matched." 件数の上限は**書かれていない**。
- `MAX_NUMBER_OF_SESSION_RULES` = 5000(Chrome 120+)、`MAX_NUMBER_OF_UNSAFE_SESSION_RULES` = 5000。"Safe rules are defined as rules with an action of `block`, `allow`, `allowAllRequests` or `upgradeScheme`." なので redirect は safe に入らない。動的の safe は 30,000(Chrome 121+)、unsafe は 5,000。
- `MAX_NUMBER_OF_REGEX_RULES` = 1000、正規表現は "each rule must be less than 2KB once compiled"。`regexSubstitution` は `\1`〜`\9` と `\0`(一致全体)が使える。
- 同じ priority の中では "`allow` or `allowAllRequests` > `block` > `upgradeScheme` > `redirect`"。
- urlFilter の `^` は "This matches anything except a letter, a digit, or one of the following: `_`, `-`, `.`, or `%`. This also match the end of the URL."

勧める形:
- **block**: 1 規則(または数千件ごとに分けた数規則)に `condition.requestDomains: [全部]`(resourceTypes は省略 = main_frame 以外)。前方一致の誤りも無くなる(`requestDomains` はドメイン単位で一致する)。
- **redirect**: 1 規則に `requestDomains: [全部]` + `resourceTypes: ['main_frame']` + `regexFilter: '^https?://([^/:?#]+)'` + `redirect.regexSubstitution: '<警告ページ>?host=\\1'`。元の URL は `\0` で渡せるが、エンコードされないので `#` の後ろに付けるか、背景が tab の URL から取る(今の `BlockContext.url` は背景が決めているので、`blocked` には一致したホストを渡し、どの一覧の項目に当たったかは背景が `findSelfOrParent` で引く)。
- 規則の数は 2〜数個になるので、session の 5,000 にも unsafe の 5,000 にも当たらない。利用者ごとの許可(session allow 100・priority 1000)と全体の一時停止(priority 1000 の allow)は priority で勝つので、優先順位は今と同じに保てる。ついでに許可・手動の block・国の規則も `||domain^` か `requestDomains` に直す(同じ前方一致の誤り)。
- **上限**: 文書に `requestDomains` の件数の上限が無いので、決めるには実測が要る(`updateSessionRules` にかかる時間と、service worker の起動時の再構築)。2 万〜5 万件を試して決める案。**分からない**: Chrome が 1 規則の大きさを内部で制限しているか。
- **古い版の拡張**: `sanitizeMalwareFeed` が `FEED_MAX_DOMAINS`(2,400)で切り(`over-budget`)、session rule も 2,400 で切るので、大きな一覧を受け取っても壊れない。先頭から 2,400 件を使うので、配信は優先度の高い順に並べる(今の `selectMalware` の順)。配信のファイルを分ける必要は無いが、古い版の `chrome.storage.local`(10 MB)に入る大きさに収めること(5 万件で約 1.3 MB の見込み)。
- **`popular.json`**: `tenant_hosting` を `apexOnly` に入れると、weebly.com・sharepoint.com などの利用者のフィッシングをホスト単位で止められる(今は拡張側で捨てる)。Tranco の snapshot の更新も同じ版で。
- **警告画面**: meta の `s: 'p'` を「Phishing.Database」と出す(今は「Zevr Guard の脅威リストに … から登録」になる)。
- **Firefox**(`scripts/build-firefox.mjs`、`strict_min_version` 115): MDN は Firefox 128 から session と dynamic の上限が分かれる("From Chrome 120 and Firefox 128 …")と書くが、数値・`requestDomains` の件数・`regexSubstitution` の対応は MDN に書かれていない。**分からない**ので、Firefox では実機で確かめる。

## 8. 鍵つきの実データで締め直した(2026-12-20、2 回目)
鍵つきの 1 回(run2)で、正規のサイトと共有の置き場が残っていた(`live.sysinternals.com`・`busybox.net`・`htm.sf-express.com`・`cdn.soft.qianxin.com`・`maven.cnb.cool`、`paste.rs`・`spoo.me`・`pomf2.lain.la`・`ghproxy.net`・`static.filecr.com`)。同じ生データで締め直した(abuse.ch への取得はしていない)。
- **順位の深さ**(利用者のホストは除く。PSL の private の節、`tenant_hosting`、自動検出): URLhaus は上位 100 万、ThreatFox は上位 10 万、Phishing.Database は上位 100 万に載る物を入れない。ThreatFox の 10 万〜100 万位は botnet_cc だけ残す(この帯の payload_delivery 39 件の 3 分の 1 が乗っ取られた正規サイト: www.anova.com、www.indinero.com、www.onpeak.com、codulab.iaa.es、staging.uok.ac.rw など)。順位は毎日の Tranco 上位 100 万で見る。
- **`never_block` に足した物**: 貼り付け(paste.rs、pastebin.com、rentry.co、telegra.ph ほか)、短縮(spoo.me ほか)、ファイル置き場(lain.la、catbox.moe、pixeldrain.com、gofile.io ほか)、GitHub の中継・ミラー(ghproxy.net ほか)、正規の配布元(sysinternals.com、busybox.net)、filecr.com、npoint.io。トンネルの共有の入口(`N.tcp.ngrok.io`・`N.tcp.cpolar.top`)は `shared_hosts`、利用者の名前(x.portmap.io など)は `tenant_hosting`。
- **ThreatFox の枠の中の順番**: 2 つ以上の出どころに載る物 → 種類(cc_skimming > payload_delivery > botnet_cc)→ ブラウザで届く系統(ClearFake・IClickFix・SmartApeSG・KongTuke・magecart など)→ confidence 100 → last_seen の新しい順。拡張が見るのはブラウザの通信だけで、C2 はブラウザの外のマルウェアがつなぐので、止めても利用者は守られない。ClearFake の IOC がサイトそのもの(apex・www)を指す物は乗っ取られた被害サイトの見込みが高いので C2 と同じ順位に下げた(718 件中 153 件)。
- **結果**(run2 → 締めた後): 一覧 2,400 は同じ。ThreatFox 1,681 → 1,616(payload 828 → 約 1,500、botnet_cc 876 → 9、cc_skimming 23 → 101)、URLhaus 118 → 68、Phishing.Database 600 → 715。Tranco 1 万〜100 万位なのに残った物は 85 → 23 で、23 件とも無料ホスティングの利用者のホスト(rf.gd・free.nf・epizy.com・unaux.com・infinityfree・byethost13.com・wuaze.com・mypinata.cloud・s.gy・jo3.org)。
- **代わりに失った物**: 上位 10 万に載る専用に見える C2(apisyncs.com #14,584 の 9 ホスト、tentvs.com の 5 ホスト、vbrtex.cc、cazar.cc など 41)、URLhaus の 100 万位以内の 6(drisneycdn.com、crmocv.ru など)。どれもブラウザの利用者を守る効き目は小さい。

## 9. 運営者のホストと、乗っ取られた小さなサイト(2026-12-20、3 回目)
run3 の一覧に `release-assets.githubusercontent.com`(URLhaus)が残っていた。GitHub のリリースの配布元そのもの。
- **なぜ通ったか**: `githubusercontent.com` は PSL の private の節に載っている。そのため tldts は `release-assets.githubusercontent.com` を登録ドメインそのものと見なし、(1) `never_block` の `githubusercontent.com` に当たらず、(2) 「利用者のホスト」の例外で順位の規則も飛ばされ、(3) 順位はそのホスト名で引くので載っていなかった。
- **直したこと**: `never_block` は PSL の private を外した登録ドメインでも照合する(githubusercontent.com・googleusercontent.com・googleapis.com の配下は全部入れない)。利用者のホストの例外は、利用者の名前が入る位置のラベル(サフィックスの直下。`azurefd.net`・`ply.gg` は 2 段目)が運営者のラベル(`OPERATOR_LABEL`: www・cdn・static・assets・api・download・release(-assets)・raw・gist・objects・avatars・media・img・files・update・mail・docs・status・preview・edge・origin・tun・`us-east-1` などの地域名)でないときだけにし、運営者のラベルなら `operator-host` で落とす。利用者のホストでない物の順位は、private を含む登録ドメインと ICANN の登録ドメインの高い方で見る。
- **監査**(run3、保護の前の候補のうち登録ドメインが Tranco 上位 10 万で例外で通った物 936 件): 運営者のホストは `release-assets.githubusercontent.com` と `preview.s.gy` の 2 件だけ。残りは名前が利用者を表す物(vercel.app 320、trycloudflare.com 220、duckdns.org 73、pages.dev 44、workers.dev 32、co.com 31、gr.com 25 …)。`co.com`・`gr.com`・`us.com`・`sa.com`・`in.net`・`eu.cc`・`cc.cd` は PSL の private の節に載る(tldts で確認)。
- **乗っ取られた小さなサイト**: ThreatFox・URLhaus の IOC がサイトそのもの(ICANN の登録ドメインか www)を指す物は、最後に見られた日(ThreatFox は last_seen、URLhaus は last_online)が 7 日以内の物だけ入れ、持ち越しは 3 日(`siteLevelMaxAgeDays`・`siteLevelCarryOverDays`)。Phishing.Database・ランダムなサブドメイン・利用者のホストは今のまま。ThreatFox で 1 行でも `is_compromised` の付いたホストは、ほかの行に付いていなくても入れない。
- **結果**(run3 → run4、同じ生データ): 一覧 2,400 は同じ。ThreatFox の基準を満たす物 5,588 → 2,870(サイトそのものの 7 日の規則で 3,218 行、乗っ取りの印で 67 ホスト)だが、それでも 1,264 件が枠に入らない。一覧のうちサイトそのものの物は 1,409 → 1,161(ThreatFox 896 → 635、URLhaus 49 → 67、Phishing.Database 464 → 459)。
