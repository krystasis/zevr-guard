# Phishing.Database(フィッシングのドメイン)— malware.json に使う

- **URL**: https://github.com/Phishing-Database/Phishing.Database(旧 `mitchellkrogza/Phishing.Database`)。`https://raw.githubusercontent.com/Phishing-Database/Phishing.Database/<ref>/phishing-domains-ACTIVE.txt`(1 行 1 ホスト、2026-12-20 時点で 393,367 行・約 11 MB)。
- **作者 / 管理者**: Mitchell Krog・Nissar Chababy(funilrys)・Phishing.Database Contributors
- **ライセンス**: **MIT**(https://github.com/Phishing-Database/Phishing.Database/blob/master/LICENSE)。再配布・改変して配ってよい。著作権表示と許諾表示を残すこと。
- **帰属表示**: "Phishing domains from Phishing.Database (MIT License, Copyright (c) 2018-2025 Mitchell Krog, Nissar Chababy and Phishing.Database Contributors)"(README・`feed.json` の `attribution`)。iOS 版(`ios/zevr-guard` の `docs/sources/phishing-database.md`)と同じ書き方。
- **取り方**: 1 日 1 回、`master` の ACTIVE と、その 7 日前・90 日前の版(GitHub の commits API `?path=phishing-domains-ACTIVE.txt&until=…` で版を決め、raw を取る)の 3 本。ACTIVE は「今も名前が引ける」一覧で、ホストごとの日付が無い。**新しく足された物だけを使い**、足された時期は過去の版との差で決める(`scripts/malware-feed.ts` の `parsePhishdb`)。
- **数字(2026-12-20)**: ACTIVE 393,367。2026-12-10 の版から +127、2026-10-02 の版から +1,210(消えたのは 8 と 21)。更新は不定期(2026-10-02 → 2026-12-06 は止まっていた)。新着の一覧 `phishing-domains-NEW-today.txt` は 3 件、`NEW-last-hour` は 0 件で、量が足りないので使わない。
- **誤検知の注意**: コミュニティの一覧で、正規のサイトが混じる。ACTIVE 全体では登録ドメインが Tranco 上位 1 万に入るホストが 16,582(weebly.com などの共有ホスティングの利用者が大半)、`||` の前方一致で正規サイトまで止めてしまうホストが 22(`x.co` → `x.com` #46 など)。そのため **登録ドメインが Tranco 上位 100 万に載る物は入れず**(`MALWARE_FEED_POLICY.protectRank.phishdb`。2026-12-20 に新着で落ちたのは 7 件、うち実在の会社に見える物が 2 件)、共有ホスティングの apex は止めない。
- **robots / 規約**: GitHub の公開リポジトリ。raw と API(認証なし、1 日 2 回)だけを読む。
- **確認日**: 2026-12-20(リポジトリの一覧・commits API・LICENSE を匿名で閲覧)。
