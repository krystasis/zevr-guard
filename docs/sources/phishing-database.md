# Phishing.Database(フィッシングのドメイン)— malware.json に使う

- **URL**: https://github.com/Phishing-Database/Phishing.Database(旧 `mitchellkrogza/Phishing.Database`)。`https://raw.githubusercontent.com/Phishing-Database/Phishing.Database/<コミット>/phishing-domains-ACTIVE/` の下の目次 `phishing-domains-ACTIVE.manifest.txt` と、そこに載っている分割 `phishing-domains-ACTIVE1.txt`・`…2.txt`(1 行 1 ホスト、2026-12-23 時点で合わせて 393,419 行・約 11 MB)。
- **作者 / 管理者**: Mitchell Krog・Nissar Chababy(funilrys)・Phishing.Database Contributors
- **ライセンス**: **MIT**(https://github.com/Phishing-Database/Phishing.Database/blob/master/LICENSE)。再配布・改変して配ってよい。著作権表示と許諾表示を残すこと。
- **帰属表示**: "Phishing domains from Phishing.Database (MIT License, Copyright (c) 2018-2025 Mitchell Krog, Nissar Chababy and Phishing.Database Contributors)"(README・`feed.json` の `attribution`)。iOS 版(`ios/zevr-guard` の `docs/sources/phishing-database.md`)と同じ書き方。
- **形の変更(2026-12-23 に気づいた)**: 直下の 1 本のファイル `phishing-domains-ACTIVE.txt` は、2026-12-21 22:08 UTC のコミット `566bc9e` で消え、日次の取得が HTTP 404 になった。同じ中身のディレクトリ `phishing-domains-ACTIVE/` は前から並んで置かれていて(過去の 2 つの版 `1c6213c`・`ffc62fa` で、分割をつないだ物が旧ファイルと 1 バイトも違わないことを確かめた)、過去の版も同じ取り方で読める。ほかの一覧(`phishing-links-ACTIVE` など)も同じ形になった。
- **分割の読み方**: 目次は 1 行 1 ファイル名で、同じ行が重なる(いまは 1 が 2 回、2 が 1 回)。分割は約 10 MB ごとで行の途中では切れず、数は変わりうるので必ず目次から読む。目次が取れない・名前が `<一覧>1.txt` から続き番号でない・分割が 1 つでも取れない・空・末尾が改行でないときは、この出典を失敗にする(半端な一覧で作らない。前回の分は持ち越しで残る)。
- **取り方**: 1 日 1 回、いまの ACTIVE と、その 7 日前・90 日前の版の 3 つ。版は GitHub の commits API(`?path=phishing-domains-ACTIVE`、過去の版は `&until=…`)で決め、目次と分割を同じコミットの raw から取る(途中で上流が更新されても混ざらない)。ACTIVE は「今も名前が引ける」一覧で、ホストごとの日付が無い。**新しく足された物だけを使い**、足された時期は過去の版との差で決める(`scripts/malware-feed.ts` の `parsePhishdb`)。
- **数字(2026-12-20)**: ACTIVE 393,367。2026-12-10 の版から +127、2026-10-02 の版から +1,210(消えたのは 8 と 21)。更新は不定期(2026-10-02 → 2026-12-06 は止まっていた)。新着の一覧 `phishing-domains-NEW-today.txt` は 3 件、`NEW-last-hour` は 0 件で、量が足りないので使わない。
- **誤検知の注意**: コミュニティの一覧で、正規のサイトが混じる。ACTIVE 全体では登録ドメインが Tranco 上位 1 万に入るホストが 16,582(weebly.com などの共有ホスティングの利用者が大半)、`||` の前方一致で正規サイトまで止めてしまうホストが 22(`x.co` → `x.com` #46 など)。そのため **登録ドメインが Tranco 上位 100 万に載る物は入れず**(`MALWARE_FEED_POLICY.protectRank.phishdb`。2026-12-20 に新着で落ちたのは 7 件、うち実在の会社に見える物が 2 件)、共有ホスティングの apex は止めない。
- **robots / 規約**: GitHub の公開リポジトリ。raw(1 日に 1 版あたり目次 1 + 分割の数)と API(認証なし、1 日 3 回)だけを読む。
- **確認日**: 2026-12-20(リポジトリの一覧・commits API・LICENSE を匿名で閲覧)。2026-12-23(目次・分割・過去の版の形)。
