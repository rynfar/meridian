# Changelog

## [1.102.0](https://github.com/rynfar/meridian/compare/meridian-v1.101.0...meridian-v1.102.0) (2026-12-24)


### Features

* show last-30-day account cost on the home page ([#1707](https://github.com/rynfar/meridian/issues/1707)) ([881f594](https://github.com/rynfar/meridian/commit/881f594e0281176d9f3d90acf860dc1384323f0e))

## [1.101.0](https://github.com/rynfar/meridian/compare/meridian-v1.100.0...meridian-v1.101.0) (2026-12-24)


### Features

* make the Antigravity request body limit configurable ([#1696](https://github.com/rynfar/meridian/issues/1696)) ([fa2a147](https://github.com/rynfar/meridian/commit/fa2a14703267e5538057940194124eabfcb43df5))


### Bug Fixes

* **build:** read Git provenance without rewriting the index ([#1676](https://github.com/rynfar/meridian/issues/1676)) ([c2e52ad](https://github.com/rynfar/meridian/commit/c2e52adf477163d17c30c9e0e9815fd3fe8499d9))
* **claude-code:** keep notes and advisor progress captions out of subagent sessions ([#1702](https://github.com/rynfar/meridian/issues/1702)) ([f541631](https://github.com/rynfar/meridian/commit/f541631901fe51a8be32f87c96e829d1430535a2))
* detect pi's own User-Agent so 0.87+ traffic reaches the pi adapter ([#1699](https://github.com/rynfar/meridian/issues/1699)) ([ff0bf35](https://github.com/rynfar/meridian/commit/ff0bf354d69f3121524873ff3a188ae5986a388c))
* **proxy:** lift stale quota benches on fresh post-mark usage readings ([#1706](https://github.com/rynfar/meridian/issues/1706)) ([84b8970](https://github.com/rynfar/meridian/commit/84b897050d99f8f029b9aef5bc3bcc43fe6ee141))
* **session:** recover fenced session turns and fail fast with 409 ([#1705](https://github.com/rynfar/meridian/issues/1705)) ([2fc427c](https://github.com/rynfar/meridian/commit/2fc427c0aa6cc76b294bf4bf6778b4b88aa3c4ca))

## [1.100.0](https://github.com/rynfar/meridian/compare/meridian-v1.99.0...meridian-v1.100.0) (2026-12-22)


### Features

* advertise Claude Opus and Sonnet 5.6 and validate adaptive thinking ([#1697](https://github.com/rynfar/meridian/issues/1697)) ([5d51f20](https://github.com/rynfar/meridian/commit/5d51f2044f7b2fb2502f01809567ad32852ad480))


### Bug Fixes

* **pi:** honor parent conversation's [1m] rate-limit pause on side calls ([#1691](https://github.com/rynfar/meridian/issues/1691)) ([fc5f567](https://github.com/rynfar/meridian/commit/fc5f56743c24f0543f688c061c397352dfa0a531))
* **proxy:** classify CLI-rejected unparseable tool JSON under maxTurns=1 ([#1693](https://github.com/rynfar/meridian/issues/1693)) ([250fa7c](https://github.com/rynfar/meridian/commit/250fa7c3851ce59ea1b20f07572943403f6c85b5))

## [1.99.0](https://github.com/rynfar/meridian/compare/meridian-v1.98.0...meridian-v1.99.0) (2026-12-21)


### Features

* **antigravity:** validate agy 1.5.17 and use its 1M Gemini window ([#1611](https://github.com/rynfar/meridian/issues/1611)) ([f5ccb72](https://github.com/rynfar/meridian/commit/f5ccb72449f908a8d1abe1bbc98353b1ffe3abb6))
* **auth:** cookie login for the admin pages when MERIDIAN_API_KEY is set ([#1594](https://github.com/rynfar/meridian/issues/1594)) ([67a3eb3](https://github.com/rynfar/meridian/commit/67a3eb3e88e7238a598ff37a767ef4e4d74eaab3))
* **passthrough:** bound client tool results by a fraction of the context window ([#1596](https://github.com/rynfar/meridian/issues/1596)) ([dad8ae3](https://github.com/rynfar/meridian/commit/dad8ae356e1398ce17d46df4211e797a37dcfaee))
* **proxy:** tell the person when Claude Code compacted the context ([#1597](https://github.com/rynfar/meridian/issues/1597)) ([41fa90e](https://github.com/rynfar/meridian/commit/41fa90efbbdbb1339635e5d353dc0aade84e7973))


### Bug Fixes

* **antigravity:** accept replayed Claude Code requests and resolve bare-family effort ([#1665](https://github.com/rynfar/meridian/issues/1665)) ([e4dd2d2](https://github.com/rynfar/meridian/commit/e4dd2d2f1562f7290c0e9da55702841706e0ed3e))
* **antigravity:** hold the newest tool-result round instead of double-charging it ([#1662](https://github.com/rynfar/meridian/issues/1662)) ([c83cee6](https://github.com/rynfar/meridian/commit/c83cee6e8358a1dbbc1daa22cfeec0148db48d17))
* **antigravity:** reduce 2-byte UTF-8 token overestimate and honor MERIDIAN_AGY_CHUNKED_HISTORY=0 ([#1689](https://github.com/rynfar/meridian/issues/1689)) ([0905c79](https://github.com/rynfar/meridian/commit/0905c7933d59a54828bf19e4f423dc89981f55bc))
* **chatgpt:** distinguish cancelled dispatch from connection failure ([#1674](https://github.com/rynfar/meridian/issues/1674)) ([9523b68](https://github.com/rynfar/meridian/commit/9523b68b4c43e58536d61aa4be786388778d64fa))
* **deps:** update bundled brace-expansion, fast-uri, and hono ([#1688](https://github.com/rynfar/meridian/issues/1688)) ([affa66e](https://github.com/rynfar/meridian/commit/affa66ec8a5a5932691799f21aa512591d90b36c))
* **instance-import:** merge chatgpt.seatRenewalHours by seat id ([#1687](https://github.com/rynfar/meridian/issues/1687)) ([221b310](https://github.com/rynfar/meridian/commit/221b31071eb209c87fddcd0d35345793c498ba01))
* **openai:** translate Chat Completions tool_choice ([#1666](https://github.com/rynfar/meridian/issues/1666)) ([#1690](https://github.com/rynfar/meridian/issues/1690)) ([27c9df3](https://github.com/rynfar/meridian/commit/27c9df36a51a90153b53f317b9318b671b97f1ca))
* pass grep tool pattern with -e so a leading dash is not an option ([#1667](https://github.com/rynfar/meridian/issues/1667)) ([5140d2a](https://github.com/rynfar/meridian/commit/5140d2aff7885e6bc2edd122e885563a5c68c460))
* **pi:** write a cold side-call fork at the default cache tier ([#1634](https://github.com/rynfar/meridian/issues/1634)) ([6f9e2db](https://github.com/rynfar/meridian/commit/6f9e2db7e2a089c6550de43690d3a8d264556b6f))
* **plugin:** load the OpenCode 2 plugin on released hosts ([#1540](https://github.com/rynfar/meridian/issues/1540)) ([cdb329f](https://github.com/rynfar/meridian/commit/cdb329fc33b3b552e88dffc054f449ca421f9977))
* preserve refused tool-call batches in JSON passthrough ([#1538](https://github.com/rynfar/meridian/issues/1538)) ([010d5d1](https://github.com/rynfar/meridian/commit/010d5d149aa13b981fc29902b1b46762058a0d24))
* **proxy:** register tools added mid-conversation ([#1664](https://github.com/rynfar/meridian/issues/1664)) ([038dd82](https://github.com/rynfar/meridian/commit/038dd820d78b0f8e96bfd70963803ca1b8ff2c8f))
* **proxy:** respect oauth usage retry delays ([#1587](https://github.com/rynfar/meridian/issues/1587)) ([dc8bfce](https://github.com/rynfar/meridian/commit/dc8bfced585824366e250f64f1d1f492fa6bb626))
* **storage:** use rollback journals for telemetry and Antigravity state ([#1677](https://github.com/rynfar/meridian/issues/1677)) ([900ad6d](https://github.com/rynfar/meridian/commit/900ad6d90094ad57eaa9d11fa083930d8c06531d))


### Performance

* **bookkeeping:** skip clean pinned pages in reconcile and batch SDK child deletions ([#1682](https://github.com/rynfar/meridian/issues/1682)) ([fd85cea](https://github.com/rynfar/meridian/commit/fd85ceac54e7d4608040b5248c2bc8695e024ba1))

## [1.98.0](https://github.com/rynfar/meridian/compare/meridian-v1.97.0...meridian-v1.98.0) (2026-12-08)


### Features

* add a Homebrew formula for Meridian ([#1651](https://github.com/rynfar/meridian/issues/1651)) ([a30e4ac](https://github.com/rynfar/meridian/commit/a30e4ac588b0e0ad3adfeab14ea113c05ce70828))


### Bug Fixes

* **antigravity:** accept tool-result batches larger than one input step ([#1656](https://github.com/rynfar/meridian/issues/1656)) ([9b7754a](https://github.com/rynfar/meridian/commit/9b7754a9f8ce72187c76ec04f1466838c7f8a227))
* **antigravity:** report the latest model call as response usage ([#1653](https://github.com/rynfar/meridian/issues/1653)) ([c5914fa](https://github.com/rynfar/meridian/commit/c5914fad4884a02c96944e9690d0c48884aaba1e))
* **antigravity:** return a real HTTP status when a stream fails before agy produces anything ([#1654](https://github.com/rynfar/meridian/issues/1654)) ([d4efba1](https://github.com/rynfar/meridian/commit/d4efba19d90a3c4e645a79217691011bf75c706a))
* **antigravity:** split an oversized newest turn across input steps ([#1649](https://github.com/rynfar/meridian/issues/1649)) ([dae35c3](https://github.com/rynfar/meridian/commit/dae35c3bdf062aec80911aea9ba212521a6f5270))

## [1.97.0](https://github.com/rynfar/meridian/compare/meridian-v1.96.0...meridian-v1.97.0) (2026-12-03)


### Features

* **adapters:** add Zed adapter ([#1595](https://github.com/rynfar/meridian/issues/1595)) ([ad9d68a](https://github.com/rynfar/meridian/commit/ad9d68ac3a38d0d0ae8621f7ffd20db0e7695aa2))


### Bug Fixes

* **chatgpt:** normalize Responses stream labels ([#1629](https://github.com/rynfar/meridian/issues/1629)) ([abd7a57](https://github.com/rynfar/meridian/commit/abd7a573010d6d90338bc3c28dee1d765d83d724))
* do not report failed auth checks as logout ([#1631](https://github.com/rynfar/meridian/issues/1631)) ([f223d1f](https://github.com/rynfar/meridian/commit/f223d1f0e8896631e0c4814401225669ab166561))
* isolate unkeyed packed chat from resumable session mappings ([#1590](https://github.com/rynfar/meridian/issues/1590)) ([52d1d22](https://github.com/rynfar/meridian/commit/52d1d22dbc2d78ca9a7a490b440769056709c15c))
* map Antigravity effort to discovered models ([#1563](https://github.com/rynfar/meridian/issues/1563)) ([463c584](https://github.com/rynfar/meridian/commit/463c584e22e0014873aa8b325eb9fe83aa098b4c))
* **openai:** return a client error for malformed chat bodies ([#1640](https://github.com/rynfar/meridian/issues/1640)) ([ae94907](https://github.com/rynfar/meridian/commit/ae94907c4cbbf4898444eb7200e0093d724f7cce))
* **pi:** warn when the server plugin is inactive ([#1643](https://github.com/rynfar/meridian/issues/1643)) ([eb791b2](https://github.com/rynfar/meridian/commit/eb791b24869a3e25f55e8ef7d7997840bf4e1d2f))
* **responses:** reject invalid request shapes before dispatch ([#1639](https://github.com/rynfar/meridian/issues/1639)) ([6a97fc5](https://github.com/rynfar/meridian/commit/6a97fc54f09ac546c7eed4e00791a3a5ff13cc57))
* return a client error for malformed responses json ([#1638](https://github.com/rynfar/meridian/issues/1638)) ([17d2525](https://github.com/rynfar/meridian/commit/17d252578173723a611dcad695e49f4094731cc7))
* **session:** resume rewinds after a retained tool result ([#1646](https://github.com/rynfar/meridian/issues/1646)) ([faa9df1](https://github.com/rynfar/meridian/commit/faa9df1dacb1ddfef8ef371e4134896521c2dedb))
* **session:** resume rewinds with split user turns ([#1645](https://github.com/rynfar/meridian/issues/1645)) ([ae6400f](https://github.com/rynfar/meridian/commit/ae6400fd2208fdfc6b842e8ef596fbf127ae5a8f))
* **ui:** distinguish selected profiles from automatic routing ([#1641](https://github.com/rynfar/meridian/issues/1641)) ([849d17f](https://github.com/rynfar/meridian/commit/849d17fc11c520c79906394dbe16f592020ddf47))

## [1.96.0](https://github.com/rynfar/meridian/compare/meridian-v1.95.1...meridian-v1.96.0) (2026-11-30)


### Features

* **antigravity:** size the context safety budget by model family ([#1600](https://github.com/rynfar/meridian/issues/1600)) ([7e52145](https://github.com/rynfar/meridian/commit/7e521454f5027c3c1669f35fe4c00cfdff82e45c))


### Bug Fixes

* **antigravity:** deliver tool results above agy's 10 KB inline MCP limit through an allow-listed file ([#1625](https://github.com/rynfar/meridian/issues/1625)) ([62dcea3](https://github.com/rynfar/meridian/commit/62dcea348b6bacde1250d59d67c7f500e92a4519))
* **antigravity:** ignore boundary whitespace in assistant text when matching history ([#1615](https://github.com/rynfar/meridian/issues/1615)) ([868b837](https://github.com/rynfar/meridian/commit/868b837215e035b8a169370aba6cb53ec6fe92d4))
* **antigravity:** preserve context on resumed conversations ([#1628](https://github.com/rynfar/meridian/issues/1628)) ([38e7051](https://github.com/rynfar/meridian/commit/38e70510fc5b002460171f177024a9a0aa53f203))
* **passthrough:** resume LiteLLM tool rounds with trailing reminders ([#1627](https://github.com/rynfar/meridian/issues/1627)) ([8cf4078](https://github.com/rynfar/meridian/commit/8cf407825c0b091c649a336735c0e8a3dd089b5f))

## [1.95.1](https://github.com/rynfar/meridian/compare/meridian-v1.95.0...meridian-v1.95.1) (2026-11-30)


### Bug Fixes

* **antigravity:** accept agy 1.5 read_file for supplied attachments ([#1603](https://github.com/rynfar/meridian/issues/1603)) ([a6ef9ff](https://github.com/rynfar/meridian/commit/a6ef9ff9b32d7ed00c688c3619ae44081779c696))
* **bookkeeping:** retry SQLite bootstrap when the scan changes ([#1623](https://github.com/rynfar/meridian/issues/1623)) ([52b6958](https://github.com/rynfar/meridian/commit/52b6958e25df3643a705a8a20536fba60e821566))
* **pi:** fork Oh My Pi side calls on a regrouped history ([#1617](https://github.com/rynfar/meridian/issues/1617)) ([c6d7b4e](https://github.com/rynfar/meridian/commit/c6d7b4ea86c047df3cdb3e2804660c862b7dec27))
* **pi:** fork Oh My Pi side calls sent while a turn is in flight ([#1610](https://github.com/rynfar/meridian/issues/1610)) ([7d1f3c0](https://github.com/rynfar/meridian/commit/7d1f3c014e7047b83a26b3625125aa7ec0af7071))
* **routing:** release priority claims on pre-SDK Haiku rejection ([#1622](https://github.com/rynfar/meridian/issues/1622)) ([46a3f3b](https://github.com/rynfar/meridian/commit/46a3f3b5bd3b9543cc08090d9cd06d7228c17758))
* **session:** reclaim lifecycle and store locks whose own release failed ([#1616](https://github.com/rynfar/meridian/issues/1616)) ([c695d83](https://github.com/rynfar/meridian/commit/c695d836771c749faad4de355408795e4fb7f0ca))

## [1.95.0](https://github.com/rynfar/meridian/compare/meridian-v1.94.0...meridian-v1.95.0) (2026-11-30)


### Features

* bound Antigravity warm context and cold replay ([#1567](https://github.com/rynfar/meridian/issues/1567)) ([54c352b](https://github.com/rynfar/meridian/commit/54c352b76a518305bf629146207fa2b66842a38b))
* keep Claude accounts on Extra Usage behind those with plan allowance ([#1550](https://github.com/rynfar/meridian/issues/1550)) ([2f3d27f](https://github.com/rynfar/meridian/commit/2f3d27f2b597d3e13ec55e3f2c1dbbf4c8eb55bc))
* let a request choose five-minute prompt-cache entries ([#1579](https://github.com/rynfar/meridian/issues/1579)) ([cd37bba](https://github.com/rynfar/meridian/commit/cd37bba91f28ecbdf8f4765ec57a93ddd97c8932))


### Bug Fixes

* **antigravity:** pause model deadlines while waiting for client tools ([#1560](https://github.com/rynfar/meridian/issues/1560)) ([23d5c9b](https://github.com/rynfar/meridian/commit/23d5c9bcee70b083cf7fd6088f19494ac57f8677))
* **antigravity:** recover complete history after failed tool continuations ([#1561](https://github.com/rynfar/meridian/issues/1561)) ([d065fb0](https://github.com/rynfar/meridian/commit/d065fb02cddddfe37d1d8582b449e4a83cd45f51))
* normalize Anthropic requests for Antigravity ([#1562](https://github.com/rynfar/meridian/issues/1562)) ([8235f8c](https://github.com/rynfar/meridian/commit/8235f8cc8db8b3e1ece13870e0a7ce5b591af480))
* **session:** keep a proxy's transcript bookkeeping in the store it was created for ([#1599](https://github.com/rynfar/meridian/issues/1599)) ([b051e2d](https://github.com/rynfar/meridian/commit/b051e2dcdb50d28c9cf7998c0c5e61241f9faafa))

## [1.94.0](https://github.com/rynfar/meridian/compare/meridian-v1.93.0...meridian-v1.94.0) (2026-11-22)


### Features

* **antigravity:** move the compatibility gate to agy 1.5.5 ([#1537](https://github.com/rynfar/meridian/issues/1537)) ([ae78e27](https://github.com/rynfar/meridian/commit/ae78e27aaee649a4080376e20f96c134e3389fb7))
* **chatgpt:** a per-seat renewal interval, and each seat's renewal history ([#1546](https://github.com/rynfar/meridian/issues/1546)) ([203cf57](https://github.com/rynfar/meridian/commit/203cf57c2c9bcd2d5fd58617bab484c249bea69f))
* **keepalive:** client-requested cache beats ([#1518](https://github.com/rynfar/meridian/issues/1518)) ([f4d8288](https://github.com/rynfar/meridian/commit/f4d828813d733da2610e6e343df7825a0f95fc6d))
* **profiles:** keep login history and logout records per Claude credential ([#1545](https://github.com/rynfar/meridian/issues/1545)) ([6c90e4f](https://github.com/rynfar/meridian/commit/6c90e4f7cf4b8b28b0f44866263600a62910a4b5))
* **profiles:** show each Claude account's free resets, and redeem one from /profiles ([#1576](https://github.com/rynfar/meridian/issues/1576)) ([f411d9c](https://github.com/rynfar/meridian/commit/f411d9c4edc9c5646d9ce8d9285b946d9b817742))
* **transcripts:** clean idle profiles with an idle sweep that keeps process custody ([#1551](https://github.com/rynfar/meridian/issues/1551)) ([e176fb3](https://github.com/rynfar/meridian/commit/e176fb35f1579775f6590d217b66563234827dfe))
* **ui:** show a refusal's note as the out-of badge's tooltip ([#1569](https://github.com/rynfar/meridian/issues/1569)) ([ed2231b](https://github.com/rynfar/meridian/commit/ed2231b608de91faf444f684647af4dc0689f4d6))


### Bug Fixes

* **chatgpt:** match a vanished plugin checkout inside another package ([#1556](https://github.com/rynfar/meridian/issues/1556)) ([4dad0cc](https://github.com/rynfar/meridian/commit/4dad0cc1c0dc9024b0eee40058719cec445ac94f))
* **chatgpt:** renew a seat whose access token chatgpt.com refused ([#1523](https://github.com/rynfar/meridian/issues/1523)) ([ee0dfdb](https://github.com/rynfar/meridian/commit/ee0dfdb5b5fa23995610586b78b00e48f8273c34))
* **claude-code:** resume tool rounds after a one-request system reminder ([#1396](https://github.com/rynfar/meridian/issues/1396)) ([e8b4199](https://github.com/rynfar/meridian/commit/e8b41995a22f987ec85b78a956395afa23640f7c))
* **errors:** preserve model usage refusals for client fallback ([#1586](https://github.com/rynfar/meridian/issues/1586)) ([a60cc5a](https://github.com/rynfar/meridian/commit/a60cc5a08ccbee46ae76803a23ee2dbc571c85b6))
* make Antigravity client tool allowance configurable ([#1564](https://github.com/rynfar/meridian/issues/1564)) ([bd30120](https://github.com/rynfar/meridian/commit/bd30120d903f982fe21bf1900ed61157731fa176))
* never auto-compact client-owned history in passthrough ([#1568](https://github.com/rynfar/meridian/issues/1568)) ([44c72ad](https://github.com/rynfar/meridian/commit/44c72ad9bb1e0b4d3a9703741ba1ab4d3cfde716))
* **pi:** answer Oh My Pi side calls from an unpublished fork ([#1553](https://github.com/rynfar/meridian/issues/1553)) ([a9ee337](https://github.com/rynfar/meridian/commit/a9ee337250601320ed72febca1b7e51ab82b63c1))
* **providers:** keep ChatGPT accounts out of the Claude card ([#1583](https://github.com/rynfar/meridian/issues/1583)) ([0c9883e](https://github.com/rynfar/meridian/commit/0c9883eaf72e3ecaafd0ad49f35cd87a2b3cc63d))
* **routing:** keep a conversation on its account across a restart ([#1588](https://github.com/rynfar/meridian/issues/1588)) ([2025381](https://github.com/rynfar/meridian/commit/2025381a2bc5df9d2bf166d5764de2a475ad30b1))
* **session:** let session cleanup keep up with the transcripts turns leave ([#1399](https://github.com/rynfar/meridian/issues/1399)) ([22210a9](https://github.com/rynfar/meridian/commit/22210a9a25f3eeebead803b86211df15715f24ce))
* **session:** reclaim a torn turn lock left from before the current boot ([#1555](https://github.com/rynfar/meridian/issues/1555)) ([307646b](https://github.com/rynfar/meridian/commit/307646b0ac81dce1bfcb1f63a332b2b565ff0b79))

## [1.93.0](https://github.com/rynfar/meridian/compare/meridian-v1.92.0...meridian-v1.93.0) (2026-11-17)


### Features

* make the OAuth usage cache TTL configurable ([#1502](https://github.com/rynfar/meridian/issues/1502)) ([41bae4c](https://github.com/rynfar/meridian/commit/41bae4cbbc04d26c13b16c1df190311ae9e32c54))
* **profiles:** remove a Claude profile from the Profiles page ([#1493](https://github.com/rynfar/meridian/issues/1493)) ([b70a7b0](https://github.com/rynfar/meridian/commit/b70a7b056fab08d0eb7cd40e578edfb975f0120b))
* **ui:** mark card activation with a brand strip and show the allowance badge ([#1544](https://github.com/rynfar/meridian/issues/1544)) ([bf7835a](https://github.com/rynfar/meridian/commit/bf7835a0cfcff5679c61dfa0ee8a4ab585ae05be))


### Bug Fixes

* **chatgpt:** drop temperature and top_p, which the Codex backend refuses ([#1530](https://github.com/rynfar/meridian/issues/1530)) ([b5ccb78](https://github.com/rynfar/meridian/commit/b5ccb788876b4b55f76d63ce6801f9e6286e09a7))
* classify the per-tier refusal that links usage credits and bench only its model ([#1542](https://github.com/rynfar/meridian/issues/1542)) ([5226fbd](https://github.com/rynfar/meridian/commit/5226fbde773a90070c13e4886af4adb0b4e9163e))
* log recovered passthrough streaming turns as completed ([#1534](https://github.com/rynfar/meridian/issues/1534)) ([d1d84bd](https://github.com/rynfar/meridian/commit/d1d84bd43e1f1af25b55916bb79e4c69fddca6b1))
* make signal-stopped Claude Code requests retryable ([#1533](https://github.com/rynfar/meridian/issues/1533)) ([26f8bf9](https://github.com/rynfar/meridian/commit/26f8bf9358f5f223fcca5c791972ed18a8bae138))
* **profiles:** notice a plan that changed, not only one that is missing ([#1498](https://github.com/rynfar/meridian/issues/1498)) ([9b8d9d1](https://github.com/rynfar/meridian/commit/9b8d9d150c743498bc735bf0b6e82c2dedca97b7))
* **profiles:** refuse a request pinned to a profile that does not exist ([#1529](https://github.com/rynfar/meridian/issues/1529)) ([dc3e968](https://github.com/rynfar/meridian/commit/dc3e968872ebce6063707408118dcf7ffb327635))
* **session:** stop failing fresh keyed turns over a neighbor's slot writes ([#1532](https://github.com/rynfar/meridian/issues/1532)) ([8451081](https://github.com/rynfar/meridian/commit/84510815ce753972d85ebd193223ce87b77cbf69))
* show Claude Extra Usage in dollars, not cents, and show spend past the limit ([#1549](https://github.com/rynfar/meridian/issues/1549)) ([c58cfcf](https://github.com/rynfar/meridian/commit/c58cfcf26685893280cdc4cbf0824501a5847a41))
* **shutdown:** let a restart exit cleanly and its successor start at once ([#1539](https://github.com/rynfar/meridian/issues/1539)) ([860beb7](https://github.com/rynfar/meridian/commit/860beb78a0393a4e4b5d08a3e8fc010c3efcd318))


### Performance

* **session:** stop fsyncing lock candidates and process gates ([#1548](https://github.com/rynfar/meridian/issues/1548)) ([999465c](https://github.com/rynfar/meridian/commit/999465c28902a2498581aac3fdc611e5e2199744))

## [1.92.0](https://github.com/rynfar/meridian/compare/meridian-v1.91.0...meridian-v1.92.0) (2026-11-16)


### Features

* take usage figures from the followed instance, not from Anthropic ([#1499](https://github.com/rynfar/meridian/issues/1499)) ([29dbb33](https://github.com/rynfar/meridian/commit/29dbb339334fdbfa58d604aefa07fdeaf821dacd))

## [1.91.0](https://github.com/rynfar/meridian/compare/meridian-v1.90.0...meridian-v1.91.0) (2026-11-14)


### Features

* **routing:** cool down profiles signed in to the refused account ([#1494](https://github.com/rynfar/meridian/issues/1494)) ([48b00a3](https://github.com/rynfar/meridian/commit/48b00a3b59dbc26a581d8567027c018ffa6ac253))


### Bug Fixes

* **claude-code:** key in-process teammates by their name@team agent id ([#1520](https://github.com/rynfar/meridian/issues/1520)) ([bd4128a](https://github.com/rynfar/meridian/commit/bd4128a3d22d0f04d267398430d9de876b0df41f))
* **passthrough:** keep a prefixed ToolSearch call inside the SDK ([#1526](https://github.com/rynfar/meridian/issues/1526)) ([8c22ad8](https://github.com/rynfar/meridian/commit/8c22ad84b32fc3aeb8a80e48ba4274e047f9cd2f))
* reclaim turn locks whose own release failed ([#1525](https://github.com/rynfar/meridian/issues/1525)) ([3a48b0d](https://github.com/rynfar/meridian/commit/3a48b0dddcc020704bb4d836683cadc83d918ef5))
* resume a history whose user messages were regrouped ([#1510](https://github.com/rynfar/meridian/issues/1510)) ([84c2a83](https://github.com/rynfar/meridian/commit/84c2a83a938addcc5355d64d0d1af5f60fa0b03b))
* **routing:** bench a per-model weekly refusal only for that model ([#1524](https://github.com/rynfar/meridian/issues/1524)) ([dacea62](https://github.com/rynfar/meridian/commit/dacea62623334e35898ecb6b907832aefff465de))

## [1.90.0](https://github.com/rynfar/meridian/compare/meridian-v1.89.0...meridian-v1.90.0) (2026-11-13)


### Features

* **models:** add Claude Fable 5.2 ([#1527](https://github.com/rynfar/meridian/issues/1527)) ([eab8d9b](https://github.com/rynfar/meridian/commit/eab8d9bd8fe37154d4dbb47c9c0c8ed445d60f91))
* **profiles:** filter accounts by login state ([#1495](https://github.com/rynfar/meridian/issues/1495)) ([663311e](https://github.com/rynfar/meridian/commit/663311e1c7da8e599ffdef330c8b2dfa4bdaf758))


### Bug Fixes

* **landing:** finishing a text selection on a card does not switch accounts ([#1496](https://github.com/rynfar/meridian/issues/1496)) ([63c33fa](https://github.com/rynfar/meridian/commit/63c33faf0637bde3bf45ee188d069c0dabcc126a))

## [1.89.0](https://github.com/rynfar/meridian/compare/meridian-v1.88.0...meridian-v1.89.0) (2026-11-09)


### Features

* keep a stopped turn's session when the client discarded its output ([#1480](https://github.com/rynfar/meridian/issues/1480)) ([3a700e3](https://github.com/rynfar/meridian/commit/3a700e365fef08b4549642746a9ccbf59c64d95e))


### Bug Fixes

* **auth:** refresh on Anthropic's "OAuth access token has expired" wording ([#1490](https://github.com/rynfar/meridian/issues/1490)) ([b9e547e](https://github.com/rynfar/meridian/commit/b9e547e34fa9bd2f2ab0e0371091738a4438defe))
* avoid occupied store-lock writes and isolate native test fixtures ([#1506](https://github.com/rynfar/meridian/issues/1506)) ([2297d61](https://github.com/rynfar/meridian/commit/2297d61e4f157ad6448dc787c64849f565f4377f))
* keep explicit models on refusal fallback ([#1505](https://github.com/rynfar/meridian/issues/1505)) ([16c2149](https://github.com/rynfar/meridian/commit/16c214941bf3f05aa4015a70d8b81bd94857a88f))
* **landing:** size the (i) details popup to its card ([#1497](https://github.com/rynfar/meridian/issues/1497)) ([e623e82](https://github.com/rynfar/meridian/commit/e623e82e53a810fe1638360c2526a349746ee9e5))
* probe liveness in the Docker healthcheck ([#1514](https://github.com/rynfar/meridian/issues/1514)) ([89fab76](https://github.com/rynfar/meridian/commit/89fab76f546d29b151f90a8fa9dd7810c1adde52))
* **profiles:** a renamed profile keeps its place in the pool order ([#1489](https://github.com/rynfar/meridian/issues/1489)) ([0e42051](https://github.com/rynfar/meridian/commit/0e4205137997fa87364deec5f9517ff6ab151e7c))
* **profiles:** keep password managers out of the page's text fields ([#1492](https://github.com/rynfar/meridian/issues/1492)) ([74d1365](https://github.com/rynfar/meridian/commit/74d13657eee837da90af1a63261727c399f4247b))
* report safeguard refusals as refusals, not truncations ([#1513](https://github.com/rynfar/meridian/issues/1513)) ([d482b89](https://github.com/rynfar/meridian/commit/d482b8951c2646d12a47700391919403275273fb))
* **session:** invalidate evicted JSON cache after durable commit ([67d02f5](https://github.com/rynfar/meridian/commit/67d02f56ba69b7e738aea67119ba5b1376ef0db0))
* **ui:** let long addresses and executable paths wrap on a phone ([#1491](https://github.com/rynfar/meridian/issues/1491)) ([f6b3e8a](https://github.com/rynfar/meridian/commit/f6b3e8a2170e7f05fc9a0c14b032638c00cd0131))

## [1.88.0](https://github.com/rynfar/meridian/compare/meridian-v1.87.0...meridian-v1.88.0) (2026-11-02)


### Features

* **desktop:** redesign Meridian Desktop around the service clients use ([#1470](https://github.com/rynfar/meridian/issues/1470)) ([d48599d](https://github.com/rynfar/meridian/commit/d48599db6bbd5d412bb39dd0ef38602fce36ad0a))
* hold back a weekly reserve on priority-routed profiles ([#1484](https://github.com/rynfar/meridian/issues/1484)) ([2a806fd](https://github.com/rynfar/meridian/commit/2a806fde11656ac0be8d1274f858aca2e8bdd5a9))


### Bug Fixes

* **desktop:** address the post-merge review of the redesign ([#1473](https://github.com/rynfar/meridian/issues/1473)) ([5de4cf3](https://github.com/rynfar/meridian/commit/5de4cf3ecdef7afbd1aaa1410018b09996a91f87))
* honor Pi's cache-only model refresh phase ([#1476](https://github.com/rynfar/meridian/issues/1476)) ([6663c0f](https://github.com/rynfar/meridian/commit/6663c0f99c0bee7108ef348e205d1df2ca6aa4c0))
* map Chat Completions file parts to Claude documents ([#1482](https://github.com/rynfar/meridian/issues/1482)) ([f331ffe](https://github.com/rynfar/meridian/commit/f331ffe71764167111879f6dcd91974925535759))
* **nix:** build packages with the consumer's nixpkgs ([#1475](https://github.com/rynfar/meridian/issues/1475)) ([7a971fd](https://github.com/rynfar/meridian/commit/7a971fd11a75bcd65b596fe71bd92141aa04a74b))
* **passthrough:** keep Claude Code's own tool search working when it defers tools ([#1478](https://github.com/rynfar/meridian/issues/1478)) ([3903db4](https://github.com/rynfar/meridian/commit/3903db448892c91cd4428ca3819ef9a00e449460))
* **profiles:** skip the default auth context when no profile uses it ([#1471](https://github.com/rynfar/meridian/issues/1471)) ([6056b54](https://github.com/rynfar/meridian/commit/6056b54a7c6af97cb199381bbc1be578cee8136d))
* stop polling usage from hidden / and /profiles tabs ([#1477](https://github.com/rynfar/meridian/issues/1477)) ([8404328](https://github.com/rynfar/meridian/commit/84043282aec4c83e29bc052943140abdeca8754a))
* support OpenCode Desktop 2.2 ([#1467](https://github.com/rynfar/meridian/issues/1467)) ([034ec11](https://github.com/rynfar/meridian/commit/034ec1112df222b07ad1235a768ea662f17820cc))

## [1.87.0](https://github.com/rynfar/meridian/compare/meridian-v1.86.0...meridian-v1.87.0) (2026-10-27)


### Features

* check loaded plugins for updates alongside Meridian ([#1445](https://github.com/rynfar/meridian/issues/1445)) ([a70a992](https://github.com/rynfar/meridian/commit/a70a992557ca72974af4b879a7ea2e556d091bce))
* list and redeem Claude banked resets ([#1429](https://github.com/rynfar/meridian/issues/1429)) ([19b0f76](https://github.com/rynfar/meridian/commit/19b0f76230f97be833ffca83fa98fd75b2ff9be0))
* optional prompt-cache keepalive for idle sessions ([#1193](https://github.com/rynfar/meridian/issues/1193)) ([1b643b1](https://github.com/rynfar/meridian/commit/1b643b1a59efa4a9f49616437d66ce683d8bf95a))
* **profiles:** flag profiles signed in to one account, show a card updating after sign-in, refresh pages in place ([#1446](https://github.com/rynfar/meridian/issues/1446)) ([72da174](https://github.com/rynfar/meridian/commit/72da1744b93e94e48c2bde1ad64af179ca3175a5))


### Bug Fixes

* **antigravity:** expand a leading ~ in PI_CODING_AGENT_DIR for Pi setup ([#1456](https://github.com/rynfar/meridian/issues/1456)) ([df3839e](https://github.com/rynfar/meridian/commit/df3839e3e7312606967c0a726b75b8a7618cb74b))
* **chatgpt:** list a seat as it was while its renewal is out ([#1463](https://github.com/rynfar/meridian/issues/1463)) ([2534575](https://github.com/rynfar/meridian/commit/253457540f08b57ddbb376d6885949cada1d0184))
* delete old Claude Code transcripts again ([#1261](https://github.com/rynfar/meridian/issues/1261)) ([3548ff2](https://github.com/rynfar/meridian/commit/3548ff28b3256e57691eb65cc2380f1d0b3f49ef))
* **opencode:** keep V2 compaction on the conversation's model tier ([#1458](https://github.com/rynfar/meridian/issues/1458)) ([c433b20](https://github.com/rynfar/meridian/commit/c433b205de7d7f722368082c2c5b1633e8f684c4))
* **passthrough:** share built tool definitions between sessions ([#1410](https://github.com/rynfar/meridian/issues/1410)) ([9d971d5](https://github.com/rynfar/meridian/commit/9d971d504d9f05ada8d9ff7a71670a3b447772ea))
* **settings:** put each control on its label's line and name the env var that overrides a setting ([#1443](https://github.com/rynfar/meridian/issues/1443)) ([662fd4c](https://github.com/rynfar/meridian/commit/662fd4c15f52448882a3b52d546baa7e7007b2cd))


### Performance

* **passthrough:** share per-session tool lists between sessions ([#1444](https://github.com/rynfar/meridian/issues/1444)) ([cb37785](https://github.com/rynfar/meridian/commit/cb3778580e0d578fe0e9f76e8e04df9bdab800f3))

## [1.86.0](https://github.com/rynfar/meridian/compare/meridian-v1.85.0...meridian-v1.86.0) (2026-10-26)


### Features

* add the Meridian Pi extension and meridian setup --client pi ([#1408](https://github.com/rynfar/meridian/issues/1408)) ([bd02173](https://github.com/rynfar/meridian/commit/bd021733deb054bbb95cacc0383fa816469e5773))
* read x-session-id as conversation identity on /v1/chat/completions ([#1426](https://github.com/rynfar/meridian/issues/1426)) ([a5a939b](https://github.com/rynfar/meridian/commit/a5a939be8e3bd43e73b8750963900568530e6445))


### Bug Fixes

* **antigravity:** compact older assistant text in active tool loops ([#1437](https://github.com/rynfar/meridian/issues/1437)) ([075e9e4](https://github.com/rynfar/meridian/commit/075e9e4736d3457e12dda1a0108531b9b5843e96))
* **chatgpt:** release a turn that fails before reaching the backend ([#1440](https://github.com/rynfar/meridian/issues/1440)) ([c84af24](https://github.com/rynfar/meridian/commit/c84af243708578c0f15c92acad90fa68e364aaa9))
* **pi:** tier in-process pi-subagents children whose prompt is appended ([#1453](https://github.com/rynfar/meridian/issues/1453)) ([5359f63](https://github.com/rynfar/meridian/commit/5359f63404645e6f44b335c5ba4f0dc755f5f7c5))
* require the Pi scrub in the live Pi harness and tell Pi users they need it ([#1452](https://github.com/rynfar/meridian/issues/1452)) ([cb767de](https://github.com/rynfar/meridian/commit/cb767defa07c27e1459f7616cfa36129584a5db4))

## [1.85.0](https://github.com/rynfar/meridian/compare/meridian-v1.84.0...meridian-v1.85.0) (2026-10-21)


### Features

* **session:** add opt-in SQLite bookkeeping with offline recovery ([91df1ba](https://github.com/rynfar/meridian/commit/91df1ba233593e53118c2e9184f5a13d1d0f8902))


### Bug Fixes

* **docker:** include the session bookkeeping maintenance CLI and verify migration, awaited cleanup and export in the runtime image.
* run native Claude Code backend sessions in the client working directory ([#1395](https://github.com/rynfar/meridian/pull/1395))
* probe SDK wrapper identity asynchronously with a bounded deadline ([#1394](https://github.com/rynfar/meridian/pull/1394))
* stop priority-routed generation when its parent client cancels or shuts down ([#1397](https://github.com/rynfar/meridian/pull/1397))
* apply OpenCode instructions after a primary-agent switch ([#1423](https://github.com/rynfar/meridian/issues/1423)) ([5187ee2](https://github.com/rynfar/meridian/commit/5187ee293917896d90bf9829ee90daf3d9680b9a))
* deliver Responses input_file PDFs as document blocks ([acb8d39](https://github.com/rynfar/meridian/commit/acb8d390e4d764e5d2e7a9b7c60fb17df47c25dd))
* isolate client-owned passthrough from proxy-host settings and MCP discovery ([#1406](https://github.com/rynfar/meridian/issues/1406)) ([90e9349](https://github.com/rynfar/meridian/commit/90e934976d760e9c3af68c2c0eccffdb8a6fd061))
* keep consecutive user messages in the current turn ([a2c19df](https://github.com/rynfar/meridian/commit/a2c19dfa23d9d8586a1d9f286c5467a381052595))
* **opencode:** skip the Claude Code preset for one-shot title and summary requests ([#1428](https://github.com/rynfar/meridian/issues/1428)) ([19ff3bc](https://github.com/rynfar/meridian/commit/19ff3bcac167cdcbbd91a6f79f7af07605a0ad99))
* reject unreadable account session copies before resume ([3248387](https://github.com/rynfar/meridian/commit/32483870992ce3f953322cf6c1bf9bbdaede2469))
* **session:** await ordered cache cleanup with immediate memory reset ([#1433](https://github.com/rynfar/meridian/issues/1433)) ([dcc1b8c](https://github.com/rynfar/meridian/commit/dcc1b8c9d78738217aaf4633659704db9b06bd11))
* stop client reminder discovery at non-text content ([ea4c6a6](https://github.com/rynfar/meridian/commit/ea4c6a6f494b5a8897f31f76033bd60a8ec343a6))

## [1.84.0](https://github.com/rynfar/meridian/compare/meridian-v1.83.1...meridian-v1.84.0) (2026-10-19)


### Features

* **profiles:** ?provider= links open / and /profiles on given provider chips ([#1411](https://github.com/rynfar/meridian/issues/1411)) ([58d9dd8](https://github.com/rynfar/meridian/commit/58d9dd8c002cc9f63e966a92770c66bd908f27b5))


### Bug Fixes

* warn at startup that Bun-hosted requests may continue after client cancellation; identify the tested Bun versions and Node launch alternatives ([#1398](https://github.com/rynfar/meridian/pull/1398)) ([70b5af1](https://github.com/rynfar/meridian/commit/70b5af12a7ab72840d023206e310f931afd5635a))
* forward mid-stream errors on OpenAI chat completions streams ([#1407](https://github.com/rynfar/meridian/issues/1407)) ([6c241a8](https://github.com/rynfar/meridian/commit/6c241a897bdc7ffe4c233d32270a17402b3528a0))

## [1.83.1](https://github.com/rynfar/meridian/compare/meridian-v1.83.0...meridian-v1.83.1) (2026-10-16)


### Bug Fixes

* advertise native Opus and Fable context on Pro ([#1358](https://github.com/rynfar/meridian/issues/1358)) ([29a2467](https://github.com/rynfar/meridian/commit/29a24675673b6951c6645548f59d301e53300702))
* preserve context overflow signals for client compaction ([#1388](https://github.com/rynfar/meridian/issues/1388)) ([f13f413](https://github.com/rynfar/meridian/commit/f13f413299bf95beecc832b437d19a37150186f7))
* **profiles:** backfill missing Team seat tiers during token refresh ([#1329](https://github.com/rynfar/meridian/issues/1329)) ([0e0adce](https://github.com/rynfar/meridian/commit/0e0adce6ad33626e61bee6fb63dcfb4810e8aa1c))
* **profiles:** clear stale routing exhaustion and spent state on re-auth or refresh ([#1392](https://github.com/rynfar/meridian/issues/1392)) ([458bba7](https://github.com/rynfar/meridian/commit/458bba70002ebaafc82ab12e69cd2d4ab9ebc7f0))
* renew the OAuth usage token before expiry and after a run of 429s ([#1389](https://github.com/rynfar/meridian/issues/1389)) ([dfe264d](https://github.com/rynfar/meridian/commit/dfe264daf2bca18fcc426e4e1268987ea166c427))

## [1.83.0](https://github.com/rynfar/meridian/compare/meridian-v1.82.0...meridian-v1.83.0) (2026-10-15)


### Features

* **profiles:** track each login's lifetime and say when it needs renewing ([#1260](https://github.com/rynfar/meridian/issues/1260)) ([5c8a942](https://github.com/rynfar/meridian/commit/5c8a9425a8116a8dfe0e55b8ce57bcab53e52084))
* serve GPT models from ChatGPT subscriptions ([#1377](https://github.com/rynfar/meridian/issues/1377)) ([282254e](https://github.com/rynfar/meridian/commit/282254e0581cec0c42e160ff0540600fecc29bfe))


### Bug Fixes

* **claude-code:** isolate interactive session-title and first-caption side calls ([#1381](https://github.com/rynfar/meridian/issues/1381)) ([626a175](https://github.com/rynfar/meridian/commit/626a175165c5295fb2a4de42023d6f9117f18f1e))
* default thinking display to summarized under Thinking Passthrough ([#1374](https://github.com/rynfar/meridian/issues/1374)) ([769f6b9](https://github.com/rynfar/meridian/commit/769f6b9c92b117d77da6fbc0d14a81e7ea12b60b))
* keep Antigravity prompts within agy's input step limit instead of losing the newest turn ([#1382](https://github.com/rynfar/meridian/issues/1382)) ([72dd813](https://github.com/rynfar/meridian/commit/72dd81384bc79196e4dc68830a93c05c5ba0f5a1))
* **proxy:** clear session-turn watchdog when queued waiter cancels ([#1380](https://github.com/rynfar/meridian/issues/1380)) ([#1383](https://github.com/rynfar/meridian/issues/1383)) ([2878599](https://github.com/rynfar/meridian/commit/2878599b70589f35fae904b8b1e68678d1693713))
* **proxy:** retain rollback UUIDs across managed forks ([#1371](https://github.com/rynfar/meridian/issues/1371)) and enable ToolSearch for deferred passthrough tools ([#1368](https://github.com/rynfar/meridian/issues/1368)) ([#1386](https://github.com/rynfar/meridian/issues/1386)) ([42352ed](https://github.com/rynfar/meridian/commit/42352edc995661a8650495c14b52bc48f20d5b81))
* recover passthrough tool calls the CLI rejects as unparseable JSON ([#1361](https://github.com/rynfar/meridian/issues/1361)) ([e41b284](https://github.com/rynfar/meridian/commit/e41b28437e0ac6a5ea4442e8f7c26b9af61dc99f))
* route streamed OpenAI tool arguments by content block ([#1376](https://github.com/rynfar/meridian/issues/1376)) ([7c935a4](https://github.com/rynfar/meridian/commit/7c935a407d3505a1078a9cc4d8748abf907149ae))

## [1.82.0](https://github.com/rynfar/meridian/compare/meridian-v1.81.0...meridian-v1.82.0) (2026-10-14)


### Features

* configure Antigravity conversation idle retention independently ([#1356](https://github.com/rynfar/meridian/issues/1356)) ([b68710f](https://github.com/rynfar/meridian/commit/b68710f057a3bbdb4e01d650c0bd94b62247eea7))
* fail readiness while Anthropic is unreachable from the host ([#1232](https://github.com/rynfar/meridian/issues/1232)) ([0559c55](https://github.com/rynfar/meridian/commit/0559c554d1efb320fda1a7741812f0fe83a9e42d))
* POST /drain holds new requests so a restart can find nothing in flight ([#1224](https://github.com/rynfar/meridian/issues/1224)) ([09ae931](https://github.com/rynfar/meridian/commit/09ae9316f2a1602bcdcbd43665465be2604c3f3c))


### Bug Fixes

* **claude-code:** keep progress captions and session-state calls out of working sessions ([#1292](https://github.com/rynfar/meridian/issues/1292)) ([cbed8fa](https://github.com/rynfar/meridian/commit/cbed8faaae0d6521e26cdc56beb7b71508c27a18))
* **claude-code:** key each Agent-tool subagent apart from its parent session ([#1231](https://github.com/rynfar/meridian/issues/1231)) ([84e161b](https://github.com/rynfar/meridian/commit/84e161b9c12478bbc4f568c0d7e928ea90150fe7))
* hand CLI-rejected undeclared tool calls to the client ([#1373](https://github.com/rynfar/meridian/issues/1373)) ([8d447ea](https://github.com/rynfar/meridian/commit/8d447ea35284b49edf2bbf9f569c31e08fb4788b))
* isolate Polytoken parent, child, and native title conversations ([#1343](https://github.com/rynfar/meridian/issues/1343)) ([a48a849](https://github.com/rynfar/meridian/commit/a48a84982453d3b4748ddbdf566455597e13c836))
* **passthrough:** stop a lifted turn budget at the forwarded tool batch ([#1370](https://github.com/rynfar/meridian/issues/1370)) ([431ec20](https://github.com/rynfar/meridian/commit/431ec2014db53018e07711643142fd38abfbe47f))
* **plugins:** read plugins.json from the config directory ([#1360](https://github.com/rynfar/meridian/issues/1360)) ([58c4126](https://github.com/rynfar/meridian/commit/58c4126c343e924afae6023c90f7fb0565d31130))
* preserve healthy streaming turns through queueing and tool generation ([#1344](https://github.com/rynfar/meridian/issues/1344)) ([8edccd7](https://github.com/rynfar/meridian/commit/8edccd790f56fdee72a20b71337eef8ab6dec1ed))
* preserve Home Manager environment values through systemd ([#1353](https://github.com/rynfar/meridian/issues/1353)) ([506a811](https://github.com/rynfar/meridian/commit/506a811d319184381164dab5995703cbcd5b9906))
* preserve passthrough tools across overlapping SDK queries ([#1349](https://github.com/rynfar/meridian/issues/1349)) ([3f5f4f8](https://github.com/rynfar/meridian/commit/3f5f4f81cd2205ebd62381d8c574d6a6f9ded2d9))
* prevent historical image amplification during replay ([#1351](https://github.com/rynfar/meridian/issues/1351)) ([a8a214b](https://github.com/rynfar/meridian/commit/a8a214bfc53784c3e87456447ae9a327be6a70b2))
* report the actual Extra Usage refusal to clients ([#1346](https://github.com/rynfar/meridian/issues/1346)) ([16fac4c](https://github.com/rynfar/meridian/commit/16fac4c6b4b95a97f7dbb7ff4d00946d5e3aa06f))
* resume a tool checkpoint settled as per-call echo/result pairs ([#1201](https://github.com/rynfar/meridian/issues/1201)) ([fa4266e](https://github.com/rynfar/meridian/commit/fa4266e16e0339bc86c36db249bc20432c24c648))
* resume OpenCode checkpoints after instruction updates ([#1354](https://github.com/rynfar/meridian/issues/1354)) ([fa90c9a](https://github.com/rynfar/meridian/commit/fa90c9aaf1e99d5fbd69f6725ce8be0dcc3cfff3))
* retain priority failover across SSE keepalives ([#1350](https://github.com/rynfar/meridian/issues/1350)) ([736e9fd](https://github.com/rynfar/meridian/commit/736e9fd6162ebd8cadbfbcd687dfec2c7acdc129))
* **session:** isolate Claude Code auto-mode classifier requests from session resume ([#1211](https://github.com/rynfar/meridian/issues/1211)) ([eb1f462](https://github.com/rynfar/meridian/commit/eb1f4621178bdd035cfa31262ff2ff83122fa06b))
* **session:** join original SDK pipes and reserve escalation time ([#1334](https://github.com/rynfar/meridian/issues/1334)) ([0d12f6a](https://github.com/rynfar/meridian/commit/0d12f6a11f52f78bdb8760a5b16f29acea4bb8a7))
* **session:** let auxiliary replays reuse their cached prefix ([#1297](https://github.com/rynfar/meridian/issues/1297)) ([74ee967](https://github.com/rynfar/meridian/commit/74ee96752564276293fad208004881dc2dacea1d))
* synchronize npm lock with the supported Claude Code floor ([#1355](https://github.com/rynfar/meridian/issues/1355)) ([fb5854b](https://github.com/rynfar/meridian/commit/fb5854be5be50bb5abad95d1eb955ca881d3dbc8))
* treat Sonnet 5+ as a native 1M-context model ([#1213](https://github.com/rynfar/meridian/issues/1213)) ([55edbcc](https://github.com/rynfar/meridian/commit/55edbcc35f1b008628967b07a05b632dc47063df))

## [1.81.0](https://github.com/rynfar/meridian/compare/meridian-v1.80.0...meridian-v1.81.0) (2026-10-12)


### Features

* allow opt-in Home Manager service environment isolation ([#1320](https://github.com/rynfar/meridian/issues/1320)) ([aee79ae](https://github.com/rynfar/meridian/commit/aee79ae3966b8b1d32f8d2a7fde3ec01f7ec2686))
* choose the Claude Code executable for subsequent turns ([#1321](https://github.com/rynfar/meridian/issues/1321)) ([0d86379](https://github.com/rynfar/meridian/commit/0d86379b42cf6ad26979d146c755eb858553d1f0))
* **models:** support Claude Haiku 5.5 ([#1337](https://github.com/rynfar/meridian/issues/1337)) ([4dfdfe4](https://github.com/rynfar/meridian/commit/4dfdfe4e215de13ca71040dc3714d61ebeada384))


### Bug Fixes

* **auth:** finish slow checks without blocking health callers ([#1300](https://github.com/rynfar/meridian/issues/1300)) ([30c738d](https://github.com/rynfar/meridian/commit/30c738d77d5e7839577ebc5d144b74da4590e319))
* **auth:** record explicit Claude logout instead of cached login ([#1331](https://github.com/rynfar/meridian/issues/1331)) ([85db81f](https://github.com/rynfar/meridian/commit/85db81fee02dc00e08f8d3bb9d910aecc8bc1124))
* avoid publishing identical transcript locators ([#1336](https://github.com/rynfar/meridian/issues/1336)) ([e68b9bc](https://github.com/rynfar/meridian/commit/e68b9bcadd7597d16724a3655b7322cd02a965ad))
* **build:** retain source identity after fingerprint failure ([#1333](https://github.com/rynfar/meridian/issues/1333)) ([109cf9e](https://github.com/rynfar/meridian/commit/109cf9e45ca26f63e8d247e5356f64c9feca4558))
* honor plugin message histories in SDK execution ([#1324](https://github.com/rynfar/meridian/issues/1324)) ([cd55dd9](https://github.com/rynfar/meridian/commit/cd55dd9c94d39bea0dc009c8d011e6e352f42d3b))
* **profiles:** flag accounts that need a login on Profiles ([#1318](https://github.com/rynfar/meridian/issues/1318)) ([74ee551](https://github.com/rynfar/meridian/commit/74ee5515cde58a4df03a48c0ca38abb20ccad648))
* **session:** deliver answered turns when lifecycle publication stalls ([097530c](https://github.com/rynfar/meridian/commit/097530c824c7c2096c82b89de85fd6550479b603))
* **telemetry:** preserve request rows across transient writer contention ([#1332](https://github.com/rynfar/meridian/issues/1332)) ([6e510db](https://github.com/rynfar/meridian/commit/6e510dbcb7713997e0299a7f954ee73bb45ceae7))
* verify Antigravity paid-credit settings ([#1307](https://github.com/rynfar/meridian/issues/1307)) ([ff260ea](https://github.com/rynfar/meridian/commit/ff260ea217072cf842f319c64d563e122f4d6964))

## [1.80.0](https://github.com/rynfar/meridian/compare/meridian-v1.79.0...meridian-v1.80.0) (2026-10-07)


### Features

* add browser account creation and re-authentication ([#1217](https://github.com/rynfar/meridian/issues/1217)) ([93d6c5c](https://github.com/rynfar/meridian/commit/93d6c5c97daf9f21778cf5e6ecf90f12d53f40cb))
* certify local builds and show runtime provenance ([#1225](https://github.com/rynfar/meridian/issues/1225)) ([bd00c16](https://github.com/rynfar/meridian/commit/bd00c164d198a368956c79658897a6360a0cd5ea))
* expose loopback client HTTP activity per upstream ([#1218](https://github.com/rynfar/meridian/issues/1218)) ([310dd95](https://github.com/rynfar/meridian/commit/310dd95698b27484ff5bc0feb88f59f365ef58c0))
* make update checks opt-in and display running version ([#1227](https://github.com/rynfar/meridian/issues/1227)) ([3cb65df](https://github.com/rynfar/meridian/commit/3cb65df0cc4cd9ee825417e393fc8a17df7b1bb3))
* **profiles:** find and link accounts without changing routing ([#1207](https://github.com/rynfar/meridian/issues/1207)) ([4c5e602](https://github.com/rynfar/meridian/commit/4c5e602e2640348a0fa32668e30e2e621eea700c))
* report opt-in crashes with scrubbed errors and preserved runtime policy ([#1206](https://github.com/rynfar/meridian/issues/1206)) ([cc74cd2](https://github.com/rynfar/meridian/commit/cc74cd2dd65ec3a246512179fc7958a79a1bccd6))
* show hostname in the shared header when enabled ([#1268](https://github.com/rynfar/meridian/issues/1268)) ([3afca1f](https://github.com/rynfar/meridian/commit/3afca1f5a0d51d74f8c7437b90f43d5686cf4163))
* support wide layouts and readable phone pages ([#1255](https://github.com/rynfar/meridian/issues/1255)) ([240287e](https://github.com/rynfar/meridian/commit/240287e809cb57f675e7919de76f6d867a3d3352))


### Bug Fixes

* accept larger Antigravity client tool catalogs ([#1253](https://github.com/rynfar/meridian/issues/1253)) ([e2b0966](https://github.com/rynfar/meridian/commit/e2b09669b9140ba0eb8ebbec54cc504907e82cad))
* **claude-code:** accept interactive thinking display requests ([#1249](https://github.com/rynfar/meridian/issues/1249)) ([67a19e5](https://github.com/rynfar/meridian/commit/67a19e50c743942ab0ed62d340d1caf143c6140b))
* deliver captured tools from capped nonstreamed turns ([#1296](https://github.com/rynfar/meridian/issues/1296)) ([133bb91](https://github.com/rynfar/meridian/commit/133bb918e02c7cf3a3a2ed4fb212df47a1c6895b))
* **header:** keep separators outside link underlines ([#1264](https://github.com/rynfar/meridian/issues/1264)) ([9d77d8e](https://github.com/rynfar/meridian/commit/9d77d8e282cb9c58d99b8962b900777e9f4b0803))
* **health:** refresh stale auth status without blocking probes ([#1203](https://github.com/rynfar/meridian/issues/1203)) ([98c48c0](https://github.com/rynfar/meridian/commit/98c48c03ff65f0b8ce428c8b60718655c49f85dd))
* isolate API profile facts from unrelated OAuth credentials ([#1258](https://github.com/rynfar/meridian/issues/1258)) ([f299fe0](https://github.com/rynfar/meridian/commit/f299fe06e72411b786380b5212edea79cd13966a))
* keep SDK pings from extending the upstream idle deadline ([#1209](https://github.com/rynfar/meridian/issues/1209)) ([0f2a4a5](https://github.com/rynfar/meridian/commit/0f2a4a541b3b7b14022317ecd9ffe14c149b8f1d))
* keep slow Claude PATH installations during startup ([#1287](https://github.com/rynfar/meridian/issues/1287)) ([ca6a5c0](https://github.com/rynfar/meridian/commit/ca6a5c0a4eddb87da52d83993f8f9e105712f0f6))
* **opencode:** preserve resume across transient prefill recovery ([#1248](https://github.com/rynfar/meridian/issues/1248)) ([928bddc](https://github.com/rynfar/meridian/commit/928bddc42b684680bc58f31a0aab18034197e8f3))
* prefer usable operator-managed Claude installations ([#1250](https://github.com/rynfar/meridian/issues/1250)) ([4170a8a](https://github.com/rynfar/meridian/commit/4170a8a7f30c98de99d411321158b41a71098b6f))
* preserve signed thinking in E41 assistant replay ([#1272](https://github.com/rynfar/meridian/issues/1272)) ([d3be0c6](https://github.com/rynfar/meridian/commit/d3be0c628ee164d6bb41882c6fa0f9fe97b74a1e))
* prune superseded profile copies only with explicit opt-in ([#1235](https://github.com/rynfar/meridian/issues/1235)) ([c0af34e](https://github.com/rynfar/meridian/commit/c0af34eaafefdd454fca1252ed5b9ae1b1f13e8f))
* publish SDK process gates asynchronously with bounded cleanup ([#1236](https://github.com/rynfar/meridian/issues/1236)) ([e1f8bc4](https://github.com/rynfar/meridian/commit/e1f8bc473ba7a4dbbd643eaf6290e8ccc4e1f335))
* recover rejected client tools at the deferred turn budget ([#1208](https://github.com/rynfar/meridian/issues/1208)) ([b4d2342](https://github.com/rynfar/meridian/commit/b4d23428ea6b7dd9d7f4878e3fd59ad92bcb4e9f))
* **session:** reuse unchanged store entries with safe immutable reads ([#1204](https://github.com/rynfar/meridian/issues/1204)) ([2404eae](https://github.com/rynfar/meridian/commit/2404eae1eafbc530e472a0bf28b775f2b7956689))
* **settings:** contain pricing table overflow ([#1196](https://github.com/rynfar/meridian/issues/1196)) ([c04a861](https://github.com/rynfar/meridian/commit/c04a861ba8a4fb71d105065afa9b73019d9985f4))
* **stream:** preserve queued model progress after proxy freezes ([#1241](https://github.com/rynfar/meridian/issues/1241)) ([d573887](https://github.com/rynfar/meridian/commit/d57388724a242116f123ff75b88fd2be2846abe3))
* **ui:** keep account pages within mobile viewports and serve packaged icons ([#1205](https://github.com/rynfar/meridian/issues/1205)) ([dedb555](https://github.com/rynfar/meridian/commit/dedb55564aedccb9e207167f4ae148aeac112e0d))

## [1.79.0](https://github.com/rynfar/meridian/compare/meridian-v1.78.0...meridian-v1.79.0) (2026-09-29)


### Features

* polish menu-bar controls and account sign-in ([#1194](https://github.com/rynfar/meridian/issues/1194)) ([e926bc7](https://github.com/rynfar/meridian/commit/e926bc70ea7ee294f6b9cd9eb962342219d9adbf))

## [1.78.0](https://github.com/rynfar/meridian/compare/meridian-v1.77.1...meridian-v1.78.0) (2026-09-28)


### Features

* support Claude Sonnet 5.5 ([#1188](https://github.com/rynfar/meridian/issues/1188)) ([bb6da1a](https://github.com/rynfar/meridian/commit/bb6da1a173b6b65577a6d5cbb36b2ef09e228971))


### Bug Fixes

* **replay:** bound fresh replays to the model's context window ([#1183](https://github.com/rynfar/meridian/issues/1183)) ([4e845f2](https://github.com/rynfar/meridian/commit/4e845f29f800283dc21b2c0c24f156961b6fb680))
* **replay:** render client tool-change blocks in structured replay ([#1180](https://github.com/rynfar/meridian/issues/1180)) ([e8e7443](https://github.com/rynfar/meridian/commit/e8e74434a395e32314a5664cc867e39892f10127))
* resume interrupted OpenCode checkpoint safely ([#1166](https://github.com/rynfar/meridian/issues/1166)) ([7e157aa](https://github.com/rynfar/meridian/commit/7e157aa24421c91dbc47fa520058f6d268ae121e))
* **sanitize:** keep OpenCode skill_content in user text ([#1182](https://github.com/rynfar/meridian/issues/1182)) ([26c41f9](https://github.com/rynfar/meridian/commit/26c41f9f09806db9c95fa2805b642983b3c059f1))
* **session:** defer transcript cleanup instead of refusing a turn ([#1179](https://github.com/rynfar/meridian/issues/1179)) ([074c44b](https://github.com/rynfar/meridian/commit/074c44b8f116fa546e6c18df28292492c5a85b2d))
* **windows:** hide the console for the claude auth status probe ([#1181](https://github.com/rynfar/meridian/issues/1181)) ([2a502b7](https://github.com/rynfar/meridian/commit/2a502b7a7ba9c49384343f5a1391192f17603404))

## [1.77.1](https://github.com/rynfar/meridian/compare/meridian-v1.77.0...meridian-v1.77.1) (2026-09-26)


### Bug Fixes

* separate lifecycle admission from external lock deadlines ([#1159](https://github.com/rynfar/meridian/issues/1159)) ([da28f1e](https://github.com/rynfar/meridian/commit/da28f1e81fc3a0c9b0e8abe159a9e0153d88534f))

## [1.77.0](https://github.com/rynfar/meridian/compare/meridian-v1.76.6...meridian-v1.77.0) (2026-09-25)


### Features

* preserve Letta conversation identity ([#1113](https://github.com/rynfar/meridian/issues/1113)) ([aedb9b2](https://github.com/rynfar/meridian/commit/aedb9b2506cd50449a4d000fb3a8e09a7fcb5451))


### Bug Fixes

* attribute replayed media to prior turns ([#1156](https://github.com/rynfar/meridian/issues/1156)) ([16834f2](https://github.com/rynfar/meridian/commit/16834f253ef61b0aa36bd9211537ddc63de149ab))

## [1.76.6](https://github.com/rynfar/meridian/compare/meridian-v1.76.5...meridian-v1.76.6) (2026-09-25)


### Bug Fixes

* launch Windows SDK gate with Node for OpenCode V2 ([#1153](https://github.com/rynfar/meridian/issues/1153)) ([c6372b3](https://github.com/rynfar/meridian/commit/c6372b3a1551f3029e772c73b8346104b85426be))

## [1.76.5](https://github.com/rynfar/meridian/compare/meridian-v1.76.4...meridian-v1.76.5) (2026-09-24)


### Bug Fixes

* support released OpenCode V2 host ([#1148](https://github.com/rynfar/meridian/issues/1148)) ([1a5e1a2](https://github.com/rynfar/meridian/commit/1a5e1a2b43311527650fc834d7d777abc5620141))

## [1.76.4](https://github.com/rynfar/meridian/compare/meridian-v1.76.3...meridian-v1.76.4) (2026-09-24)


### Bug Fixes

* **release:** ship validated Nix scrub integration ([0c7646c](https://github.com/rynfar/meridian/commit/0c7646c807abfcfe2f76b57714e9a2699f2b4b97))

## [1.76.3](https://github.com/rynfar/meridian/compare/meridian-v1.76.2...meridian-v1.76.3) (2026-09-24)


### Bug Fixes

* stop session GC sweeps from saturating the lifecycle lock ([#1140](https://github.com/rynfar/meridian/issues/1140)) ([f30b22f](https://github.com/rynfar/meridian/commit/f30b22f9a99a73b723ced39aa1fab263a84272a8))

## [1.76.2](https://github.com/rynfar/meridian/compare/meridian-v1.76.1...meridian-v1.76.2) (2026-09-23)


### Bug Fixes

* advertise passthrough tools' declared schema at every depth ([#1136](https://github.com/rynfar/meridian/issues/1136)) ([2922970](https://github.com/rynfar/meridian/commit/2922970e8c5d0657b74edddb044554239af80c63))

## [1.76.1](https://github.com/rynfar/meridian/compare/meridian-v1.76.0...meridian-v1.76.1) (2026-09-23)


### Bug Fixes

* preserve headerless grants across result suffixes ([af0a73a](https://github.com/rynfar/meridian/commit/af0a73a9c6cb1ad55dd2734bfcbe2a5c151040f8))
* preserve rejected tool grants for headerless Pi ([b368d97](https://github.com/rynfar/meridian/commit/b368d97be15bc2943a806455d2c3f610edd92a7b))

## [1.76.0](https://github.com/rynfar/meridian/compare/meridian-v1.75.0...meridian-v1.76.0) (2026-09-23)


### Features

* **openai:** resume client-driven tool loops that send no session header ([1b0892f](https://github.com/rynfar/meridian/commit/1b0892f7b7d21c62c81f9a1710cc17ac152d95b3))
* systemd socket activation + opt-in idle self-exit ([d81be56](https://github.com/rynfar/meridian/commit/d81be56b800cdb536b6b102db2fcc3887f7a890a))


### Bug Fixes

* classify the passthrough single-step abort as aborted ([a012b4f](https://github.com/rynfar/meridian/commit/a012b4f781476c0d270999e9c73108dd4e435c33)), closes [#1095](https://github.com/rynfar/meridian/issues/1095)
* counter the proxy host's environment lines when a may-differ client declares no cwd ([72dbaab](https://github.com/rynfar/meridian/commit/72dbaab490bca8e8bd5f85ed1f228ecd3a014697))
* forward a turn Claude Code re-sends without streaming ([7137eb7](https://github.com/rynfar/meridian/commit/7137eb7164e6cf03449fe5435fc50683cdb5197b)), closes [#1098](https://github.com/rynfar/meridian/issues/1098)
* frame SDK fallback blocks and prove delivery ([4dc2213](https://github.com/rynfar/meridian/commit/4dc22136d343196bd6e9043d4e1e115f1475f199))
* make the Profiles page script parse so the page renders again ([7040f8e](https://github.com/rynfar/meridian/commit/7040f8e60ab2b8878edf987e30c86becde3ed70d))
* **openai:** keep a derived tool-loop continuation when its checkpoint is unsettled ([2ac19c6](https://github.com/rynfar/meridian/commit/2ac19c6a430b151a0a075aa9b4179398dbab97cd))
* **passthrough:** resume pi tool checkpoints across a trailing system reminder ([885791a](https://github.com/rynfar/meridian/commit/885791ab1deca73469870b70f81617e430778471))
* preserve in-flight turns across profile switches ([6ecfbaa](https://github.com/rynfar/meridian/commit/6ecfbaa7a76e5102995624a5a870c3839e45f70f))
* **proxy:** gate the synthesized-session marker on the internal-hop token ([5b975c0](https://github.com/rynfar/meridian/commit/5b975c0c1ef78169b5d08e3e18fd0bfe0d5f0cb5))
* **proxy:** replay a synthesized-key loser instead of serving its undo ([d7bcfaf](https://github.com/rynfar/meridian/commit/d7bcfaf064fb966236837c496144346cddc96133))
* recover CLI-rejected client tools at one-turn cap ([14a47c3](https://github.com/rynfar/meridian/commit/14a47c34e8fbba1dc014a523696949fb4b2c8264))
* recover self-aborts across durability guards ([116610d](https://github.com/rynfar/meridian/commit/116610d3516211d14ce1c887954f4c515aeb5545))
* render registered tool names in fresh passthrough replay ([3a36b6d](https://github.com/rynfar/meridian/commit/3a36b6d1f4edce7d88b90fbcfce683921872a68f))
* replay shortened client compaction summaries ([0f978df](https://github.com/rynfar/meridian/commit/0f978dfc90d1f319df7ca2bdca5de367de26b0b2))
* reset idle exit after completed model requests ([9dbb3b8](https://github.com/rynfar/meridian/commit/9dbb3b828cf7899c42276269c5618a74d1894900))
* retain tools for rejected-call continuations ([c6b0bc5](https://github.com/rynfar/meridian/commit/c6b0bc548f5ee404040cdac73d46a78468388310))
* stop the session GC lock timing out under ordinary load ([7d80913](https://github.com/rynfar/meridian/commit/7d8091381dab55bbb21eb9e03566eab7a206e610))
* suppress implicit SDK attachments in passthrough ([5dae08e](https://github.com/rynfar/meridian/commit/5dae08e4834b4ab3074d897381622be2e8c5a2ba))

## [1.75.0](https://github.com/rynfar/meridian/compare/meridian-v1.74.0...meridian-v1.75.0) (2026-09-22)


### Features

* support Claude Opus 5.5 ([#1102](https://github.com/rynfar/meridian/issues/1102)) ([b16da9c](https://github.com/rynfar/meridian/commit/b16da9cd5e0f07abb58916977b04b56ccd928dfb))

## [1.74.0](https://github.com/rynfar/meridian/compare/meridian-v1.73.0...meridian-v1.74.0) (2026-09-20)


### Features

* add subscription-backed Antigravity runtime and provider UI ([#1074](https://github.com/rynfar/meridian/issues/1074)) ([5f1bbf9](https://github.com/rynfar/meridian/commit/5f1bbf9810a9c75468542799141120e6829baa7c))

## [1.73.0](https://github.com/rynfar/meridian/compare/meridian-v1.72.0...meridian-v1.73.0) (2026-09-19)


### Features

* **auth:** log every property Anthropic returns during authentication ([#805](https://github.com/rynfar/meridian/issues/805), [#1083](https://github.com/rynfar/meridian/issues/1083)) ([944e797](https://github.com/rynfar/meridian/commit/944e79719f459d083f57607599d8b7f8d0ad038f))
* **cli:** create profile when profile login names an unknown one ([#1061](https://github.com/rynfar/meridian/issues/1061)) ([96a75ac](https://github.com/rynfar/meridian/commit/96a75ac5e7fcd83c80e66981fb37b1c6a30d245f))
* **cli:** print dashboard when port is already serving Meridian ([#1065](https://github.com/rynfar/meridian/issues/1065)) ([a80a15e](https://github.com/rynfar/meridian/commit/a80a15e227b5f292b177c1ef31d6af3d876009ac))
* **dashboard:** dim and sort spent accounts on dashboard and desktop ([#776](https://github.com/rynfar/meridian/issues/776), [#777](https://github.com/rynfar/meridian/issues/777), [#1077](https://github.com/rynfar/meridian/issues/1077)) ([f1bb2d5](https://github.com/rynfar/meridian/commit/f1bb2d5f0a0bf90a51dca4fb8df639ec6d81888e))
* **dev:** MERIDIAN_CREDENTIALS_READONLY, for a second instance on shared credentials ([#1064](https://github.com/rynfar/meridian/issues/1064)) ([b7b820e](https://github.com/rynfar/meridian/commit/b7b820e9d5f42f1bff7693aa7b2cf8347a51024b))
* **health:** /livez and /readyz liveness and readiness probes ([#1072](https://github.com/rynfar/meridian/issues/1072)) ([0d3d30c](https://github.com/rynfar/meridian/commit/0d3d30c24a9090db3b8db769a732f59ec824d78d))
* **profiles:** follow mode with active profile and roster adoption ([#782](https://github.com/rynfar/meridian/issues/782), [#806](https://github.com/rynfar/meridian/issues/806), [#1085](https://github.com/rynfar/meridian/issues/1085)) ([dacc1b1](https://github.com/rynfar/meridian/commit/dacc1b1bbcf6b6d5c7b51f77a67e56a5f6a70af7))
* **profiles:** rename profile with alias redirect and desktop parity ([#841](https://github.com/rynfar/meridian/issues/841), [#1079](https://github.com/rynfar/meridian/issues/1079)) ([fe9c69d](https://github.com/rynfar/meridian/commit/fe9c69d1e514fadd65e8fcbaf157b0336927d63f))
* **profiles:** reorder profile pool by drag or keyboard with desktop parity ([#775](https://github.com/rynfar/meridian/issues/775), [#1078](https://github.com/rynfar/meridian/issues/1078)) ([2268eef](https://github.com/rynfar/meridian/commit/2268eef0532dec04aa734aee73a4a1b3e43d8192))
* **profiles:** say what plan an account is on, and how much usage it buys ([#803](https://github.com/rynfar/meridian/issues/803)) ([ce68af8](https://github.com/rynfar/meridian/commit/ce68af8f8785087afaac054258e9d1eda2122185))
* **profiles:** show the organization an account belongs to, and its details on hover ([#822](https://github.com/rynfar/meridian/issues/822), [#1082](https://github.com/rynfar/meridian/issues/1082)) ([7651b3e](https://github.com/rynfar/meridian/commit/7651b3ea8bfb2f7b57bc0d93720a60dfb785acf0))
* **proxy:** support OpenCode V2 beta-19271 and document beta host policy ([#1060](https://github.com/rynfar/meridian/issues/1060)) ([303ce0d](https://github.com/rynfar/meridian/commit/303ce0d02137b6f703d7a036743257facf56ff1c))
* **routing:** say when an account is refusing, and route around it ([#1075](https://github.com/rynfar/meridian/issues/1075)) ([a5596f2](https://github.com/rynfar/meridian/commit/a5596f25003beb8608f82f7bb4e485308ec146b3))
* **settings:** overhaul settings layout with routing first, harness tabs, and telemetry storage ([#778](https://github.com/rynfar/meridian/issues/778), [#779](https://github.com/rynfar/meridian/issues/779), [#849](https://github.com/rynfar/meridian/issues/849), [#1080](https://github.com/rynfar/meridian/issues/1080)) ([1ff2c67](https://github.com/rynfar/meridian/commit/1ff2c678b8206d2e4fa4d8df7aebb5ef3e9e3259))
* **telemetry:** show route chain, refusal load, and retention in dashboard and desktop ([#1076](https://github.com/rynfar/meridian/issues/1076)) ([cfe1303](https://github.com/rynfar/meridian/commit/cfe13038fa147acdc9585ca9b054522e6179a99f))
* **usage:** keep last good usage reading and mark cached facts ([#1071](https://github.com/rynfar/meridian/issues/1071)) ([46c1056](https://github.com/rynfar/meridian/commit/46c105631c46b9f6b78abde2b199008fd55b291b))


### Bug Fixes

* **claude-code:** allow concurrent turn admission for headless sessions ([#1043](https://github.com/rynfar/meridian/issues/1043)) ([#1056](https://github.com/rynfar/meridian/issues/1056)) ([189c12e](https://github.com/rynfar/meridian/commit/189c12eca5b428c6d15f30caf5f8ea82c1ac9a0b))
* **config:** make MERIDIAN_CONFIG_DIR relocate the directory, not one file in it ([#1066](https://github.com/rynfar/meridian/issues/1066)) ([c07cefd](https://github.com/rynfar/meridian/commit/c07cefd4226ec3cbd1ccde5dd3176978c10b3ebd))
* **e2e:** guard against proxy teardown stragglers in opencode v2 package gate ([#1028](https://github.com/rynfar/meridian/issues/1028)) ([#1059](https://github.com/rynfar/meridian/issues/1059)) ([fc12d2c](https://github.com/rynfar/meridian/commit/fc12d2cea1cca61004f6321d109e5e87763ac154))
* **errors:** recognize 'your extra usage' billing refusal phrasing ([#1054](https://github.com/rynfar/meridian/issues/1054)) ([4a00fca](https://github.com/rynfar/meridian/commit/4a00fca5f5af73431bbf6fd3c8c995c4552994bd))
* **openai:** resume a session-keyed chat completions conversation instead of packing its history ([75d0c50](https://github.com/rynfar/meridian/commit/75d0c5072774bd33ba992a14ce923ecfec4d6430))
* **passthrough:** accept pi 0.85+ effort system messages in continuation validation ([#1057](https://github.com/rynfar/meridian/issues/1057)) ([b973679](https://github.com/rynfar/meridian/commit/b9736798c55f066ee8a41a8cc7af60e80914ed39))
* **passthrough:** suppress scratchpad via prompt note instead of SESSION_KIND=bg ([#1049](https://github.com/rynfar/meridian/issues/1049)) ([f432f0a](https://github.com/rynfar/meridian/commit/f432f0afc6078e722cbbd8cc91314676550bf172))
* **profiles:** persist and backfill account plan at headless login and refresh ([#1070](https://github.com/rynfar/meridian/issues/1070)) ([85f87f7](https://github.com/rynfar/meridian/commit/85f87f740d5a2e54c2c6c87b200d160d69654f74))
* **profiles:** verify stored credential token and surface sign-in required in desktop ([#1069](https://github.com/rynfar/meridian/issues/1069)) ([1cfd980](https://github.com/rynfar/meridian/commit/1cfd98054ff885b9bd1b07aae301961ffd97b662))
* **session:** recognize structured Environment CWD and strip reminder noise ([#1052](https://github.com/rynfar/meridian/issues/1052)) ([54859ed](https://github.com/rynfar/meridian/commit/54859ed4800cd7c18bcc86ce61ad38fabf8f971a))

## [1.72.0](https://github.com/rynfar/meridian/compare/meridian-v1.71.1...meridian-v1.72.0) (2026-09-18)


### Features

* add optional macOS desktop manager ([#1046](https://github.com/rynfar/meridian/issues/1046)) ([4ab8cfc](https://github.com/rynfar/meridian/commit/4ab8cfc0a8973252920463e12bd1b7649b9ea9ff))


### Bug Fixes

* collect Windows sessions with the actual Node executor ([#1044](https://github.com/rynfar/meridian/issues/1044)) ([4c9ebbb](https://github.com/rynfar/meridian/commit/4c9ebbb672cb378339c5f7e888d68dd425034fdb))
* **session:** take the bookkeeping off the request path ([#1036](https://github.com/rynfar/meridian/issues/1036)) ([596a0d8](https://github.com/rynfar/meridian/commit/596a0d8363a88302e52f33841286e22d1c6177fc))

## [1.71.1](https://github.com/rynfar/meridian/compare/meridian-v1.71.0...meridian-v1.71.1) (2026-09-12)


### Bug Fixes

* **opencode:** admit a plugin-less client's concurrent turns instead of refusing them ([#1031](https://github.com/rynfar/meridian/issues/1031)) ([2e118a9](https://github.com/rynfar/meridian/commit/2e118a92ba69e17b92637ee47e1c76f211cd25bd))

## [1.71.0](https://github.com/rynfar/meridian/compare/meridian-v1.70.0...meridian-v1.71.0) (2026-09-11)


### Features

* **proxy:** classify abort causes in sdk_termination diagnostics ([#1022](https://github.com/rynfar/meridian/issues/1022)) ([0fd5940](https://github.com/rynfar/meridian/commit/0fd59403cc5de30a3336a77f3ebcdb3d5a34dacc))
* **proxy:** recover capped passthrough turns with streamed-uncaptured tools ([#1025](https://github.com/rynfar/meridian/issues/1025)) ([d8516be](https://github.com/rynfar/meridian/commit/d8516bea3f4f3b8ac8f9227c49239a83bdf2689e))


### Bug Fixes

* **opencode:** seed the V2 model catalog so a cold start accepts a variant ([#1018](https://github.com/rynfar/meridian/issues/1018)) ([52b581b](https://github.com/rynfar/meridian/commit/52b581b6562111b4b1bc8e05d51c961b34c378f8))

## [1.70.0](https://github.com/rynfar/meridian/compare/meridian-v1.69.0...meridian-v1.70.0) (2026-09-10)


### Features

* add Polytoken harness adapter ([#1010](https://github.com/rynfar/meridian/issues/1010)) ([3db622f](https://github.com/rynfar/meridian/commit/3db622fa90fb261fe431916fbbd624a4fc55d1d5))
* discover Meridian models in OpenCode V2 ([#1004](https://github.com/rynfar/meridian/issues/1004)) ([7028c69](https://github.com/rynfar/meridian/commit/7028c6979dca77e3d65c46c8b66cb1b421b942b8))


### Bug Fixes

* **errors:** classify a disabled subscription entitlement as billing ([#1012](https://github.com/rynfar/meridian/issues/1012)) ([c3dc227](https://github.com/rynfar/meridian/commit/c3dc22791d71baffa3e1f91d93a1b3e4d9d62c91))

## [1.69.0](https://github.com/rynfar/meridian/compare/meridian-v1.68.0...meridian-v1.69.0) (2026-09-09)


### Features

* **messages:** honour the client's max_tokens, behind a flag ([#982](https://github.com/rynfar/meridian/issues/982)) ([15529b1](https://github.com/rynfar/meridian/commit/15529b120b07aa8b493681986dd9b995f2294dbe))
* **session:** let an operator pin the host identity ([#987](https://github.com/rynfar/meridian/issues/987)) ([b5f73ae](https://github.com/rynfar/meridian/commit/b5f73aeda59e6ec52118491ef6fc5e8bd41eef35))
* **telemetry:** let MERIDIAN_QUIET suppress the startup banner ([#993](https://github.com/rynfar/meridian/issues/993)) ([0e773b5](https://github.com/rynfar/meridian/commit/0e773b56b4db4563f39cb05b18f221c964dbc977))


### Bug Fixes

* **codex:** keep auto-defer off for Codex requests ([#975](https://github.com/rynfar/meridian/issues/975)) ([dabd969](https://github.com/rynfar/meridian/commit/dabd969b9685677a613e3b518be0100f6ac90604))
* **errors:** classify the per-tier refusal that ends in prose ([#974](https://github.com/rynfar/meridian/issues/974)) ([94e88cf](https://github.com/rynfar/meridian/commit/94e88cf097ca32eb59005e7dd4007b810c1eca2f))
* **health:** refuse to serve, and say so, without a boot identity ([#985](https://github.com/rynfar/meridian/issues/985)) ([264cfc3](https://github.com/rynfar/meridian/commit/264cfc3aac4964e98685b0b84ec43fa7d625c43a))
* **lineage:** name the block edit in the mismatch diagnostic ([#981](https://github.com/rynfar/meridian/issues/981)) ([c3ea178](https://github.com/rynfar/meridian/commit/c3ea178b894f92a15da6b3625237230df4c47fc8))
* **passthrough:** arm the early-stop tracker on the adapter's own namespace ([#998](https://github.com/rynfar/meridian/issues/998)) ([0538a98](https://github.com/rynfar/meridian/commit/0538a98b7ab0ec4e44b13880e609c8f578b3b1ad))
* **passthrough:** give each adapter its own client-tool namespace ([#983](https://github.com/rynfar/meridian/issues/983)) ([99fc2d7](https://github.com/rynfar/meridian/commit/99fc2d7aea23dab18a4c79b2cc47d3cdb33b1a16))
* **passthrough:** keep a client tool named mcp__oc__* callable ([#969](https://github.com/rynfar/meridian/issues/969)) ([282cbb0](https://github.com/rynfar/meridian/commit/282cbb0bd314b935195dc40bc209acb07131dfe0))
* **passthrough:** keep the Claude Code tool-loop exemption behind a gateway ([#995](https://github.com/rynfar/meridian/issues/995)) ([7375351](https://github.com/rynfar/meridian/commit/7375351162e4166c85bb6469ddd2ab766283a4ef))
* **passthrough:** pin the auto-defer decision per session ([#991](https://github.com/rynfar/meridian/issues/991)) ([68c0eca](https://github.com/rynfar/meridian/commit/68c0eca60a99f1f44ce066607d2041c5a5410bf9))
* **responses:** carry Codex namespace and custom tools through to Claude ([#976](https://github.com/rynfar/meridian/issues/976)) ([907a00e](https://github.com/rynfar/meridian/commit/907a00ee80a076314965cad114628e8f529d537b))
* **responses:** keep a mid-conversation developer message out of the system prompt ([#978](https://github.com/rynfar/meridian/issues/978)) ([4a031b9](https://github.com/rynfar/meridian/commit/4a031b97ff8e5aecdef7d006490ef9df22569a1d))
* **responses:** key a Codex turn by its thread, not the parent's cache key ([#977](https://github.com/rynfar/meridian/issues/977)) ([03fe571](https://github.com/rynfar/meridian/commit/03fe5716526b206c934db9c9d32333634ce7daab))
* **session:** name the reason on every lineage divergence ([#994](https://github.com/rynfar/meridian/issues/994)) ([ac8bd6c](https://github.com/rynfar/meridian/commit/ac8bd6c2c0fc06aa56e0fdd24e4d70063c600669))
* **session:** say when a session fingerprint has degraded ([#992](https://github.com/rynfar/meridian/issues/992)) ([824bbbf](https://github.com/rynfar/meridian/commit/824bbbfa6805ba939057ca5321135adc306f9010))
* **setup:** ship a compiled OpenCode V1 plugin for Node-based hosts ([#988](https://github.com/rynfar/meridian/issues/988)) ([d075cc7](https://github.com/rynfar/meridian/commit/d075cc7c896cff934e9a9d0d5e327e63b57a4968))

## [1.68.0](https://github.com/rynfar/meridian/compare/meridian-v1.67.0...meridian-v1.68.0) (2026-09-05)


### Features

* **openai:** support structured output via response_format ([#930](https://github.com/rynfar/meridian/issues/930)) ([db9546c](https://github.com/rynfar/meridian/commit/db9546c908d4fa86cf2af0577da5c9703a9374f7))


### Bug Fixes

* classify CLI model incompatibility without false client errors ([3ce6a57](https://github.com/rynfar/meridian/commit/3ce6a57d6e2b3508342a216c7bba8e8af5158b6e))
* finish Claude Code reminder validation ([82164d2](https://github.com/rynfar/meridian/commit/82164d22ad8ad6fc9e76a7110eadfb61f55117cf))
* isolate concurrent Pi replays and committed tool caches ([04d1c93](https://github.com/rynfar/meridian/commit/04d1c93bf757b31c7cf48600812270005ce5bacf))
* preserve account attribution and SDK billing failover ([#961](https://github.com/rynfar/meridian/issues/961)) ([1ae1810](https://github.com/rynfar/meridian/commit/1ae1810dc2a24250c4a3f4d21546b03e56b9b388)), closes [#829](https://github.com/rynfar/meridian/issues/829)
* preserve client context across proxy workdirs ([#959](https://github.com/rynfar/meridian/issues/959)) ([288cc10](https://github.com/rynfar/meridian/commit/288cc105c8adecac12f340cbd33eb4ea14a58748))
* preserve fresh-request admission after passive retirement ([235c4ac](https://github.com/rynfar/meridian/commit/235c4ac23eb4089a7ce344004c15a4ab436a0102))
* preserve replay tool history and protect transcript publication ([6e2d24c](https://github.com/rynfar/meridian/commit/6e2d24ce47af8d595ca6eb854d029fadd896d199))
* preserve safe appended context and deliver resume deltas atomically ([9d28328](https://github.com/rynfar/meridian/commit/9d2832885686b20f9a09326d2ff22afddf12a06c))
* recover capped passthrough turns without hiding empty answers ([9d22324](https://github.com/rynfar/meridian/commit/9d223244000e97100488785770d84405f1bda598))
* repair passthrough arguments without weakening tool schemas ([4c67144](https://github.com/rynfar/meridian/commit/4c671447a5b19e731b62e2cf5fefd33520850982))
* replay revised passthrough turns with faithful checkpoints ([879f2be](https://github.com/rynfar/meridian/commit/879f2be97a3e62246d3e761899948d258d1ee863))
* replay undo histories that exceed the rollback boundary ([#939](https://github.com/rynfar/meridian/issues/939)) ([4135922](https://github.com/rynfar/meridian/commit/41359222c5270dfec5dda74deacdbecebed1b70b))
* resume Claude Code reminders without losing history ([fb8f3a3](https://github.com/rynfar/meridian/commit/fb8f3a39c709196a7538075085e9606604e067d9))
* separate lineage hash domains and preserve result semantics ([5ba7c2b](https://github.com/rynfar/meridian/commit/5ba7c2b2bb7f3f7dc0adec3938ae7cb8ff618b79))
* stop repeated idle stalls across client retry policies ([#960](https://github.com/rynfar/meridian/issues/960)) ([6365ae0](https://github.com/rynfar/meridian/commit/6365ae0ed5445fbf6ea5c89055919570a7c76406))
* support validated OpenCode beta plugin packages ([#958](https://github.com/rynfar/meridian/issues/958)) ([cc179fa](https://github.com/rynfar/meridian/commit/cc179faf96df1adcae5d9ef0493c72c198867229))
* update vulnerable URI and HTTP dependencies ([cc4f761](https://github.com/rynfar/meridian/commit/cc4f76178d6d1af63788fc9937aeaef386147173))

## [1.67.0](https://github.com/rynfar/meridian/compare/meridian-v1.66.0...meridian-v1.67.0) (2026-09-04)


### Features

* **models:** add Claude Fable 5.1 ([#928](https://github.com/rynfar/meridian/issues/928)) ([6c85fcd](https://github.com/rynfar/meridian/commit/6c85fcd5de695b2d670146b8d3458000b7f8eedb))


### Bug Fixes

* **errors:** classify an oversized prompt as a 400, not a retryable 500 ([#919](https://github.com/rynfar/meridian/issues/919)) ([1ea97d0](https://github.com/rynfar/meridian/commit/1ea97d0122fdd106e9c1bf5c771efdb6d8a30f01))
* **errors:** classify the credits-era per-tier limit refusal ([#929](https://github.com/rynfar/meridian/issues/929)) ([85d18d9](https://github.com/rynfar/meridian/commit/85d18d9c78d017f1ffe9e06efc75e19e5dd8982c))
* **nix:** repair nix build, broken on Darwin since 1.62.7 ([#916](https://github.com/rynfar/meridian/issues/916)) ([3ff4c0a](https://github.com/rynfar/meridian/commit/3ff4c0a583c780ec7109a2567325e5be7e02be2e))

## [1.66.0](https://github.com/rynfar/meridian/compare/meridian-v1.65.2...meridian-v1.66.0) (2026-08-31)


### Features

* cancel RLM subagent trees when the parent request aborts ([ad55c22](https://github.com/rynfar/meridian/commit/ad55c22b5e79ac963dec6a695eb05e9d56178c83)), closes [#902](https://github.com/rynfar/meridian/issues/902)
* emit Retry-After and scope [1m] rate-limit benching per session ([49e04d1](https://github.com/rynfar/meridian/commit/49e04d131a6b168986cef53b99780ef624a092ff))


### Bug Fixes

* **openai:** profile-aware model catalog, SSE keepalives, cached-token usage ([#914](https://github.com/rynfar/meridian/issues/914)) ([a167bc1](https://github.com/rynfar/meridian/commit/a167bc1992b883787e33ae37b28fa9ecae8fe0f0))

## [1.65.2](https://github.com/rynfar/meridian/compare/meridian-v1.65.1...meridian-v1.65.2) (2026-08-31)


### Bug Fixes

* **errors:** classify org spend-limit refusals as rate limits ([#908](https://github.com/rynfar/meridian/issues/908)) ([0fc79a7](https://github.com/rynfar/meridian/commit/0fc79a733539693d35773718315c55dc486b1361))

## [1.65.1](https://github.com/rynfar/meridian/compare/meridian-v1.65.0...meridian-v1.65.1) (2026-08-31)


### Bug Fixes

* **docker:** initialize machine identity in runtime image ([#903](https://github.com/rynfar/meridian/issues/903)) ([3f18494](https://github.com/rynfar/meridian/commit/3f18494db4267ff6cafe285529645b33c924b9a4))

## [1.65.0](https://github.com/rynfar/meridian/compare/meridian-v1.64.0...meridian-v1.65.0) (2026-08-29)


### Features

* **routing:** add durable next-user-turn priority failback ([#897](https://github.com/rynfar/meridian/issues/897)) ([2e51fdb](https://github.com/rynfar/meridian/commit/2e51fdb8e17eed5ff0e26ed0f926de449fe8106e))


### Bug Fixes

* **errors:** classify exhausted usage credits ([#890](https://github.com/rynfar/meridian/issues/890)) ([099741d](https://github.com/rynfar/meridian/commit/099741dd7a341daa767b08e20649456c51675b62))

## [1.64.0](https://github.com/rynfar/meridian/compare/meridian-v1.63.0...meridian-v1.64.0) (2026-08-27)


### Features

* add OpenCode V2 beta compatibility ([#880](https://github.com/rynfar/meridian/issues/880)) ([40a69c7](https://github.com/rynfar/meridian/commit/40a69c7ede68bc69a589575b599c520cb8dfa212))

## [1.63.0](https://github.com/rynfar/meridian/compare/meridian-v1.62.7...meridian-v1.63.0) (2026-08-27)


### Features

* report build provenance and available updates on /health ([#866](https://github.com/rynfar/meridian/issues/866)) ([992f81c](https://github.com/rynfar/meridian/commit/992f81cfed4b17894f09068718705fbd5a937000))


### Bug Fixes

* **passthrough:** make durable resume crash safe ([#879](https://github.com/rynfar/meridian/issues/879)) ([2ccc48a](https://github.com/rynfar/meridian/commit/2ccc48a5d75514b490420b2c6a735a5983107f7e)), closes [#877](https://github.com/rynfar/meridian/issues/877) [#827](https://github.com/rynfar/meridian/issues/827) [#828](https://github.com/rynfar/meridian/issues/828)

## [1.62.7](https://github.com/rynfar/meridian/compare/meridian-v1.62.6...meridian-v1.62.7) (2026-08-20)


### Bug Fixes

* bench [1m] per profile after a rate limit instead of flapping back ([#863](https://github.com/rynfar/meridian/issues/863)) ([0daa380](https://github.com/rynfar/meridian/commit/0daa3803fdca90488c2ae2fa4e0b0a0625d882fe))
* bound the per-session passthrough tool caches ([#864](https://github.com/rynfar/meridian/issues/864)) ([96bda14](https://github.com/rynfar/meridian/commit/96bda147294971349a5378b53635f618d347ec19))
* preserve the passthrough checkpoint when the SDK stops at its turn cap ([#853](https://github.com/rynfar/meridian/issues/853)) ([e599aaf](https://github.com/rynfar/meridian/commit/e599aafc348047e29dbf88dd87c5d504e9ccab4a))


### Performance

* stop billing the passthrough digest turn by capping maxTurns at 1 ([#860](https://github.com/rynfar/meridian/issues/860)) ([2c5b577](https://github.com/rynfar/meridian/commit/2c5b5776bdfe5e68530f9bb1f747393559d75967))

## [1.62.6](https://github.com/rynfar/meridian/compare/meridian-v1.62.5...meridian-v1.62.6) (2026-08-19)


### Bug Fixes

* give OpenCode's internal agents their own session key ([#848](https://github.com/rynfar/meridian/issues/848)) ([7ce5345](https://github.com/rynfar/meridian/commit/7ce5345912b61307e3f734b4ee7538cb327597eb))

## [1.62.5](https://github.com/rynfar/meridian/compare/meridian-v1.62.4...meridian-v1.62.5) (2026-08-17)


### Bug Fixes

* route native subagents to base model tiers ([#839](https://github.com/rynfar/meridian/issues/839)) ([91aeaf5](https://github.com/rynfar/meridian/commit/91aeaf56d6d220a4cd01fc0bfebe5dfd486e7b90))

## [1.62.4](https://github.com/rynfar/meridian/compare/meridian-v1.62.3...meridian-v1.62.4) (2026-08-17)


### Bug Fixes

* preserve passthrough session cache lineage ([#837](https://github.com/rynfar/meridian/issues/837)) ([a8a3d11](https://github.com/rynfar/meridian/commit/a8a3d11c50868a157cd1997a3b0f3b7d913fb0cc))

## [1.62.3](https://github.com/rynfar/meridian/compare/meridian-v1.62.2...meridian-v1.62.3) (2026-08-17)


### Bug Fixes

* **concurrency:** follow env changes for the shared SDK semaphore budget ([e40ff28](https://github.com/rynfar/meridian/commit/e40ff2853732b2853bfc28bbf85064fda0f9959f))

## [1.62.2](https://github.com/rynfar/meridian/compare/meridian-v1.62.1...meridian-v1.62.2) (2026-08-17)


### Bug Fixes

* advertise 1M context on Team and Enterprise plans ([#830](https://github.com/rynfar/meridian/issues/830)) ([4103b6f](https://github.com/rynfar/meridian/commit/4103b6f98e0680609a5276d993558ac110a90c44))
* coordinate SDK/session concurrency and add graceful shutdown ([#825](https://github.com/rynfar/meridian/issues/825)) ([83b2f5c](https://github.com/rynfar/meridian/commit/83b2f5c8f5b087eb9bd43bc2cb04a768435057cf))
* **routing:** bench a weekly-capped profile until the weekly reset ([#815](https://github.com/rynfar/meridian/issues/815)) ([db72d9a](https://github.com/rynfar/meridian/commit/db72d9a5ca70567242eab1aaa1ab6579d96933e6))

## [1.62.1](https://github.com/rynfar/meridian/compare/meridian-v1.62.0...meridian-v1.62.1) (2026-08-15)


### Bug Fixes

* **concurrency:** stop internal dispatch hops from taking a second queue slot ([#813](https://github.com/rynfar/meridian/issues/813)) ([32ccab8](https://github.com/rynfar/meridian/commit/32ccab8a33ab2535cad529a1cf430187cb87caf2))
* **passthrough:** stop announcing a truncated turn as a clean finish ([#801](https://github.com/rynfar/meridian/issues/801)) ([7c83f2b](https://github.com/rynfar/meridian/commit/7c83f2b10ff5c8dc4ed62ca96f12c1985570329d))
* **plugins:** derive the known-adapter list from the registry ([#814](https://github.com/rynfar/meridian/issues/814)) ([226232d](https://github.com/rynfar/meridian/commit/226232d573b060c5a19f6eac38286e7f0bdd6137))
* **session:** retry a refused resume before abandoning the session ([#811](https://github.com/rynfar/meridian/issues/811)) ([cb6fe0c](https://github.com/rynfar/meridian/commit/cb6fe0c6bff5188ab7e089d8bd481a62d0f719c0))

## [1.62.0](https://github.com/rynfar/meridian/compare/meridian-v1.61.0...meridian-v1.62.0) (2026-08-15)


### Features

* **adapters:** add Prime Agent adapter ([#808](https://github.com/rynfar/meridian/issues/808)) ([377a79b](https://github.com/rynfar/meridian/commit/377a79bd305fccf57ce15a2d0c84893b3c8115c9))


### Bug Fixes

* **replay:** restore tool-call attribution for pi, bash, and code tools ([#802](https://github.com/rynfar/meridian/issues/802)) ([87e60f8](https://github.com/rynfar/meridian/commit/87e60f8d475dbc3a7b8fb90430c684f36cc03c77))
* **routing:** fail over when an account's subscription is refused ([#800](https://github.com/rynfar/meridian/issues/800)) ([1635f3e](https://github.com/rynfar/meridian/commit/1635f3e742eccfeb1a8f6e45f77d4e543f1469e3))
* **session:** say which message broke the lineage, not just how many matched ([#797](https://github.com/rynfar/meridian/issues/797)) ([87f78f8](https://github.com/rynfar/meridian/commit/87f78f8c4e1989c5afacbe532f3fc1aaaf7e888b))

## [1.61.0](https://github.com/rynfar/meridian/compare/meridian-v1.60.0...meridian-v1.61.0) (2026-08-11)


### Features

* Hermes Agent integration example plugin + docs ([#762](https://github.com/rynfar/meridian/issues/762)) ([8b789e4](https://github.com/rynfar/meridian/commit/8b789e4e491c31ec79737cb18dd9c79666496f20))


### Bug Fixes

* **errors:** recognize the CLI's other limit wordings ([#788](https://github.com/rynfar/meridian/issues/788)) ([697a618](https://github.com/rynfar/meridian/commit/697a61881dc85bffc237be57f0d2cd5c08ac5a98))
* keep Jcode chat sessions cache-affine ([#784](https://github.com/rynfar/meridian/issues/784)) ([3bdc7d0](https://github.com/rynfar/meridian/commit/3bdc7d0f973610246771b683b9960ab44a662641))
* **passthrough:** never leave a passthrough continuation unanswered ([#793](https://github.com/rynfar/meridian/issues/793)) ([2852159](https://github.com/rynfar/meridian/commit/28521591060c368a0fc1ce48f7ecd90da675a5f3))
* **quota:** back off OAuth usage rate limits ([#785](https://github.com/rynfar/meridian/issues/785)) ([128d87d](https://github.com/rynfar/meridian/commit/128d87df0502ffca947a85b114d022638e7db764))
* **quota:** distinguish a rate-limited usage fetch from a missing token ([#786](https://github.com/rynfar/meridian/issues/786)) ([d82da9f](https://github.com/rynfar/meridian/commit/d82da9fbf9ec008278f3b257d33496f8df0ca679))
* **usage:** report why a usage fetch failed instead of calling every failure no_token ([#789](https://github.com/rynfar/meridian/issues/789)) ([7c8d2b4](https://github.com/rynfar/meridian/commit/7c8d2b414edf46b670f99f08c341b4c2b889e580))

## [1.60.0](https://github.com/rynfar/meridian/compare/meridian-v1.59.0...meridian-v1.60.0) (2026-08-04)

> ### ⚠️ Behaviour change: claude.ai connectors are now off by default
>
> If your claude.ai account has connectors attached (Drive, Gmail, Calendar),
> they previously loaded for any adapter **not** in passthrough mode. As of
> 1.60.0 they require an explicit opt-in at `/settings` → **claude.ai
> Connectors**.
>
> **Affected:** `cherry`, `droid`, and any deployment running
> `MERIDIAN_PASSTHROUGH=0`.
> **Not affected:** `opencode` and other passthrough-default adapters —
> connectors were already disabled for them.
>
> Nothing errors when this bites. The model simply no longer has the tool and
> answers as though the data were unavailable, so a lost capability is easy to
> misread as the model being unhelpful. See
> [claude.ai connectors](https://github.com/rynfar/meridian/blob/main/docs/configuration.md#claudeai-connectors).

### Features

* gate claude.ai connectors behind an opt-in flag ([#759](https://github.com/rynfar/meridian/issues/759)) ([370c286](https://github.com/rynfar/meridian/commit/370c286cbfbaa2e31dafa2a8222bd344944a4766))


### Bug Fixes

* don't treat transport metadata as a system instruction ([#758](https://github.com/rynfar/meridian/issues/758)) ([59931d0](https://github.com/rynfar/meridian/commit/59931d0e09e2c1f51a33064bfa433cc2db785583))

## [1.59.0](https://github.com/rynfar/meridian/compare/meridian-v1.58.3...meridian-v1.59.0) (2026-08-04)


### Features

* add webFetchPreflight toggle, scoped to the adapter it affects ([#752](https://github.com/rynfar/meridian/issues/752)) ([e2aa19f](https://github.com/rynfar/meridian/commit/e2aa19ff77f7695dffaf959e4fc7da3da1b73a9b)), closes [#748](https://github.com/rynfar/meridian/issues/748)
* quiet the subprocess's non-essential outbound traffic ([#757](https://github.com/rynfar/meridian/issues/757)) ([63a5301](https://github.com/rynfar/meridian/commit/63a530151da0909dba061ff6d6c61c13b53e2d90))

## [1.58.3](https://github.com/rynfar/meridian/compare/meridian-v1.58.2...meridian-v1.58.3) (2026-08-03)


### Bug Fixes

* **cwd:** use the client's directory as the SDK cwd when it exists locally ([#746](https://github.com/rynfar/meridian/issues/746)) ([f16e2a6](https://github.com/rynfar/meridian/commit/f16e2a6846be834cdddceb1756713ccc27f91d35)), closes [#744](https://github.com/rynfar/meridian/issues/744)
* **passthrough:** defer early stop while a tool_use block is still streaming ([#745](https://github.com/rynfar/meridian/issues/745)) ([46e55dc](https://github.com/rynfar/meridian/commit/46e55dce5234e858710459c94462c4add371f87d)), closes [#742](https://github.com/rynfar/meridian/issues/742)
* **pi:** read the session identity OMP carries in metadata.user_id ([#747](https://github.com/rynfar/meridian/issues/747)) ([e41019b](https://github.com/rynfar/meridian/commit/e41019bd4c5a16625cd5d2105529c68915395f57)), closes [#734](https://github.com/rynfar/meridian/issues/734)
* register claude-code transforms so tool calls pass through ([#743](https://github.com/rynfar/meridian/issues/743)) ([94ba52f](https://github.com/rynfar/meridian/commit/94ba52fb388728b7f36250ece0391e00a7316493))
* **sanitize:** stop a self-closing tag swallowing text up to the next paired tag ([#736](https://github.com/rynfar/meridian/issues/736)) ([0f20bfd](https://github.com/rynfar/meridian/commit/0f20bfdfc0075546fd9933250b46cb525acb4f1a)), closes [#722](https://github.com/rynfar/meridian/issues/722)
* **sanitize:** strip Meridian's own markers from assistant content on replay ([#738](https://github.com/rynfar/meridian/issues/738)) ([f19cf48](https://github.com/rynfar/meridian/commit/f19cf4834e9252cc27e0487dbce9dbc0a8ad754c)), closes [#724](https://github.com/rynfar/meridian/issues/724)

## [1.58.2](https://github.com/rynfar/meridian/compare/meridian-v1.58.1...meridian-v1.58.2) (2026-07-30)


### Bug Fixes

* **adapters:** stop x-session-affinity misrouting Crush to the OpenCode adapter ([#733](https://github.com/rynfar/meridian/issues/733)) ([1878ef8](https://github.com/rynfar/meridian/commit/1878ef86aedac17b88b6d342b4dffa1cc112e2cd))
* **errors:** target the extended-context hint at the tier that failed ([#730](https://github.com/rynfar/meridian/issues/730)) ([a453f66](https://github.com/rynfar/meridian/commit/a453f669aabfb260c6f666fcc9975dd0be653b26)), closes [#716](https://github.com/rynfar/meridian/issues/716)
* **routing:** normalize SDK reset timestamps to epoch milliseconds ([#727](https://github.com/rynfar/meridian/issues/727)) ([0660815](https://github.com/rynfar/meridian/commit/06608151e99cb9198cb14fadca359e7b9835d63c)), closes [#708](https://github.com/rynfar/meridian/issues/708)
* **routing:** skip OAuth usage refinement for non-claude-max profiles ([#729](https://github.com/rynfar/meridian/issues/729)) ([8610d20](https://github.com/rynfar/meridian/commit/8610d20865d18749e9a8ddec9ef03fa047100004)), closes [#699](https://github.com/rynfar/meridian/issues/699)
* **session:** ignore thinking blocks in the lineage hash ([#731](https://github.com/rynfar/meridian/issues/731)) ([5c419bd](https://github.com/rynfar/meridian/commit/5c419bd19c20187f865dec9c26105f7a52d1f32d)), closes [#710](https://github.com/rynfar/meridian/issues/710)

## [1.58.1](https://github.com/rynfar/meridian/compare/meridian-v1.58.0...meridian-v1.58.1) (2026-07-29)


### Bug Fixes

* **query:** correct the preset's false gitStatus provenance claim ([#726](https://github.com/rynfar/meridian/issues/726)) ([8ce601b](https://github.com/rynfar/meridian/commit/8ce601babef481a4d168367cb14cb6586f3d4824)), closes [#694](https://github.com/rynfar/meridian/issues/694)
* **sanitize:** make &lt;thinking&gt; stripping opt-in ([#721](https://github.com/rynfar/meridian/issues/721)) ([15f6eb5](https://github.com/rynfar/meridian/commit/15f6eb5c10689d28e136be8e947b86decd3797ff))

## [1.58.0](https://github.com/rynfar/meridian/compare/meridian-v1.57.1...meridian-v1.58.0) (2026-07-29)


### Features

* **health:** report how long the login has left ([007882b](https://github.com/rynfar/meridian/commit/007882b96a962f78e7d55db0f9e75636c3cf39a8))
* **health:** report how long the login has left ([22d0c81](https://github.com/rynfar/meridian/commit/22d0c818c988778298670e21ddc26a8a3a4d324d))
* **models:** add per-tier 1M context overrides for fable and opus ([#714](https://github.com/rynfar/meridian/issues/714)) ([2c92b37](https://github.com/rynfar/meridian/commit/2c92b379fbc09f9afc3c9118f062425b30e67179))


### Bug Fixes

* **session:** reject compaction that resumes past the last message ([392e3c8](https://github.com/rynfar/meridian/commit/392e3c872756b219f12c0161cb191d3868fb94b8))
* **session:** reject compaction that resumes past the last message ([8c30899](https://github.com/rynfar/meridian/commit/8c3089956f852eb15ca7ceca37f5c9af164173b4))


### Performance

* **health:** cache the refresh-token expiry read ([b33f2be](https://github.com/rynfar/meridian/commit/b33f2beb3491bee1c6f91af6aac6a96b4484d6e2))

## [1.57.1](https://github.com/rynfar/meridian/compare/meridian-v1.57.0...meridian-v1.57.1) (2026-07-28)


### Bug Fixes

* give keyless conversations priority-pool affinity ([#704](https://github.com/rynfar/meridian/issues/704)) ([fcec079](https://github.com/rynfar/meridian/commit/fcec079e2f519de7dd65f553941835a765cf3aac))
* make postinstall script Windows-portable ([ac8244b](https://github.com/rynfar/meridian/commit/ac8244bdf642618070917511363cd659bdc2a6f0))
* make postinstall script Windows-portable ([379e0c9](https://github.com/rynfar/meridian/commit/379e0c9d118c063452715f805a0d65e8c641b3e5))
* replay stale session histories safely + lineage safety harness ([#705](https://github.com/rynfar/meridian/issues/705)) ([9aa8aff](https://github.com/rynfar/meridian/commit/9aa8affb07ce5c4e051a496efc5379eb9be0b456))
* **responses:** harden typeless-item handling against malformed input ([3c94acd](https://github.com/rynfar/meridian/commit/3c94acd40a6b82e4d68010da4ee892e2b145184b))
* **responses:** treat input items without a type as messages ([013f85d](https://github.com/rynfar/meridian/commit/013f85d48a30a5b396601eba24c9dc87a04739ca))
* **responses:** treat input items without a type as messages ([c8a37d0](https://github.com/rynfar/meridian/commit/c8a37d01437679bc66e433801fcd5d7785b57782))
* scope rate-limit store per profile so priority cooldowns use the right account's reset ([#697](https://github.com/rynfar/meridian/issues/697)) ([1cd557c](https://github.com/rynfar/meridian/commit/1cd557c442025cf7ac003c0c79f05d0797dd47a6))
* **session:** bound modified-continuation resume so stale lineage replays fresh ([6b61e66](https://github.com/rynfar/meridian/commit/6b61e66ac2bce14364b435d5d9bc80e9bcaf88f5))
* **session:** bound modified-continuation resume so stale lineage replays fresh ([141eab5](https://github.com/rynfar/meridian/commit/141eab58009dbedb9a41ae904d61eec9e960c5d0)), closes [#689](https://github.com/rynfar/meridian/issues/689)
* **settings:** isolate tests from the developer's real settings file ([#703](https://github.com/rynfar/meridian/issues/703)) ([2a30a8c](https://github.com/rynfar/meridian/commit/2a30a8c3d6b1eb4b854c85785d2c46d1d73b9bd4))
* surface claude-code postinstall output instead of silencing it ([301cc5c](https://github.com/rynfar/meridian/commit/301cc5ca91dec9efd95049a7b830cd950f6f0289))

## [1.57.0](https://github.com/rynfar/meridian/compare/meridian-v1.56.1...meridian-v1.57.0) (2026-07-24)


### Features

* add Claude Opus 5 to the model list, make it the canonical opus ([f0c885c](https://github.com/rynfar/meridian/commit/f0c885c53ec027eafb8f70bf5d68889971f464c7))
* add Claude Opus 5 to the model list, make it the canonical opus ([87cfcda](https://github.com/rynfar/meridian/commit/87cfcdadf24c0e64ef08e2ee81fc5d8debc2bfea))
* image input and incomplete status for Responses API (/v1/responses) ([37fb773](https://github.com/rynfar/meridian/commit/37fb773744196d72d0c153f0cf693461572617ce))
* support image input and incomplete status in Responses API ([92745e0](https://github.com/rynfar/meridian/commit/92745e0cee278bfc70f5bc698e2aa5d50fdae85d))

## [1.56.1](https://github.com/rynfar/meridian/compare/meridian-v1.56.0...meridian-v1.56.1) (2026-07-23)


### Bug Fixes

* **ui:** restore the visual pace bar on account cards ([#681](https://github.com/rynfar/meridian/issues/681)) ([e7117de](https://github.com/rynfar/meridian/commit/e7117de55263d156f8c4f36c1ca182fb0b552ab4))

## [1.56.0](https://github.com/rynfar/meridian/compare/meridian-v1.55.1...meridian-v1.56.0) (2026-07-23)


### Features

* attribute active-profile switches in logs ([#679](https://github.com/rynfar/meridian/issues/679)) ([77c01e4](https://github.com/rynfar/meridian/commit/77c01e4bea047a53f1301dbd4f0b1d4cbe5d5626))
* priority profile routing — ordered account pool with per-request failover (opt-in) ([#680](https://github.com/rynfar/meridian/issues/680)) ([5fb735b](https://github.com/rynfar/meridian/commit/5fb735b05f3963a46edae7183d11142ade44842e))
* **ui:** per-account weekly pace on home; remove the telemetry Usage tab ([#678](https://github.com/rynfar/meridian/issues/678)) ([526ecbd](https://github.com/rynfar/meridian/commit/526ecbdd4fc0562e8f7a7fb3bb6df3c60361590b))


### Bug Fixes

* serve bounded-stale OAuth usage on transient fetch failures ([#677](https://github.com/rynfar/meridian/issues/677)) ([ca1cc56](https://github.com/rynfar/meridian/commit/ca1cc56363098b37ab6c9cf1e1937de1042f78df))
* **ui:** error color belongs to the errors detail, not the request total ([#674](https://github.com/rynfar/meridian/issues/674)) ([1642955](https://github.com/rynfar/meridian/commit/16429551bdb68ae00ee922ebe8baf0adc2c9cefa))

## [1.55.1](https://github.com/rynfar/meridian/compare/meridian-v1.55.0...meridian-v1.55.1) (2026-07-23)


### Bug Fixes

* never rename a subagent_type that is already a registered agent ([#672](https://github.com/rynfar/meridian/issues/672)) ([c72f91f](https://github.com/rynfar/meridian/commit/c72f91f723c50b0bd7a90e1351f72558f3b3a6a2)), closes [#671](https://github.com/rynfar/meridian/issues/671)

## [1.55.0](https://github.com/rynfar/meridian/compare/meridian-v1.54.0...meridian-v1.55.0) (2026-07-21)


### Features

* **codex:** resume SDK sessions across turns via prompt_cache_key ([#655](https://github.com/rynfar/meridian/issues/655)) ([#665](https://github.com/rynfar/meridian/issues/665)) ([84cbdc5](https://github.com/rynfar/meridian/commit/84cbdc5e06bbff2bf588b5d0075378590d560337))
* install plugins in Docker via MERIDIAN_PLUGINS ([dd6e8d3](https://github.com/rynfar/meridian/commit/dd6e8d39753abf9abddae7f48d5f306bf0829cff))
* install plugins in Docker via MERIDIAN_PLUGINS ([#668](https://github.com/rynfar/meridian/issues/668) + fix-ups) ([9dcb3d3](https://github.com/rynfar/meridian/commit/9dcb3d337114f9dd803e994cdb4827fd74fe5e0c))


### Bug Fixes

* **docker:** anchor the plugin install root, harden failure paths ([9ce7dd9](https://github.com/rynfar/meridian/commit/9ce7dd9ba56d67e458f1e6d1af97d9e1d7af7717))
* explicit session keys override the fork/subagent independence guard ([#669](https://github.com/rynfar/meridian/issues/669)) ([b46e08e](https://github.com/rynfar/meridian/commit/b46e08ed5358c6738e73362fd483524b6b1ef7b7))

## [1.54.0](https://github.com/rynfar/meridian/compare/meridian-v1.53.0...meridian-v1.54.0) (2026-07-19)


### Features

* Claude Design MCP proxy (/v1/design/*) with dedicated OAuth flow ([e1547c3](https://github.com/rynfar/meridian/commit/e1547c3625b486bfcd1864c848babc3098719f28))
* Claude Design MCP proxy (/v1/design/*) with dedicated OAuth flow ([#543](https://github.com/rynfar/meridian/issues/543)) ([1963c94](https://github.com/rynfar/meridian/commit/1963c94669eaa7821d7f449b195b638c653dfd67))


### Bug Fixes

* **mcp:** stop shell-interpolating grep tool input, treat exit 1 as no matches ([05513c4](https://github.com/rynfar/meridian/commit/05513c451725ce75865dfeae4f1dc1b756e17119))

## [1.53.0](https://github.com/rynfar/meridian/compare/meridian-v1.52.0...meridian-v1.53.0) (2026-07-19)


### Features

* **nix:** package plugins as a meridianPlugins set ([#635](https://github.com/rynfar/meridian/issues/635) by [@connor-grady](https://github.com/connor-grady)) ([f8a6077](https://github.com/rynfar/meridian/commit/f8a60770f45aae577a3957de2b07c8a4fab1d58f))
* **nix:** package plugins as legacyPackages.meridianPlugins ([e961d33](https://github.com/rynfar/meridian/commit/e961d3398ade055f81ff588ec3bd92ead5d76522))
* OpenAI Responses API (/v1/responses) for Codex CLI ([#475](https://github.com/rynfar/meridian/issues/475)) ([#654](https://github.com/rynfar/meridian/issues/654)) ([01baa0f](https://github.com/rynfar/meridian/commit/01baa0f4d83738fa5c302149d0e05780f2d47f2b))


### Bug Fixes

* **ci:** plugin-input bumps go through a PR, not a direct push to main ([27faabb](https://github.com/rynfar/meridian/commit/27faabb36664c967897a612d88078dfd42535e41))
* **nix:** make the wrapper's claude-code path a default, not an override ([ea30016](https://github.com/rynfar/meridian/commit/ea30016a3fe0c8ac9548b92feb896720214f645d))
* **plugin:** rebuild agent-mode map on config reload ([#659](https://github.com/rynfar/meridian/issues/659)) ([32b5ae6](https://github.com/rynfar/meridian/commit/32b5ae63cb707f2ed0d6cf788a5ee2bacf9c8ffa))
* **plugin:** resolve agent mode for string agents (OpenCode &gt;= 1.17) ([#657](https://github.com/rynfar/meridian/issues/657)) ([967a8af](https://github.com/rynfar/meridian/commit/967a8af6efe9857c34b83267a1c79d98a36ee470))

## [1.52.0](https://github.com/rynfar/meridian/compare/meridian-v1.51.0...meridian-v1.52.0) (2026-07-17)


### Features

* add Sonnet 5 to the model list, make it the canonical sonnet ([#631](https://github.com/rynfar/meridian/issues/631)) ([#644](https://github.com/rynfar/meridian/issues/644)) ([b1cde57](https://github.com/rynfar/meridian/commit/b1cde574e78b39de7118f356d302da974c99e7ae))
* **cli:** read MERIDIAN_PLUGIN_DIR and MERIDIAN_PLUGIN_CONFIG env vars ([59743bd](https://github.com/rynfar/meridian/commit/59743bdf586ede60e08642df1e505f2bf157fcbf))
* env-configurable plugin loading + home-manager plugin settings ([#623](https://github.com/rynfar/meridian/issues/623) by [@connor-grady](https://github.com/connor-grady)) ([b40bfba](https://github.com/rynfar/meridian/commit/b40bfba577b8a5a777f30e1b5f33cde554e05e1b))
* **nix:** add pluginConfig and pluginDir home-manager settings ([5cb1821](https://github.com/rynfar/meridian/commit/5cb18211634acd32d1efef38c24d1813791966e1))


### Bug Fixes

* decouple SDK settings from settingSources so memory:false works with claudeMd off ([#634](https://github.com/rynfar/meridian/issues/634)) ([#645](https://github.com/rynfar/meridian/issues/645)) ([379bd6b](https://github.com/rynfar/meridian/commit/379bd6bfa62f96ce1a6f02416aa15f6de421fbd8))
* frame fresh-session replays in a context-only envelope ([#619](https://github.com/rynfar/meridian/issues/619)) ([#646](https://github.com/rynfar/meridian/issues/646)) ([ce1f954](https://github.com/rynfar/meridian/commit/ce1f9543a94222c08fbfc548c2889f737ebf6b94))
* hold non-stream denies until turn end — parallel calls survive both modes ([#592](https://github.com/rynfar/meridian/issues/592)) ([#647](https://github.com/rynfar/meridian/issues/647)) ([0d50467](https://github.com/rynfar/meridian/commit/0d50467e4c05e9b127b0f6ba8883f3d01625b2b9))
* **nix:** only export MERIDIAN_PLUGIN_CONFIG when plugins are configured ([f241032](https://github.com/rynfar/meridian/commit/f241032fa25929b899ac4d1819302bbd5c297062))
* retry busy-session resume refusals instead of failing deterministically ([#630](https://github.com/rynfar/meridian/issues/630)) ([#643](https://github.com/rynfar/meridian/issues/643)) ([81b589c](https://github.com/rynfar/meridian/commit/81b589c654d7f640e308a079ab45aececf7ae884))

## [1.51.0](https://github.com/rynfar/meridian/compare/meridian-v1.50.0...meridian-v1.51.0) (2026-07-17)


### Features

* **telemetry:** cost estimation cards with configurable model pricing ([afd3eda](https://github.com/rynfar/meridian/commit/afd3eda8a00c575c96e8cca1e7c47302edcacab7))
* **telemetry:** per-profile usage indicators on the landing page ([#637](https://github.com/rynfar/meridian/issues/637)) ([4642813](https://github.com/rynfar/meridian/commit/4642813a2920e8d7dc193cb62382ee7c755abb55))
* **telemetry:** redesign the landing page around per-account value ([#639](https://github.com/rynfar/meridian/issues/639)) ([7c39072](https://github.com/rynfar/meridian/commit/7c3907274edf630a67d066e20f50a2e04b612a19))
* **telemetry:** usage-value batch — cost estimation ([#629](https://github.com/rynfar/meridian/issues/629)) + model-scoped quotas ([#624](https://github.com/rynfar/meridian/issues/624)) ([c04898b](https://github.com/rynfar/meridian/commit/c04898b279cbf23316fd8f40f19356a4705b0789))
* **ui:** design system, site header, switchable account cards + full README audit ([#640](https://github.com/rynfar/meridian/issues/640)) ([70f526a](https://github.com/rynfar/meridian/commit/70f526a3fe753b9a9fb6c95bb136550da3db060e))


### Bug Fixes

* expose model-scoped usage limits ([546d86c](https://github.com/rynfar/meridian/commit/546d86cb09c4f90a946cf2decdd7a8e416578c0a))
* **telemetry:** harden the cost-estimation batch ([6571bf1](https://github.com/rynfar/meridian/commit/6571bf1b1f43c6bcc4ba42015adf5abdfaf5a506))

## [1.50.0](https://github.com/rynfar/meridian/compare/meridian-v1.49.1...meridian-v1.50.0) (2026-07-16)


### Features

* **telemetry:** envelope-integrity tripwires for wire-contract violations ([#632](https://github.com/rynfar/meridian/issues/632)) ([4f8db58](https://github.com/rynfar/meridian/commit/4f8db589e1be65e0c83476e6c9926bebbf84c135))


### Bug Fixes

* **passthrough:** hold denies until generation completes ([#552](https://github.com/rynfar/meridian/issues/552) streaming red reads) ([#625](https://github.com/rynfar/meridian/issues/625)) ([df48e3b](https://github.com/rynfar/meridian/commit/df48e3b9f0a374ee4e30665ee10add17da77e98e))
* **passthrough:** suppress the SDK subprocess's scratchpad advertisement ([#627](https://github.com/rynfar/meridian/issues/627)) ([#628](https://github.com/rynfar/meridian/issues/628)) ([18d6b24](https://github.com/rynfar/meridian/commit/18d6b24da8c12a649df852027427d679fcc89fcb))

## [1.49.1](https://github.com/rynfar/meridian/compare/meridian-v1.49.0...meridian-v1.49.1) (2026-07-14)


### Bug Fixes

* **passthrough:** capture parallel same-tool calls instead of dropping them ([#620](https://github.com/rynfar/meridian/issues/620)) ([f732658](https://github.com/rynfar/meridian/commit/f7326582a3ecf5c79ca9cdcc509bd39c3d88b406))
* **passthrough:** strip hook-dropped tool calls from the client response ([#622](https://github.com/rynfar/meridian/issues/622)) ([141bee0](https://github.com/rynfar/meridian/commit/141bee01270d07e09667aea0c3b7a0770b849aff))

## [1.49.0](https://github.com/rynfar/meridian/compare/meridian-v1.48.1...meridian-v1.49.0) (2026-07-13)


### Features

* **adapters:** named adapter instances with per-instance config ([#616](https://github.com/rynfar/meridian/issues/616)) ([fcc1d3e](https://github.com/rynfar/meridian/commit/fcc1d3ebb54d12f64c880956e4e3ee1692cc730e)), closes [#476](https://github.com/rynfar/meridian/issues/476)
* **profiles:** sticky session-to-profile routing via rendezvous hashing ([#615](https://github.com/rynfar/meridian/issues/615)) ([873a53b](https://github.com/rynfar/meridian/commit/873a53b5d96cff5db9ed7bded3971fc71417ba57)), closes [#383](https://github.com/rynfar/meridian/issues/383)


### Bug Fixes

* **nix:** patch vendored ELF binaries so claude.exe runs on NixOS ([#612](https://github.com/rynfar/meridian/issues/612)) ([ef899f4](https://github.com/rynfar/meridian/commit/ef899f44461f50166e81b2b4bb73c9d17949c931))
* **replay:** stop rendering Human:/Assistant: transcript lines in prompts ([#618](https://github.com/rynfar/meridian/issues/618)) ([1e1228c](https://github.com/rynfar/meridian/commit/1e1228c46f55129a89b1fc3a32a152ae12d143e9))

## [1.48.1](https://github.com/rynfar/meridian/compare/meridian-v1.48.0...meridian-v1.48.1) (2026-07-13)


### Bug Fixes

* **replay:** preserve edit content and agency in fresh-replay history ([#610](https://github.com/rynfar/meridian/issues/610)) ([33760c4](https://github.com/rynfar/meridian/commit/33760c4c054d4b8acbadffdc8e04a400cc71ea65))

## [1.48.0](https://github.com/rynfar/meridian/compare/meridian-v1.47.0...meridian-v1.48.0) (2026-07-13)


### Features

* **adapters:** add Cherry Studio adapter with built-in web search ([#481](https://github.com/rynfar/meridian/issues/481)) ([#608](https://github.com/rynfar/meridian/issues/608)) ([32667c8](https://github.com/rynfar/meridian/commit/32667c804fecadc7d811e27f672454591735e920))


### Bug Fixes

* **ci:** read Docker release version from package.json ([#605](https://github.com/rynfar/meridian/issues/605)) ([3fa2d71](https://github.com/rynfar/meridian/commit/3fa2d716cea26ec9fc66cfcf266865374be95f9f))
* **tools:** fail fast on native Anthropic server tools (web_search/web_fetch) ([#607](https://github.com/rynfar/meridian/issues/607)) ([920a318](https://github.com/rynfar/meridian/commit/920a318b76bd73fecb74eaad7eeb7f44bc20bf59))


### Performance

* **passthrough:** eliminate the billed digest turn after tool capture ([#609](https://github.com/rynfar/meridian/issues/609)) ([741f645](https://github.com/rynfar/meridian/commit/741f6456ce55ff458e4b9c58afa62a6a50220c02))

## [1.47.0](https://github.com/rynfar/meridian/compare/meridian-v1.46.0...meridian-v1.47.0) (2026-07-13)


### Features

* **dashboard:** add Usage tab with session, weekly, and weekly-pace ([#604](https://github.com/rynfar/meridian/issues/604)) ([e0853af](https://github.com/rynfar/meridian/commit/e0853af63cc5a5cd82bc85ba93ef98e362808497))


### Bug Fixes

* **ci:** derive Docker semver from tag_name, not the empty version output ([#601](https://github.com/rynfar/meridian/issues/601)) ([144a7ce](https://github.com/rynfar/meridian/commit/144a7ce4623fb9ff838039d875b749aa72f0eb86))

## [1.46.0](https://github.com/rynfar/meridian/compare/meridian-v1.45.4...meridian-v1.46.0) (2026-07-13)


### Features

* **models:** route Claude Mythos 5 (claude-mythos-*) through the fable tier ([a42a5cf](https://github.com/rynfar/meridian/commit/a42a5cfcc672e01bbb4e28d7f6042ce4d3f4e156))
* **models:** route Claude Mythos 5 (claude-mythos-*) through the fable tier ([c218527](https://github.com/rynfar/meridian/commit/c218527e4a91e4b65a3cfc12e813f1f51ffcd205))


### Bug Fixes

* give deferred passthrough sessions a turn for ToolSearch discovery ([#598](https://github.com/rynfar/meridian/issues/598)) ([b1e4681](https://github.com/rynfar/meridian/commit/b1e4681adbab4c93e875bb655fba7991a7881c9a))

## [1.45.4](https://github.com/rynfar/meridian/compare/meridian-v1.45.3...meridian-v1.45.4) (2026-07-12)


### Bug Fixes

* attribute replayed tool results to the calls that produced them ([#590](https://github.com/rynfar/meridian/issues/590)) ([99a2ab1](https://github.com/rynfar/meridian/commit/99a2ab1a8172535eb5bbbd32492248801919a3b0))
* close dangling content blocks before recovery frames (red aborted tool calls) ([#591](https://github.com/rynfar/meridian/issues/591)) ([d0a5bf3](https://github.com/rynfar/meridian/commit/d0a5bf324ea4ccc0f2edebd9a477cc4681ab9d14))
* consolidate mid-history multimodal onto the final user turn ([#588](https://github.com/rynfar/meridian/issues/588)) ([fdea2be](https://github.com/rynfar/meridian/commit/fdea2be1be7d9d157f94778b02779d5220cfc73b))
* resume Claude Code sessions after tool results ([dba529c](https://github.com/rynfar/meridian/commit/dba529cd464eb773714d572ef34c27c9ac994f31))
* resume Claude Code sessions after tool results ([468dd08](https://github.com/rynfar/meridian/commit/468dd0842f7474928855881293559af830536f89))

## [1.45.3](https://github.com/rynfar/meridian/compare/meridian-v1.45.2...meridian-v1.45.3) (2026-07-10)


### Bug Fixes

* apply opencode transforms to the openai adapter ([#587](https://github.com/rynfar/meridian/issues/587)) ([465cd2d](https://github.com/rynfar/meridian/commit/465cd2d32e285581e0823e68b8793683a1013950))
* clamp token-refresh timer delay to the 32-bit max (Node 26 overflow loop) ([#583](https://github.com/rynfar/meridian/issues/583)) ([7ea7c6f](https://github.com/rynfar/meridian/commit/7ea7c6feacda44bc6029033807100e2e9394a47c))
* populate capabilities on /v1/models so clients allow image input ([#585](https://github.com/rynfar/meridian/issues/585)) ([31b6042](https://github.com/rynfar/meridian/commit/31b604271666d9a8f39dc211563c1919f1519c6b))
* require a meaningful baseline before flagging a context spike ([#586](https://github.com/rynfar/meridian/issues/586)) ([b469aeb](https://github.com/rynfar/meridian/commit/b469aeb88f5758918ad3c581d81de961690dc7df))
* stop bash redirect heuristic emitting non-path false positives ([#581](https://github.com/rynfar/meridian/issues/581)) ([b3706b6](https://github.com/rynfar/meridian/commit/b3706b6cb921c73132b420a2b2a2a801e8995d40))
* strip SDK-only context_management from forwarded stream events ([#584](https://github.com/rynfar/meridian/issues/584)) ([76086ca](https://github.com/rynfar/meridian/commit/76086ca4d94b7df26605d5eebad08e9050e42e84))

## [1.45.2](https://github.com/rynfar/meridian/compare/meridian-v1.45.1...meridian-v1.45.2) (2026-07-10)


### Bug Fixes

* forward token usage on OpenAI-format streaming responses ([6c9f04a](https://github.com/rynfar/meridian/commit/6c9f04acbe221a554bb32e8e64ebe3eeb3831f58))
* **passthrough:** truthful deny reasons for dropped tool calls ([#580](https://github.com/rynfar/meridian/issues/580)) ([661276d](https://github.com/rynfar/meridian/commit/661276d75d8181f5a7da9e2588c28c8058b011db)), closes [#552](https://github.com/rynfar/meridian/issues/552)

## [1.45.1](https://github.com/rynfar/meridian/compare/meridian-v1.45.0...meridian-v1.45.1) (2026-07-10)


### Bug Fixes

* forward explicit sonnet/haiku model requests via ANTHROPIC_DEFAULT_*_MODEL overrides ([0b6215a](https://github.com/rynfar/meridian/commit/0b6215a2500e20bebbd6616c418082d1f14543d1))
* forward sonnet/haiku model requests via ANTHROPIC_DEFAULT_*_MODEL overrides ([49d2798](https://github.com/rynfar/meridian/commit/49d2798a0ca803db1c9772cfd1bed31cf61acb26))
* **passthrough:** abort nested SDK session once single-step capture completes ([#575](https://github.com/rynfar/meridian/issues/575)) ([b6e9cfe](https://github.com/rynfar/meridian/commit/b6e9cfe0e70af7292f9fa78855ed24ee4573cedb)), closes [#570](https://github.com/rynfar/meridian/issues/570)
* **passthrough:** correct single-step semantics for client-driven tool loops ([#571](https://github.com/rynfar/meridian/issues/571)) ([35b6b92](https://github.com/rynfar/meridian/commit/35b6b927b348b7ac952b9cf19590565ecf866bb3))
* **passthrough:** exempt SDK-internal StructuredOutput tool from deny hook ([#577](https://github.com/rynfar/meridian/issues/577)) ([8edba2e](https://github.com/rynfar/meridian/commit/8edba2e72f30110e548487a18dc8f1b1b096d3c5)), closes [#576](https://github.com/rynfar/meridian/issues/576)
* propagate client request cancellation ([#574](https://github.com/rynfar/meridian/issues/574)) ([06c4dca](https://github.com/rynfar/meridian/commit/06c4dcac02a462822d1d9a4f8908d004601825e1))
* remove MultiEdit from BLOCKED_BUILTIN_TOOLS ([8d14403](https://github.com/rynfar/meridian/commit/8d144034ae9c05362113a4ddd715f610ce9a36dc))
* remove MultiEdit from BLOCKED_BUILTIN_TOOLS ([f3ea852](https://github.com/rynfar/meridian/commit/f3ea852e9d7429f3ec7fb112f3d7c42169296dfa))
* support native structured output ([#573](https://github.com/rynfar/meridian/issues/573)) ([8773ac2](https://github.com/rynfar/meridian/commit/8773ac2b413e8cfdef2f10fbcd8314c0a2437420))

## [1.45.0](https://github.com/rynfar/meridian/compare/meridian-v1.44.1...meridian-v1.45.0) (2026-07-01)


### Features

* add MERIDIAN_1M_CONTEXT_SUPPORT toggle to disable 1M auto-selection ([#555](https://github.com/rynfar/meridian/issues/555)) ([82bb517](https://github.com/rynfar/meridian/commit/82bb5179fee3979439af00a75c92a75a80ce7d87))
* **models:** add Claude Fable 5 (claude-fable-5) support ([#561](https://github.com/rynfar/meridian/issues/561)) ([8d48272](https://github.com/rynfar/meridian/commit/8d482726f7aa0c470a09754d690fff6cc55201c1))


### Bug Fixes

* **thinking:** drop effort when the thinking beta is stripped ([#559](https://github.com/rynfar/meridian/issues/559)) ([e2eb805](https://github.com/rynfar/meridian/commit/e2eb80520ca9caff82be921a6fc409444cbbac24))
* **thinking:** honor explicit "disabled" setting over client requests ([#562](https://github.com/rynfar/meridian/issues/562)) ([45e08a9](https://github.com/rynfar/meridian/commit/45e08a919cb442bde2aff57547bc14b3a421a466))

## [1.44.1](https://github.com/rynfar/meridian/compare/meridian-v1.44.0...meridian-v1.44.1) (2026-06-25)


### Bug Fixes

* implement passthrough for the pi adapter ([#544](https://github.com/rynfar/meridian/issues/544)) ([dc1bf2f](https://github.com/rynfar/meridian/commit/dc1bf2f2384c39fef98d63b051119b457149032f))

## [1.44.0](https://github.com/rynfar/meridian/compare/meridian-v1.43.0...meridian-v1.44.0) (2026-06-16)


### Features

* **effort:** accept reasoning_effort end-to-end (OpenAI translation + validation) ([#536](https://github.com/rynfar/meridian/issues/536)) ([bf38f2b](https://github.com/rynfar/meridian/commit/bf38f2bfdf6e2005b0367b337272151b8f531110))
* **profiles:** add headless OAuth code flow ([#504](https://github.com/rynfar/meridian/issues/504)) ([28f6a01](https://github.com/rynfar/meridian/commit/28f6a01c153de03cf7c3737a26daf9ab38f1cb65))


### Bug Fixes

* **docker:** match meridian-v* release tags for image builds ([#507](https://github.com/rynfar/meridian/issues/507)) ([186b268](https://github.com/rynfar/meridian/commit/186b2684a66711389af1fd6bdab92969f0ed1b29))
* **logging:** gate [PROXY] operational stderr behind config.silent ([#537](https://github.com/rynfar/meridian/issues/537)) ([e69a8db](https://github.com/rynfar/meridian/commit/e69a8db71c04c8e3b0ab8249835619df413d5d85))
* **openai:** don't inject claude_code preset on /v1/chat/completions ([#533](https://github.com/rynfar/meridian/issues/533)) ([1e8ddd3](https://github.com/rynfar/meridian/commit/1e8ddd3e59ea7e2ac54b837f4ed3e71cabe250e0))
* **profiles:** refresh selected profile credentials ([#500](https://github.com/rynfar/meridian/issues/500)) ([c389ac1](https://github.com/rynfar/meridian/commit/c389ac1f679e475f8c7e7036bf7f74a6a874d12e))
* **server:** install uncaughtException/unhandledRejection handlers for library consumers ([#505](https://github.com/rynfar/meridian/issues/505)) ([8b77143](https://github.com/rynfar/meridian/commit/8b77143f8f0762d92da2c5a4adec23ee4415c11d))
* **setup:** never overwrite opencode.json; merge non-destructively (closes [#519](https://github.com/rynfar/meridian/issues/519)) ([#538](https://github.com/rynfar/meridian/issues/538)) ([8c5ad3e](https://github.com/rynfar/meridian/commit/8c5ad3e057c08e732cd8078f575455d6d0600cfb))
* **tokenRefresh:** silence scheduled refresh log ([#518](https://github.com/rynfar/meridian/issues/518)) ([da722a3](https://github.com/rynfar/meridian/commit/da722a397ff5b39e946bf5012b924323fb199c1e))
* Windows build + partial-overlap export dedup ([#510](https://github.com/rynfar/meridian/issues/510)) ([619a582](https://github.com/rynfar/meridian/commit/619a582db221fd425f16afb0fd5536e58a302a36))

## [1.43.0](https://github.com/rynfar/meridian/compare/meridian-v1.42.1...meridian-v1.43.0) (2026-05-29)


### Features

* support Claude Opus 4.8 ([#521](https://github.com/rynfar/meridian/issues/521)) ([236781d](https://github.com/rynfar/meridian/commit/236781de81aa1a303e9e766c5c1a69207db3571f))


### Bug Fixes

* **proxy:** support explicit opus 4.6 and 4.7 pins ([#497](https://github.com/rynfar/meridian/issues/497)) ([597a304](https://github.com/rynfar/meridian/commit/597a3042cbb7435297cab9960c3dccade3e6bd6f))

## [1.42.1](https://github.com/rynfar/meridian/compare/meridian-v1.42.0...meridian-v1.42.1) (2026-05-06)


### Bug Fixes

* **auth-status:** route claude auth status/login through resolver, not PATH ([#478](https://github.com/rynfar/meridian/issues/478)) ([#492](https://github.com/rynfar/meridian/issues/492)) ([5ca8212](https://github.com/rynfar/meridian/commit/5ca82120d3e5114dcc8fce926ee156d9a3380ca0))
* **passthrough:** strip SDK tool catalog and CLAUDE.md from upstream payload ([#490](https://github.com/rynfar/meridian/issues/490)) ([b279fee](https://github.com/rynfar/meridian/commit/b279feed06c8ba035256370c0ccefc712522130d))

## [1.42.0](https://github.com/rynfar/meridian/compare/meridian-v1.41.1...meridian-v1.42.0) (2026-05-06)


### Features

* **diagnostics:** surface resolved Claude executable + source in /health and startup log ([#485](https://github.com/rynfar/meridian/issues/485)) ([c875cb4](https://github.com/rynfar/meridian/commit/c875cb49008641e252f968e8cb4e27a360dd369b))
* register OAuth token as profile (closes [#446](https://github.com/rynfar/meridian/issues/446)) ([e2c9b81](https://github.com/rynfar/meridian/commit/e2c9b8181d62fcacc9ec740a606af66e719aa781))
* **tokenRefresh:** background scheduler keeps refresh chain warm ([becf7f7](https://github.com/rynfar/meridian/commit/becf7f7cebc8fa8dafc631fc4e15e48b2f2af5e9))
* **tokenRefresh:** make scheduler activity visible in default logs ([59270c2](https://github.com/rynfar/meridian/commit/59270c21a4c2fcd878a88c2b2a59ecef98d24b89))
* **tokenRefresh:** proactive ensureFreshToken before SDK call ([0b82dfc](https://github.com/rynfar/meridian/commit/0b82dfca47e93aef34bff3d24c6ff313bfe69bb4))


### Bug Fixes

* **errors:** broaden isExpiredTokenError to catch generic 401s ([91e1bb3](https://github.com/rynfar/meridian/commit/91e1bb3964ea369a514ed0aa9f6ae76b6c9ffd95))
* **plugins:** convert Windows paths to file:// URLs for ESM import ([554d70c](https://github.com/rynfar/meridian/commit/554d70cf1ab0359137816a590d7aa5d5608a8812))
* **plugins:** gate pathToFileURL on win32 + add loader to windows-smoke CI ([150a456](https://github.com/rynfar/meridian/commit/150a4568a33753af1f1aabe6918bbcf6ceaa16ed))
* **profiles:** clean oauth-token isolation dir on profile remove ([39dd273](https://github.com/rynfar/meridian/commit/39dd2730b3ea6a4bbb0a8d486e0e9df4aa176aef))
* **profiles:** isolate oauth-token profile from host ~/.claude ([d400c55](https://github.com/rynfar/meridian/commit/d400c5525aaeee7834e0db6bfddfd48b82d6343a))
* **proxy:** fall back to process.cwd() when SDK cwd doesn't exist ([#381](https://github.com/rynfar/meridian/issues/381)) ([#473](https://github.com/rynfar/meridian/issues/473)) ([232f727](https://github.com/rynfar/meridian/commit/232f727d5dfb3d28fc5c7bfeabb4344292fb9878))
* **proxy:** forward auth headers on /v1/chat/completions internal hop ([#470](https://github.com/rynfar/meridian/issues/470)) ([6567639](https://github.com/rynfar/meridian/commit/65676394198cb1fc47b9b30704a872ee1cc57031)), closes [#415](https://github.com/rynfar/meridian/issues/415)
* **query:** preserve CLAUDE_CONFIG_DIR for oauth-token profiles under sharedMemory ([274dbf1](https://github.com/rynfar/meridian/commit/274dbf18653882e6761ee1fa6676827274c16e3c))
* **security:** require auth on /settings/api/* and /settings (closes [#477](https://github.com/rynfar/meridian/issues/477)) ([#486](https://github.com/rynfar/meridian/issues/486)) ([5db6341](https://github.com/rynfar/meridian/commit/5db63417ef0e14e63c57f079ce92432f527d9a26))
* **tokenRefresh:** generation-track scheduler to kill orphan chains ([aac7c9a](https://github.com/rynfar/meridian/commit/aac7c9a0122410b3fa83487f38a8f4810cb6ab86))

## [1.41.1](https://github.com/rynfar/meridian/compare/meridian-v1.41.0...meridian-v1.41.1) (2026-05-01)


### Bug Fixes

* **droid:** respect MERIDIAN_PASSTHROUGH env (closes [#440](https://github.com/rynfar/meridian/issues/440)) ([#461](https://github.com/rynfar/meridian/issues/461)) ([40b1ba8](https://github.com/rynfar/meridian/commit/40b1ba8b4c33854eba8c593325001d402491e5e4))
* **env:** strip CLAUDE_CODE_USE_POWERSHELL_TOOL from SDK env (closes [#441](https://github.com/rynfar/meridian/issues/441)) ([#468](https://github.com/rynfar/meridian/issues/468)) ([c113970](https://github.com/rynfar/meridian/commit/c113970c9a6d4406c3cf87bcff2204a4c6423836))
* **features:** respect codeSystemPrompt=false on passthrough (closes [#408](https://github.com/rynfar/meridian/issues/408)) ([#469](https://github.com/rynfar/meridian/issues/469)) ([2d0130c](https://github.com/rynfar/meridian/commit/2d0130c349ec1598b067c75adc35309bbc16fec5))
* **proxy:** reject empty messages array, defensive array allocation (closes [#450](https://github.com/rynfar/meridian/issues/450)) ([#466](https://github.com/rynfar/meridian/issues/466)) ([611e03c](https://github.com/rynfar/meridian/commit/611e03c4914bb6ae71f8cf7bca9adfd1f041f165))
* **proxy:** use SDK result.usage for non-stream output_tokens (closes [#449](https://github.com/rynfar/meridian/issues/449)) ([#465](https://github.com/rynfar/meridian/issues/465)) ([7a89322](https://github.com/rynfar/meridian/commit/7a893228e0ecf0e83f1aeac1758728e47b898fe8))
* **query:** strip CLAUDE_CONFIG_DIR for sharedMemory instead of setting (closes [#453](https://github.com/rynfar/meridian/issues/453)) ([#467](https://github.com/rynfar/meridian/issues/467)) ([95f61b0](https://github.com/rynfar/meridian/commit/95f61b031456304210853c41480a739ab357349e))
* **resolver:** Windows + broken-postinstall fallbacks (closes [#417](https://github.com/rynfar/meridian/issues/417), mitigates [#445](https://github.com/rynfar/meridian/issues/445)) ([#463](https://github.com/rynfar/meridian/issues/463)) ([8e088b0](https://github.com/rynfar/meridian/commit/8e088b07ad895898f3115bbf39584fbff286eeeb))
* **tokenRefresh:** write compact JSON for credentials (closes [#452](https://github.com/rynfar/meridian/issues/452)) ([#464](https://github.com/rynfar/meridian/issues/464)) ([22c9c41](https://github.com/rynfar/meridian/commit/22c9c41a3cde4f286f8a69f60d9099a5ae9ec65f))

## [1.41.0](https://github.com/rynfar/meridian/compare/meridian-v1.40.0...meridian-v1.41.0) (2026-05-01)


### Features

* **agentDefs:** fall back to input_schema enum for Task subagent extraction ([ae98e0a](https://github.com/rynfar/meridian/commit/ae98e0a01738d7b8f8f93b0ebe5f8c9d4e50179c))
* **agentDefs:** input_schema enum fallback for non-OpenCode Task tools (closes [#447](https://github.com/rynfar/meridian/issues/447)) ([189a3eb](https://github.com/rynfar/meridian/commit/189a3eb67329a278c35f3f4b616c00462f40c7da))
* **proxy:** continuous OAuth usage % via Anthropic's private /api/oauth/usage endpoint ([#439](https://github.com/rynfar/meridian/issues/439)) ([8442e11](https://github.com/rynfar/meridian/commit/8442e117a306f1d3d327dd56114ac4f37a088431))
* **proxy:** SDK termination diagnostics + max_turns recovery ([#454](https://github.com/rynfar/meridian/issues/454)) ([9dcd3f8](https://github.com/rynfar/meridian/commit/9dcd3f88cef6aadcdd7cf478cb2507f0e664efa5))
* **proxy:** tool calls + thinking in OpenAI translator (closes [#451](https://github.com/rynfar/meridian/issues/451)) ([a684343](https://github.com/rynfar/meridian/commit/a684343aa91ce2338fe078488e1de1655e79ef66))


### Bug Fixes

* **agentDefs:** clone definitions when registering case variants and aliases ([1b8633c](https://github.com/rynfar/meridian/commit/1b8633c3666ed05155df121ba18c7ef57788df9d))
* **agentDefs:** clone definitions when registering case variants and aliases (closes [#448](https://github.com/rynfar/meridian/issues/448)) ([8f236c4](https://github.com/rynfar/meridian/commit/8f236c43eeb91e53cf350052d86d3d1dc598e38a))
* **build:** add postbuild script to fix Bun bundler export artifacts ([31e31c3](https://github.com/rynfar/meridian/commit/31e31c3654c2d72017920c7eb56c825be12bdeaa))
* **build:** postbuild script for Bun bundler export artifacts (closes [#442](https://github.com/rynfar/meridian/issues/442)) ([6bc3735](https://github.com/rynfar/meridian/commit/6bc3735bf45e376ee5c16095bc16d20fda8ac22a))
* **docker:** install claude-code native binary in runtime stage ([81424ce](https://github.com/rynfar/meridian/commit/81424ce3d205922166899224f69ca38bfd4451b5))
* **docker:** install claude-code native binary in runtime stage (closes [#438](https://github.com/rynfar/meridian/issues/438)) ([485b5da](https://github.com/rynfar/meridian/commit/485b5daee68e1d6c5ad4b2506ce2be60be09aff3))
* **tools:** block additional Claude Code SDK built-in tools ([cefd828](https://github.com/rynfar/meridian/commit/cefd828295fe1f2036fcf93a4b27de9871d17e41))

## [1.40.0](https://github.com/rynfar/meridian/compare/meridian-v1.39.1...meridian-v1.40.0) (2026-04-26)


### Features

* **proxy:** expose Claude Max subscription quota via /v1/usage/quota ([#436](https://github.com/rynfar/meridian/issues/436)) ([6849537](https://github.com/rynfar/meridian/commit/68495376bcb24c946870d0dc6c91cc9ad25ae747))

## [1.39.1](https://github.com/rynfar/meridian/compare/meridian-v1.39.0...meridian-v1.39.1) (2026-04-26)


### Bug Fixes

* **detect:** MERIDIAN_DEFAULT_AGENT wins over claude-cli/* UA tiebreaker ([#433](https://github.com/rynfar/meridian/issues/433)) ([aa69984](https://github.com/rynfar/meridian/commit/aa69984b029a7b50ae906f40d44fa31b2391751f))

## [1.39.0](https://github.com/rynfar/meridian/compare/meridian-v1.38.0...meridian-v1.39.0) (2026-04-26)


### Features

* advisor tool support via SDK advisorModel option ([#413](https://github.com/rynfar/meridian/issues/413)) ([c179753](https://github.com/rynfar/meridian/commit/c179753f14d083eb06a436c58f605d8215552de9))
* Claude Code adapter with split SDK / client working directory ([a08b541](https://github.com/rynfar/meridian/commit/a08b541c482821f12e3004229debb23943a9f345))
* default agent types and fallback routing ([3a660e9](https://github.com/rynfar/meridian/commit/3a660e93089057301b04365b5d35a441b860155d))


### Bug Fixes

* align haiku model id with sonnet/opus short form ([#414](https://github.com/rynfar/meridian/issues/414)) ([47292f5](https://github.com/rynfar/meridian/commit/47292f589186abf22196193801787a5e7cb5f523))
* **models:** list claude-opus-4-7 in /v1/models ([#429](https://github.com/rynfar/meridian/issues/429)) ([b72bab8](https://github.com/rynfar/meridian/commit/b72bab87cf4f4b0e8e019a29eff1d168bfd5c7b0))
* **models:** pin SDK model aliases via ANTHROPIC_DEFAULT_*_MODEL env ([601ccd3](https://github.com/rynfar/meridian/commit/601ccd31b1a02d92e92b5897dbec2259198428b7))
* normalize context-usage to last iteration ([67a559f](https://github.com/rynfar/meridian/commit/67a559fd8ba39463398ed22f18c133d5bd82196b))
* normalize context-usage to last iteration ([0170adc](https://github.com/rynfar/meridian/commit/0170adcdfed101d94cbac4d8ed0e051f373bab07))
* normalize subagent_type in passthrough streaming and non-streaming ([41170e4](https://github.com/rynfar/meridian/commit/41170e4699c64660e7aa522da7b97d7c9ff6f386))
* normalize tool parameter names in passthrough mode ([1b92899](https://github.com/rynfar/meridian/commit/1b92899c54e3885bda76b5644b76f38650a891a2))
* **pi:** implement extractClientWorkingDirectory for defense in depth ([#428](https://github.com/rynfar/meridian/issues/428)) ([90fd26f](https://github.com/rynfar/meridian/commit/90fd26f22f8fbd37c24a34f6766606fab58a4808))
* **proxy:** allow 4 turns when passthrough has both resume and deferred tools ([6648603](https://github.com/rynfar/meridian/commit/66486039dd7b1594285ded96ce0feecdd0ba2e45))

## [1.38.0](https://github.com/rynfar/meridian/compare/meridian-v1.37.8...meridian-v1.38.0) (2026-04-21)


### Features

* plugin system (phase 1 adapter refactor + phase 2 plugin loading, UI, docs) ([#400](https://github.com/rynfar/meridian/issues/400)) ([08cdee8](https://github.com/rynfar/meridian/commit/08cdee8c09dfe737309ad320f2ed0e708fd74842))

## [1.37.8](https://github.com/rynfar/meridian/compare/meridian-v1.37.7...meridian-v1.37.8) (2026-04-19)


### Bug Fixes

* use documented releases_created output from release-please-action ([#398](https://github.com/rynfar/meridian/issues/398)) ([906ed6d](https://github.com/rynfar/meridian/commit/906ed6d8b957577b9adf9728004c989c55d01928))

## [1.37.7](https://github.com/rynfar/meridian/compare/meridian-v1.37.6...meridian-v1.37.7) (2026-04-19)


### Bug Fixes

* remove skip-labeling from release-please so releases auto-cut on merge ([#395](https://github.com/rynfar/meridian/issues/395)) ([3abf5e9](https://github.com/rynfar/meridian/commit/3abf5e933cb09a24a55fa5ea2342e971804106de))

## [1.37.6](https://github.com/rynfar/meridian/compare/meridian-v1.37.5...meridian-v1.37.6) (2026-04-19)


### Bug Fixes

* multimodal image handling for OpenAI chat completions and nested tool_result ([#392](https://github.com/rynfar/meridian/issues/392)) ([39f0f14](https://github.com/rynfar/meridian/commit/39f0f140d1894ff71edc39908430fb647ac435a2))

## [1.37.5](https://github.com/rynfar/meridian/compare/meridian-v1.37.4...meridian-v1.37.5) (2026-04-18)


### Bug Fixes

* pass include-component-in-tag on the release-please action input ([#374](https://github.com/rynfar/meridian/issues/374)) ([0d7e272](https://github.com/rynfar/meridian/commit/0d7e272403e3f79046a548b1617df18792017bd0))
* prevent cross-session context leakage via fingerprint cache for headerless OpenCode requests ([#382](https://github.com/rynfar/meridian/issues/382)) ([83b4bcc](https://github.com/rynfar/meridian/commit/83b4bcc9f46dc07228cb5c4d0566f7ce230db7d9))
* stop leaking tool_use/tool_result blocks as text into the prompt ([#386](https://github.com/rynfar/meridian/issues/386)) ([#388](https://github.com/rynfar/meridian/issues/388)) ([c3c48b5](https://github.com/rynfar/meridian/commit/c3c48b5886467844aa7e7e854405bca7231a7f17))

## [1.37.4](https://github.com/rynfar/meridian/compare/meridian-v1.37.3...meridian-v1.37.4) (2026-04-15)


### Bug Fixes

* cache passthrough MCP server per session to preserve prompt cache ([#367](https://github.com/rynfar/meridian/issues/367)) ([cb1a3b8](https://github.com/rynfar/meridian/commit/cb1a3b84c2ceea7adc3290998da82b68077a5301))
* preserve &lt;system-reminder&gt; content for non-Droid adapters ([#370](https://github.com/rynfar/meridian/issues/370)) ([d981414](https://github.com/rynfar/meridian/commit/d981414aeb1eba5f0ae5efc54a47c2e03be6ddb7))
* set include-component-in-tag so release-please finds prior tags ([#371](https://github.com/rynfar/meridian/issues/371)) ([a01c392](https://github.com/rynfar/meridian/commit/a01c392c7daea17ed84a07a63bb5f16e32001413))

## [1.37.3](https://github.com/rynfar/meridian/compare/meridian-v1.37.2...meridian-v1.37.3) (2026-04-14)


### Bug Fixes

* return empty object from PreToolUse hook for ToolSearch ([#362](https://github.com/rynfar/meridian/issues/362)) ([f246b8b](https://github.com/rynfar/meridian/commit/f246b8b78c4503481acbbc0f7a3e2affbfa3f35a))
* stop appending file change summaries for opencode (with regression guards) ([#363](https://github.com/rynfar/meridian/issues/363)) ([921d4f6](https://github.com/rynfar/meridian/commit/921d4f6a517f99a86d98148f1507a71325dd98e5))

## [1.37.2](https://github.com/rynfar/meridian/compare/meridian-v1.37.1...meridian-v1.37.2) (2026-04-13)


### Bug Fixes

* use component-specific output keys in release-please workflow ([#357](https://github.com/rynfar/meridian/issues/357)) ([a38adf1](https://github.com/rynfar/meridian/commit/a38adf17153239aace60a52fb2974a0afd804420))

## [1.37.1](https://github.com/rynfar/meridian/compare/meridian-v1.37.0...meridian-v1.37.1) (2026-04-13)


### Bug Fixes

* cache tool definitions per session to prevent prompt cache invalidation ([a74e53c](https://github.com/rynfar/meridian/commit/a74e53caf26cf2861977f8f5bf060b6022d59e43)), closes [#353](https://github.com/rynfar/meridian/issues/353)

## [1.37.0](https://github.com/rynfar/meridian/compare/meridian-v1.36.0...meridian-v1.37.0) (2026-04-12)


### Features

* add build pipeline for npm publishing, remove runtime Bun dependency ([4f62897](https://github.com/rynfar/meridian/commit/4f6289729608dad3bcf9e89833bc59506fe89efa))
* add diagnostic log viewer to telemetry dashboard ([d7ab690](https://github.com/rynfar/meridian/commit/d7ab690236f08e6f5c2cba9d043666a7efe8d33f))
* add env var to disable file change summaries ([#209](https://github.com/rynfar/meridian/issues/209)) ([374293f](https://github.com/rynfar/meridian/commit/374293feab42d554cf7dd41df377ac9e1d6a2c50))
* add favicon to telemetry dashboard ([#238](https://github.com/rynfar/meridian/issues/238)) ([52d2c09](https://github.com/rynfar/meridian/commit/52d2c0971a90e09c019c9a361f8407101493dad4))
* add ForgeCode agent adapter ([#315](https://github.com/rynfar/meridian/issues/315)) ([bb7d8e3](https://github.com/rynfar/meridian/commit/bb7d8e39db00542cda3b2c7b2ab41df302610a3c))
* add LiteLLM passthrough adapter ([#215](https://github.com/rynfar/meridian/issues/215)) ([beb5a5b](https://github.com/rynfar/meridian/commit/beb5a5bd0f7c38622d335b0711afb15ca93b8b4c))
* add live smoke tests + message validation ([#226](https://github.com/rynfar/meridian/issues/226)) ([8bc83fc](https://github.com/rynfar/meridian/commit/8bc83fc33c8ce0744884b78ba8b6c92f1484e7e3))
* add OpenAI-compatible /v1/chat/completions and /v1/models endpoints ([#234](https://github.com/rynfar/meridian/issues/234)) ([16a62b4](https://github.com/rynfar/meridian/commit/16a62b4f6a29f2dc8a1edc1590d401986fa51fe1))
* add optional API key authentication for network-exposed deployments ([19a1206](https://github.com/rynfar/meridian/commit/19a1206f1569630d3cc09f6145b4b2cff3065895))
* add pi coding agent adapter ([#259](https://github.com/rynfar/meridian/issues/259)) ([b20585f](https://github.com/rynfar/meridian/commit/b20585f8287a56fb62e54a1e4d4ccf2e7f35033b))
* add proxyOverheadMs metric to telemetry ([5c573b1](https://github.com/rynfar/meridian/commit/5c573b1b3c95a9a30e4cc77408ec08e47e4a2c24))
* add proxyOverheadMs metric to telemetry ([049063e](https://github.com/rynfar/meridian/commit/049063ee9df27ca3a100e9eb9e3eeba367560eaa)), closes [#104](https://github.com/rynfar/meridian/issues/104)
* add request debug logging for tool loop visibility ([0051d60](https://github.com/rynfar/meridian/commit/0051d601d923cd0775fcde88d488d399ba915e63))
* add session resume support for conversation continuity ([c40ff63](https://github.com/rynfar/meridian/commit/c40ff63149db52c68ebde816aaf13546cfd2d27f))
* add tabbed layout to telemetry dashboard ([6800ea5](https://github.com/rynfar/meridian/commit/6800ea56e6a09744f50e24ca12a0b40ae50c6abf))
* add telemetry dashboard with request performance tracking ([def290f](https://github.com/rynfar/meridian/commit/def290f975ed8c1229ecde13d9c1742142ce2e78))
* add telemetry dashboard with request performance tracking ([79c04a2](https://github.com/rynfar/meridian/commit/79c04a2179690e857c1e8998d4ea1b432d7a3082)), closes [#81](https://github.com/rynfar/meridian/issues/81)
* add version field to /health endpoint response ([#331](https://github.com/rynfar/meridian/issues/331)) ([382aee0](https://github.com/rynfar/meridian/commit/382aee0bd481bd0e56c781bf8d00be00368e980e))
* Claude Max proxy for OpenCode ([b9df612](https://github.com/rynfar/meridian/commit/b9df6121564b90b3dbbf821f981d67851d7a4e1e))
* clear error messages for auth failures and SDK crashes ([4e21e9a](https://github.com/rynfar/meridian/commit/4e21e9a735a90620806253e6db410b36895708b4))
* concurrency control, auto-restart supervisor, error handling ([318ca75](https://github.com/rynfar/meridian/commit/318ca751e3d1c6af1d7c29a86744da959b47e386))
* Crush (Charm) agent adapter with full E2E test suite ([#183](https://github.com/rynfar/meridian/issues/183)) ([7395b1f](https://github.com/rynfar/meridian/commit/7395b1fc91d67274c7dbf0ef695dd6ef51608e85))
* deferred tool loading with auto-defer for large tool sets ([#310](https://github.com/rynfar/meridian/issues/310)) ([f3c3230](https://github.com/rynfar/meridian/commit/f3c323029054496b6b5cb4e56c78c0ae4c61a62f)), closes [#303](https://github.com/rynfar/meridian/issues/303)
* detect rate-limited accounts and fall back from 1m models ([#149](https://github.com/rynfar/meridian/issues/149)) ([1b56c0b](https://github.com/rynfar/meridian/commit/1b56c0b02b7de1f7ac6f04dc27f72a23949f43ab))
* Docker support and README install options ([cfb8396](https://github.com/rynfar/meridian/commit/cfb8396878ab7194ab5c8039e6a0c7abb68368a0))
* Docker support and README install options ([d61670e](https://github.com/rynfar/meridian/commit/d61670eaa7ec2004743cf505ceffd359dc11166b)), closes [#15](https://github.com/rynfar/meridian/issues/15)
* Droid (Factory AI) agent adapter ([#181](https://github.com/rynfar/meridian/issues/181)) ([b07d2d4](https://github.com/rynfar/meridian/commit/b07d2d45a12b4e1a91ed49a6df2e040c2fd3fba0))
* enable 1M context window for Opus models ([e23afba](https://github.com/rynfar/meridian/commit/e23afba9e0936fe814bcd31e162512571e9805a6))
* enable concurrent requests for subagent support (Phase 3) ([34452a3](https://github.com/rynfar/meridian/commit/34452a332c91c047812b0073b576807d1c106dfd))
* error classification, health endpoint, and startup auth check ([43a80f1](https://github.com/rynfar/meridian/commit/43a80f1754499830e1e85adbd82eb65bb0212b42))
* export TypeScript declarations from dist ([cd06761](https://github.com/rynfar/meridian/commit/cd06761b761b3196df2db47c12e32956c4f82e4c))
* file change visibility in responses ([#189](https://github.com/rynfar/meridian/issues/189)) ([#192](https://github.com/rynfar/meridian/issues/192)) ([9112d4a](https://github.com/rynfar/meridian/commit/9112d4a01b55c13e0dcb2b6dba4c5ec713f2c65a))
* forward tool_use blocks to clients (Phase 1) ([6042cd7](https://github.com/rynfar/meridian/commit/6042cd70f79bb1a7c66ca0f5e091ee19dd28a256))
* fuzzy match agent names for reliable subagent delegation ([fec9516](https://github.com/rynfar/meridian/commit/fec9516b55341461c19129e94d3cc7d316876d71))
* fuzzy match agent names to fix invalid subagent_type values ([5364124](https://github.com/rynfar/meridian/commit/53641241bee09f7aa11ba0da7c235cd68c54d190))
* multi-profile support — switch Claude accounts without restarting ([#279](https://github.com/rynfar/meridian/issues/279)) ([7752413](https://github.com/rynfar/meridian/commit/7752413d5e9d3a81306893d50ff43f1c9d371318))
* multimodal content support (images, documents, files) ([0e6fc7a](https://github.com/rynfar/meridian/commit/0e6fc7ac6ef894a86d05fcd665a992816ba86139))
* multimodal content support (images, documents, files) ([bc072cb](https://github.com/rynfar/meridian/commit/bc072cbcbb18521328cc1e5309016f197d9d0040))
* passthrough mode for multi-model agent delegation ([4836a48](https://github.com/rynfar/meridian/commit/4836a48889a110050e5ffdbc6fabf4a547e30c95))
* passthrough mode for multi-model agent delegation ([a74ced9](https://github.com/rynfar/meridian/commit/a74ced9350be19a9916c13a944540135d9c4eabb)), closes [#21](https://github.com/rynfar/meridian/issues/21)
* passthrough SDK params (effort, thinking, taskBudget, betas) + usage logging ([#222](https://github.com/rynfar/meridian/issues/222)) ([533323c](https://github.com/rynfar/meridian/commit/533323cb067708b132691ff3713e922dafced0d9))
* per-adapter SDK feature toggles with settings UI ([#349](https://github.com/rynfar/meridian/issues/349)) ([0cdedb3](https://github.com/rynfar/meridian/commit/0cdedb350c076f118b49cf92faf1f5a7eca2a258))
* per-terminal proxy launcher and shared session store ([836102c](https://github.com/rynfar/meridian/commit/836102cb8d9b36acc88e3d4e19d753df0515020c))
* per-terminal proxy launcher and shared session store ([d2ace88](https://github.com/rynfar/meridian/commit/d2ace88a927b225a148bc5e4239b779d3ddf6a78))
* PreToolUse hook for reliable subagent delegation ([01df852](https://github.com/rynfar/meridian/commit/01df852ef0d1ffd0bb888f2d6c0e392933c52b5e))
* register OpenCode tools as MCP tools in passthrough mode ([e683539](https://github.com/rynfar/meridian/commit/e6835398611374ca924d9e389d64c27ca5ce88c5))
* register SDK agent definitions from OpenCode's Task tool ([afa480f](https://github.com/rynfar/meridian/commit/afa480f2c0d39c1c88fec721137615f93e1a9d13))
* remove internal MCP tools, use maxTurns: 1 (Phase 2) ([a740574](https://github.com/rynfar/meridian/commit/a740574e1a91bb78fab8f7c717b3c16285ab0fb4))
* restore MCP tool federation for multi-turn agent sessions ([099a830](https://github.com/rynfar/meridian/commit/099a830ca7f48d060db4acd923cebee68a3e7fd0))
* session recovery logging and endpoint for conversation restoration ([#283](https://github.com/rynfar/meridian/issues/283)) ([781e302](https://github.com/rynfar/meridian/commit/781e302f3b99d8443ca2fff711c274d3a2c9c335))
* session resume support for conversation continuity ([1e98be0](https://github.com/rynfar/meridian/commit/1e98be0f8ffb9ff1c4d0d2c244c84a34b2504f32))
* show client model version in telemetry ([f77095f](https://github.com/rynfar/meridian/commit/f77095ff8ca8901bd2370b2735772102854a565a))
* show client model version in telemetry ([f3b8aa0](https://github.com/rynfar/meridian/commit/f3b8aa0bf5a53b44a137d0be2c5177a1dc8ab2ed)), closes [#169](https://github.com/rynfar/meridian/issues/169)
* subagent model selection via x-opencode-agent-mode header ([#235](https://github.com/rynfar/meridian/issues/235)) ([bfcd7a9](https://github.com/rynfar/meridian/commit/bfcd7a97c306b2e5b4b42d0597d32d4486911397))
* telemetry diagnostic log viewer with tabbed dashboard ([94f6c8b](https://github.com/rynfar/meridian/commit/94f6c8bf30ddc31f384efe0c481168b6ddf305e9))
* **telemetry:** add Prometheus exposition format renderer ([9c57c3a](https://github.com/rynfar/meridian/commit/9c57c3a18a035bf4aebcc19f25879e6bd3ab174b))
* **telemetry:** add Prometheus metrics renderer and /metrics endpoint ([49a88f9](https://github.com/rynfar/meridian/commit/49a88f935a232811e4834cc608965747e25db3d5))
* **telemetry:** add SQLite-backed telemetry and diagnostic stores ([4671946](https://github.com/rynfar/meridian/commit/4671946fae9ff8f0f99103f74dec2ef4b5ba5d85))
* **telemetry:** add SQLite-backed telemetry persistence ([9eed59f](https://github.com/rynfar/meridian/commit/9eed59f49949ed7d21bc124885e839381740ba8e))
* **telemetry:** mount GET /metrics Prometheus endpoint ([9d79503](https://github.com/rynfar/meridian/commit/9d79503d724ba40ef48a132eaaad78463c49fc79))
* **telemetry:** wire SQLite singleton with env-based fallback ([fb050d5](https://github.com/rynfar/meridian/commit/fb050d50ef133074e413ce65a2380fc3faf8c087))
* token telemetry, anomaly detection, passthrough default + thinking blocks ([#306](https://github.com/rynfar/meridian/issues/306)) ([44fcf14](https://github.com/rynfar/meridian/commit/44fcf143b838926a7bc2ce8371b6e04353cf141e))
* transparent API proxy with full tool execution and subagent support ([96be81c](https://github.com/rynfar/meridian/commit/96be81cb0f2e0420ad84b0b762bd0acf9832191e))
* true concurrent SDK sessions (no serialization) ([6dd5aa0](https://github.com/rynfar/meridian/commit/6dd5aa02132bd94257a1b400bd78047bd5fc851b))
* use PreToolUse hook for agent name correction (replaces stream hacks) ([7cb37b6](https://github.com/rynfar/meridian/commit/7cb37b66051b26058baf500da035ac600f51b8b9))
* validate passthrough architecture concept ([deed3db](https://github.com/rynfar/meridian/commit/deed3dbf1b3bfc42f80a0983e6ea5094e09ae2d6))


### Bug Fixes

* add --version and --help flags to CLI ([#196](https://github.com/rynfar/meridian/issues/196)) ([029d049](https://github.com/rynfar/meridian/commit/029d04936cead82fd845d048fcd3dfb2b286c181))
* add missing hasDeferredTools to test helpers for typecheck ([c3c596c](https://github.com/rynfar/meridian/commit/c3c596c7d6e3dbd41289dbc5d09afe43b8b0b319))
* add NPM_TOKEN to publish workflow ([8339bb0](https://github.com/rynfar/meridian/commit/8339bb09d258f54df6dbd96df96192ec25f20b37))
* add path parameter fallback in OpenCode file change tracking ([#253](https://github.com/rynfar/meridian/issues/253)) ([959a84e](https://github.com/rynfar/meridian/commit/959a84e9cfdb12a6bb47c752a468c6983fe20042))
* add SSE heartbeat to prevent connection resets ([194fd51](https://github.com/rynfar/meridian/commit/194fd51e2fdf375cbac06fbfcf634800adab5d72))
* add SSE heartbeat to prevent connection resets ([ec7120d](https://github.com/rynfar/meridian/commit/ec7120d22eef490e146530e5d66c1d90b055d0b5)), closes [#1](https://github.com/rynfar/meridian/issues/1)
* add workingDirectory to fingerprint hash for cross-project isolation ([69cfa1a](https://github.com/rynfar/meridian/commit/69cfa1af4f22229494bcc1c3f1cd13dcbe54280a)), closes [#111](https://github.com/rynfar/meridian/issues/111)
* allow 3 turns in passthrough resume to prevent max-turns error ([#308](https://github.com/rynfar/meridian/issues/308)) ([af4d7e0](https://github.com/rynfar/meridian/commit/af4d7e055ba563ad3e19beb0e237f67574c33dae))
* allow configuring MCP tool working directory via env var ([b4d7d74](https://github.com/rynfar/meridian/commit/b4d7d740658fe70602b4db8d62c15af5ecb34b28))
* allow-list safe anthropic-beta headers on claude-max profiles ([#293](https://github.com/rynfar/meridian/issues/293)) ([f28f074](https://github.com/rynfar/meridian/commit/f28f074e24714e6b3912060eb0e9362aebf66947)), closes [#278](https://github.com/rynfar/meridian/issues/278)
* auto-refresh expired OAuth token inline on 401 ([#230](https://github.com/rynfar/meridian/issues/230)) ([fd377a3](https://github.com/rynfar/meridian/commit/fd377a37257146b9bede11b07b64d10c5727fc9c))
* block all Claude Code-only tools in passthrough mode ([92fbe7b](https://github.com/rynfar/meridian/commit/92fbe7bd6ade265d70726c672ff9f4c119d42d3d)), closes [#35](https://github.com/rynfar/meridian/issues/35)
* block Claude Code-only tools in passthrough mode ([c06d1ea](https://github.com/rynfar/meridian/commit/c06d1ea0ecbaaac984c129d3121185badcd1de7f)), closes [#35](https://github.com/rynfar/meridian/issues/35)
* block CLAUDE_CODE_ONLY_TOOLS in normal (non-passthrough) mode ([54839b2](https://github.com/rynfar/meridian/commit/54839b2b512e7172b0973de1596287505980fe74))
* block CLAUDE_CODE_ONLY_TOOLS in normal (non-passthrough) mode ([46be89a](https://github.com/rynfar/meridian/commit/46be89aae0be674d94111b2b9bb597363ec25463))
* block SDK built-in tools, enforce MCP-only tool execution ([ca1f8e1](https://github.com/rynfar/meridian/commit/ca1f8e163b6f00f047a709a2d9b4ea581be0d6a9))
* block SDK tools with schema-incompatible OpenCode equivalents ([5bfd10f](https://github.com/rynfar/meridian/commit/5bfd10f9b4b0900954b17c153846cf9f2f79b292))
* cache failed auth status lookups to avoid repeated exec calls ([#145](https://github.com/rynfar/meridian/issues/145)) ([4a79701](https://github.com/rynfar/meridian/commit/4a7970109586b7eb07907eb547c40bcb9c7867ca))
* capture subprocess stderr to surface real exit-code-1 failures ([#213](https://github.com/rynfar/meridian/issues/213)) ([40eeda7](https://github.com/rynfar/meridian/commit/40eeda7c0219213c29f72ce84b44a2676e7442b3))
* CI workflow must use npm test, not bun test ([1644484](https://github.com/rynfar/meridian/commit/1644484b1990adc401a9e8b01d4cd4e41e5df193))
* concurrent requests with auto-restart supervisor ([1a8f695](https://github.com/rynfar/meridian/commit/1a8f6951437aeea6ea70c75c382c2d4c0bd582e5))
* correct cache hit rate percentage in stderr usage log ([#320](https://github.com/rynfar/meridian/issues/320)) ([ea2aa8b](https://github.com/rynfar/meridian/commit/ea2aa8b3389138562564e70e1c3039f249afe5f4))
* correct ci.yml YAML (remove stray XML artifact) ([#251](https://github.com/rynfar/meridian/issues/251)) ([207d8a3](https://github.com/rynfar/meridian/commit/207d8a3ccc55dc53d15c885d805097bd4a273ea0))
* deduplicate message_start/stop events in multi-turn streaming ([23a0044](https://github.com/rynfar/meridian/commit/23a0044bc4d06be97b002e83438b951c04d2251b)), closes [#20](https://github.com/rynfar/meridian/issues/20)
* deduplicate streaming events for cleaner multi-turn responses ([b98b2dd](https://github.com/rynfar/meridian/commit/b98b2dd130acc464845f718177217ce66ce53a2f))
* deduplicate tool_use blocks in streaming passthrough mode ([f8238b9](https://github.com/rynfar/meridian/commit/f8238b9e45f47da9c6ca0eaa3b812199dde800f6))
* deduplicate tool_use blocks in streaming passthrough mode ([0007887](https://github.com/rynfar/meridian/commit/000788786ed8a9d98a9ced2ad75ac36a8f6cc4d3)), closes [#69](https://github.com/rynfar/meridian/issues/69)
* default sonnet to 200k — sonnet[1m] requires Extra Usage on Max ([#255](https://github.com/rynfar/meridian/issues/255)) ([e629d6c](https://github.com/rynfar/meridian/commit/e629d6cbbdcf2716a7379c33c242b2d51d2eedd3))
* default to non-streaming (JSON) when stream field is omitted ([#241](https://github.com/rynfar/meridian/issues/241)) ([f9f4b6f](https://github.com/rynfar/meridian/commit/f9f4b6ff3a53a13a09b1cd341b39bf88be8e9fad))
* deny Task tool retries via canUseTool callback ([8b1a8b0](https://github.com/rynfar/meridian/commit/8b1a8b0b4fb229b5e7743f8a839eba5ab6111f3b))
* detect conversation divergence (undo/edit) via lineage hashing ([ced5819](https://github.com/rynfar/meridian/commit/ced58192a0af583db2e01311f80d7db6ed8908e6))
* detect conversation divergence (undo/edit) via lineage hashing ([a09558a](https://github.com/rynfar/meridian/commit/a09558a789ce7b133021f43c3ec3ec85f71014b5)), closes [#86](https://github.com/rynfar/meridian/issues/86)
* deterministically normalize agent names in task tool_use blocks ([64133e1](https://github.com/rynfar/meridian/commit/64133e1928836faf3d5347188183e540209ae8ca))
* disable all tools in Claude Code sessions ([7fab74c](https://github.com/rynfar/meridian/commit/7fab74ca05e95124d6ea75bc95314cbcea51d118))
* disable thinking at SDK level when strip-all removes thinking beta ([#313](https://github.com/rynfar/meridian/issues/313)) ([57b5cad](https://github.com/rynfar/meridian/commit/57b5cadd093e4224082c73de2059e6e4501e8d52))
* Docker auth persistence and non-root user ([afa18f7](https://github.com/rynfar/meridian/commit/afa18f7e9973d651e0f14f1e0623c51d9c8eb0ea))
* Docker auth persistence and non-root user ([c4f58a6](https://github.com/rynfar/meridian/commit/c4f58a68d3630aed1af863df2bdc7fbf034d92eb)), closes [#15](https://github.com/rynfar/meridian/issues/15)
* eliminate proxy-async-ops flaky test in CI ([4592dfd](https://github.com/rynfar/meridian/commit/4592dfda724799a7a21a4db34c8e0c529ced6717))
* emit message_delta and message_stop before error on mid-stream failures ([#185](https://github.com/rynfar/meridian/issues/185)) ([8bd9b48](https://github.com/rynfar/meridian/commit/8bd9b48a69016a75a512c68fc9e79bbc2b2a09cd)), closes [#168](https://github.com/rynfar/meridian/issues/168)
* enable 1M context window for Sonnet models ([0e3464a](https://github.com/rynfar/meridian/commit/0e3464ab8f6f8acd2eff118f8bbd49f446d442c4))
* enable 1M context window for Sonnet models ([08dc8ff](https://github.com/rynfar/meridian/commit/08dc8ff17624cacc54a5b6cecb072a118c7f46ea)), closes [#124](https://github.com/rynfar/meridian/issues/124)
* enable thinking token passthrough for Pi adapter ([c58c04e](https://github.com/rynfar/meridian/commit/c58c04e24b7f2dc8ef6fa503e789a304f60ac9ab)), closes [#323](https://github.com/rynfar/meridian/issues/323)
* ensure Docker entrypoint scripts are executable ([#142](https://github.com/rynfar/meridian/issues/142)) ([6888f32](https://github.com/rynfar/meridian/commit/6888f32fa0a7355f702f44b101fe0629ae1a8201))
* escape quotes in dashboard onclick handlers ([6728fc3](https://github.com/rynfar/meridian/commit/6728fc31ea1679d653a89a7ea7622807cb95a0c1))
* export TypeScript declaration files from distFix/types export ([3a50c93](https://github.com/rynfar/meridian/commit/3a50c93ce55ccd40e9554f061ac0b852ec916df6))
* extract client working directory from system prompt for remote proxy ([fbf8cfb](https://github.com/rynfar/meridian/commit/fbf8cfb2a56e478490e823e3dceedadb4646b5ef))
* extract client working directory from system prompt for remote proxy ([10279ec](https://github.com/rynfar/meridian/commit/10279ec044a04f0001bc2dc79d24eed07769f05e)), closes [#123](https://github.com/rynfar/meridian/issues/123)
* fall back from sonnet[1m] to sonnet when extra usage not enabled ([#228](https://github.com/rynfar/meridian/issues/228)) ([7104d15](https://github.com/rynfar/meridian/commit/7104d156cbdcfb9eff16f949c29df3a26914fe20)), closes [#227](https://github.com/rynfar/meridian/issues/227)
* fall back to "unknown" when agent name is entirely non-ASCII ([442e84c](https://github.com/rynfar/meridian/commit/442e84c553fc3152f4e65af845340cdc8295c051))
* filter MCP tool events from stream, forward only client-facing tools ([18a0280](https://github.com/rynfar/meridian/commit/18a02805680c29c96dd53788601577c78c709b33))
* force executable to node in buildQueryOptions ([6e33926](https://github.com/rynfar/meridian/commit/6e33926d65d7cd3082d17f893654ae67f20504ce))
* forward accumulated usage on non-stream responses ([b5539d0](https://github.com/rynfar/meridian/commit/b5539d0798d86d2587b987448a56c1b595922cc6))
* forward accumulated usage on non-stream responses ([5270ea2](https://github.com/rynfar/meridian/commit/5270ea2b750b949b93eb28d2a489c9c0ab85fadb))
* handle all SDK stale session error variants ([4c19d48](https://github.com/rynfar/meridian/commit/4c19d488a42b430c104c01ee1308c4a54059c044)), closes [#333](https://github.com/rynfar/meridian/issues/333)
* include mcpTools.ts in published package files ([10d8ee8](https://github.com/rynfar/meridian/commit/10d8ee8441dada2fd454328161e4471de79e9776))
* include mcpTools.ts in published package files ([5039707](https://github.com/rynfar/meridian/commit/50397077c86627a9a5103a0e69dd781cae5cd145))
* include src/plugin/ in published package files ([799e29e](https://github.com/rynfar/meridian/commit/799e29e0c0ad9357518fecdb32f7a92715f2abac))
* include system prompt context in proxy requests ([948b8fb](https://github.com/rynfar/meridian/commit/948b8fb64c6a3d6d8e7434d668334eaee78258fa))
* increase session TTL to 24 hours, verified end-to-end ([181a5fe](https://github.com/rynfar/meridian/commit/181a5fe741507291fcad3bbb64b97076f45f2ba9))
* inject agent type hints to prevent capitalization errors ([172dca1](https://github.com/rynfar/meridian/commit/172dca1b7180c25a484b53ab2d1b766dc2113c2f))
* isolate auth status tests to prevent CI flakiness ([07d8331](https://github.com/rynfar/meridian/commit/07d83311f92445922f317f60736d78dd136494e2))
* isolate profile-switch-integration tests to prevent mock leakage ([c5e8740](https://github.com/rynfar/meridian/commit/c5e87409405a33bb75bde0534379cbee80cfdca1))
* isolate session recovery tests in CI sequential run ([2812576](https://github.com/rynfar/meridian/commit/28125762285dacc0fb4900438f3af975d9faa1bd))
* isolate session recovery tests in CI sequential run ([6c905ab](https://github.com/rynfar/meridian/commit/6c905ab7a23835ef67ffd222d481da09a079a0bd))
* isolate shared store context-usage test into its own file to prevent parallel contamination ([2a1fd66](https://github.com/rynfar/meridian/commit/2a1fd66ceab736def705545994807273ed7f2dc0))
* make CLAUDE_PROXY_WORKDIR override extracted cwd ([#154](https://github.com/rynfar/meridian/issues/154)) ([#158](https://github.com/rynfar/meridian/issues/158)) ([7c68ee6](https://github.com/rynfar/meridian/commit/7c68ee64435a53c1e0fec3025e688f067f0089c0))
* make tsconfig.json optional in Docker COPY to prevent build failure ([9526f54](https://github.com/rynfar/meridian/commit/9526f54323ec6d8f2f603f9d9fd9d1e5dd227cee))
* make tsconfig.json optional in Docker COPY to prevent build failure ([fe61ebf](https://github.com/rynfar/meridian/commit/fe61ebf3ec65eae8940a71b1d5bc2ca15fb3e860)), closes [#70](https://github.com/rynfar/meridian/issues/70)
* migrate all session store tests to setSessionStoreDir ([fc8d72b](https://github.com/rynfar/meridian/commit/fc8d72be677a8cb4fdcb734cb8ad5b83626ce5ea))
* mock Date.now in pruning test to prevent CI failure ([5ca8653](https://github.com/rynfar/meridian/commit/5ca8653a854960ef2998c3850d804e6a192ab10f))
* mock Date.now in pruning test to prevent flaky CI failure ([ea56c74](https://github.com/rynfar/meridian/commit/ea56c74ebeaa6275daa43a5aba6892c5f78558f7))
* move clearSessionCache to afterEach in shared store test to avoid wiping store before lookup ([3fe65fb](https://github.com/rynfar/meridian/commit/3fe65fb40df71773ffc14ce02f91a7f234525d0f))
* move npm publish into release-please workflow ([82db07c](https://github.com/rynfar/meridian/commit/82db07c07bf87bfc69ae08cc8f24c007408ad3ed))
* move npm publish into release-please workflow ([f7c4b2c](https://github.com/rynfar/meridian/commit/f7c4b2c08a6993d20239e63b9fb668017577ab32))
* narrow event type before translateAnthropicSseEvent to satisfy tsc ([8417623](https://github.com/rynfar/meridian/commit/8417623a7404915eb16103429b892d44bae4d310))
* npm publish with automation token ([230b185](https://github.com/rynfar/meridian/commit/230b185a4b75dff8826d1a63bffbc975502c7d4c))
* only block tools with no OpenCode equivalent ([cc73e9e](https://github.com/rynfar/meridian/commit/cc73e9eac063ac22053e84c9244dc9c8de6a2a0e)), closes [#35](https://github.com/rynfar/meridian/issues/35)
* only send new messages on resume, not full history ([b1e101b](https://github.com/rynfar/meridian/commit/b1e101b0dec5056fe1df18f23adebc4734c2230c))
* only send new messages on resume, not full history ([5dcbae3](https://github.com/rynfar/meridian/commit/5dcbae3917070a4b5fe3db1fd480b96bfd6c883a)), closes [#49](https://github.com/rynfar/meridian/issues/49)
* OpenCode auto-detection, adapter telemetry, pi adapter improvements ([13bd6cd](https://github.com/rynfar/meridian/commit/13bd6cd792282fdd575e7fc92bf72fbe2ee547f9))
* optimize Docker layer ordering to cache dependencies ([dd4351a](https://github.com/rynfar/meridian/commit/dd4351ad52f1a558ed143595a9fffa8ae8a449c9))
* optimize Docker layer ordering to cache dependencies ([8f29948](https://github.com/rynfar/meridian/commit/8f2994844abc9413abfcd9faf96767d1eadad8f4)), closes [#125](https://github.com/rynfar/meridian/issues/125)
* optimize docker-compose with lightweight init and dedup config ([a737190](https://github.com/rynfar/meridian/commit/a737190449d1e0feaa05c6b6d23c1affda05e08f))
* optimize Dockerfile with multi-stage build and node:22-slim runtime ([679ceef](https://github.com/rynfar/meridian/commit/679ceefd2f7f74a596959d3b64a7d5cf4de06737))
* pass OpenCode system prompt via SDK appendSystemPrompt ([1375a7e](https://github.com/rynfar/meridian/commit/1375a7ed32740cca5e7fc25397e7ac5f79d9e8e8))
* pass OpenCode system prompt via SDK appendSystemPrompt ([9ff630c](https://github.com/rynfar/meridian/commit/9ff630c0dca72525cc157652a4c2409c2e9d1e84)), closes [#74](https://github.com/rynfar/meridian/issues/74)
* pass system prompt via appendSystemPrompt instead of merging into prompt ([2b55399](https://github.com/rynfar/meridian/commit/2b5539919de9d538e142b0d5b81f83ef9d513a90))
* pass systemContext to storeSession for consistent fingerprinting ([055b025](https://github.com/rynfar/meridian/commit/055b02571c985c979c90deb491894b863fa9832d))
* pass systemContext to storeSession for consistent fingerprinting ([617530d](https://github.com/rynfar/meridian/commit/617530daa216daa916d72c5a612c8ee574ceff74))
* pass working directory to SDK for correct system prompt ([c0a3120](https://github.com/rynfar/meridian/commit/c0a3120d3f5db54a429ca759017f5838ff94c33f))
* pass working directory to SDK query for correct system prompt ([d7bfc42](https://github.com/rynfar/meridian/commit/d7bfc4267dcc70809ee341ed7fed576c21297c13)), closes [#18](https://github.com/rynfar/meridian/issues/18)
* passthrough mode tool_use broken for multi-turn and streaming ([#207](https://github.com/rynfar/meridian/issues/207)) ([ae2e941](https://github.com/rynfar/meridian/commit/ae2e941d0c47ad35b7dcd4b07c114aabb31be3a1))
* prefer system claude binary over cli.js when not running under bun ([#217](https://github.com/rynfar/meridian/issues/217)) ([88a3eff](https://github.com/rynfar/meridian/commit/88a3eff1bf6e978d3442e8738982425a8470c5d6))
* prevent @hono/node-server from overriding global Response/Request ([#141](https://github.com/rynfar/meridian/issues/141)) ([64b9a1d](https://github.com/rynfar/meridian/commit/64b9a1d01034de1ffb60fe0ddfb57d4c1916056b))
* prevent cross-project session contamination in fingerprint cache ([93ef050](https://github.com/rynfar/meridian/commit/93ef05030825f2668e49063d5991e188af483f5f))
* prevent empty/failed streaming responses in OpenCode proxy ([da170e7](https://github.com/rynfar/meridian/commit/da170e7f1931340d9587a68c1fc1c24b6a5a52e8))
* prevent env var loop and MCP server transport reuse with SDK &gt;=0.2.81 ([b20dfee](https://github.com/rynfar/meridian/commit/b20dfee5658738716fa329279a1f4f712aff8d90))
* prevent env var loop and MCP server transport reuse with SDK &gt;=0.2.81 ([b3f3ad6](https://github.com/rynfar/meridian/commit/b3f3ad6b3bb7ccd7fa76746987c2ef944c780690))
* prevent false positives in file changes extraction from bash commands ([#236](https://github.com/rynfar/meridian/issues/236)) ([0464024](https://github.com/rynfar/meridian/commit/04640245945870126d1163acaeb4eb29acf52779))
* **proxy:** add LRU eviction to bound session cache growth ([661f007](https://github.com/rynfar/meridian/commit/661f007300fd5ea1893a1147f3761021efd9318f))
* **proxy:** add LRU eviction to bound session cache growth ([93d7959](https://github.com/rynfar/meridian/commit/93d7959ffbfce0d44312f3d1cc4325fabfdf028a))
* **proxy:** convert blocking execSync calls to async ([fb79545](https://github.com/rynfar/meridian/commit/fb795457649653375a5122d9e3deebb8d86251df))
* **proxy:** convert blocking execSync calls to async ([e59637f](https://github.com/rynfar/meridian/commit/e59637f04728cafc5845a872c22bd7504723d9d5))
* queue concurrent streaming requests to avoid ~60s delay ([fb30a48](https://github.com/rynfar/meridian/commit/fb30a489abccb917a30c09d85c908f90a30143ee))
* queue concurrent streaming requests to avoid ~60s delay ([054dd2c](https://github.com/rynfar/meridian/commit/054dd2cc6499b51c032ccbe7a08937dbe49e51ff))
* rate-limit retry with backoff and auth status resilience ([#156](https://github.com/rynfar/meridian/issues/156)) ([f0dd8dd](https://github.com/rynfar/meridian/commit/f0dd8ddc826bc8ea5218e42e9c3619775150001d))
* redesign session management with per-message hashing, SDK-native undo, and compaction survival ([f1a7e7b](https://github.com/rynfar/meridian/commit/f1a7e7b6785a3d5b32d2e091e467d93b89862e39))
* redesign session management with per-message hashing, SDK-native undo, and compaction survival ([291e20f](https://github.com/rynfar/meridian/commit/291e20f93f91dfe8942c84a38847926b20db7598))
* reduce token overhead in passthrough mode ([#191](https://github.com/rynfar/meridian/issues/191)) ([98e8f9b](https://github.com/rynfar/meridian/commit/98e8f9b2689ad9cda4d1db511cb1fd38ee44e919))
* remap block indices across multi-turn streaming responses ([#153](https://github.com/rynfar/meridian/issues/153)) ([#159](https://github.com/rynfar/meridian/issues/159)) ([39f09ca](https://github.com/rynfar/meridian/commit/39f09cacbbc272ebf23364400a4a60489b84a7d4))
* remove bun install from publish job ([966b2ea](https://github.com/rynfar/meridian/commit/966b2ea8a06f4dc12dd4f0f19be94b3539b83dfd))
* remove bun install from publish job ([cd36411](https://github.com/rynfar/meridian/commit/cd36411193af22e779638232427dd8c49f8926e0))
* remove duplicate cleanup timer and stop re-throwing in error event handler ([ae7404a](https://github.com/rynfar/meridian/commit/ae7404af675599de2ce4159bf82ed148b6104bb8))
* remove Hono type leak from public API and fix exports ([1764596](https://github.com/rynfar/meridian/commit/17645967e0bfa993c118206b1cb672ac53cc77b0))
* remove mock.module leak that breaks session store tests ([576bbe2](https://github.com/rynfar/meridian/commit/576bbe2326aa6f6b7bc53764029940218e1d8b17))
* remove mock.module leak that breaks session store tests ([795fade](https://github.com/rynfar/meridian/commit/795fadee02e18a55f0b7e661640167b485de571f))
* replace global claude-code install with SDK cli.js shim in Dockerfile ([5391f14](https://github.com/rynfar/meridian/commit/5391f140bfb9262da2b387d841ffb0b5384627f7))
* replace time-based session TTL with durable count-bounded storage ([121e82d](https://github.com/rynfar/meridian/commit/121e82d95b6b84f3b6ad46d116cdc6ee8bdfe029))
* replace time-based session TTL with durable count-bounded storage ([71b2cc7](https://github.com/rynfar/meridian/commit/71b2cc7661f407c827a43b5cc1f66885c7d25041)), closes [#99](https://github.com/rynfar/meridian/issues/99)
* replace ubuntu base image with multi-stage node:22 build to fix Docker build failures ([1702a15](https://github.com/rynfar/meridian/commit/1702a15ea5ff58149bc7cceb670cf37a6baae0c4))
* resolve Claude executable path and enable true SSE streaming ([d95bacb](https://github.com/rynfar/meridian/commit/d95bacbc0b2a60f78e11086d9979ff1374383b78))
* resolve UID mismatch between claude user and docker-compose init volume ([b8da7b4](https://github.com/rynfar/meridian/commit/b8da7b4c1ad3b0fa2e38c30024aa44fbc87c761c))
* resolve UID mismatch between claude user and docker-compose init volume ([7e353ad](https://github.com/rynfar/meridian/commit/7e353adf840f94fb27d9a59cd3659e5dbceb207d))
* respect client stream parameter in passthrough adapter ([#254](https://github.com/rynfar/meridian/issues/254)) ([1ec2abb](https://github.com/rynfar/meridian/commit/1ec2abbc0f6196fda79ba6ce631e5829e06d0b7e))
* restore concurrency queue, idle timeout, and Docker crash recovery ([7270b47](https://github.com/rynfar/meridian/commit/7270b47451c0a6859ab815df1df0b1def4583842))
* restore MCP tools with bypassPermissions for correct tool execution ([d25e45d](https://github.com/rynfar/meridian/commit/d25e45d0ce05018840db76d13401eda9ef70cfa9))
* retry as fresh session when undo hits stale UUID ([#146](https://github.com/rynfar/meridian/issues/146)) ([67442c4](https://github.com/rynfar/meridian/commit/67442c42442af1651306f92b9eb2fa003ac29b77)), closes [#140](https://github.com/rynfar/meridian/issues/140)
* revert to Bun.serve, document known concurrent crash ([ecbaec2](https://github.com/rynfar/meridian/commit/ecbaec2b779ea8a0fa6b92f9f684a638ef98b128))
* run MCP tools in the caller project directory ([25767ea](https://github.com/rynfar/meridian/commit/25767ea8a6979dfed41e378caaac4e0dec04ac55))
* run proxy-extra-usage-fallback in isolation to prevent mock leak ([287dd9a](https://github.com/rynfar/meridian/commit/287dd9a87676a642bcc3b87b8474a37dbb6cc5c3))
* run session store tests sequentially to avoid shared module state ([bb4555c](https://github.com/rynfar/meridian/commit/bb4555c40c4d61537ae41525af20fa149dc9de87))
* sanitize agent name header to strip non-ASCII characters ([#326](https://github.com/rynfar/meridian/issues/326)) ([74bb8f3](https://github.com/rynfar/meridian/commit/74bb8f365a739c0a0951287a6ce6663d524a45a6))
* session store test race condition on CI ([90f927d](https://github.com/rynfar/meridian/commit/90f927d8f0821ad7ed2548455fa96001d08510d6))
* **session-store:** add file locking and error logging ([b996a81](https://github.com/rynfar/meridian/commit/b996a81a8b8e9cb4775b584358ae16baa6aae6e8))
* **session-store:** add file locking for concurrent access safety ([10c9a3c](https://github.com/rynfar/meridian/commit/10c9a3c047978fe2e98d291254919bd992461218))
* show friendly error message when port is already in use ([7b9d96a](https://github.com/rynfar/meridian/commit/7b9d96a29cfc54ee7e9c288a4a0fa759bc51ed40)), closes [#16](https://github.com/rynfar/meridian/issues/16)
* skip file locking in session store tests ([875e136](https://github.com/rynfar/meridian/commit/875e136091ff4521364429c13db2a25907777b4a))
* skip labeling in release-please to avoid stale PR node errors ([7212318](https://github.com/rynfar/meridian/commit/72123181228b71ad2cbc6694dfac3989597dac7c))
* skip system context and assistant messages on resume ([1698713](https://github.com/rynfar/meridian/commit/1698713c0206716647e51392f056cb1aabb05f74))
* stabilize fingerprint resume by removing volatile systemContext and normalizing content format ([3256aac](https://github.com/rynfar/meridian/commit/3256aacd32528f1d82e4298306e12d31296a9ef3))
* stabilize fingerprint resume by removing volatile systemContext and normalizing content format ([be88868](https://github.com/rynfar/meridian/commit/be88868a21da4239644af5c405de12f4f970ce5f)), closes [#111](https://github.com/rynfar/meridian/issues/111)
* strip anthropic-beta headers for Max subscriptions to prevent extra usage billing ([#281](https://github.com/rynfar/meridian/issues/281)) ([9c673c0](https://github.com/rynfar/meridian/commit/9c673c066682b0f43048ff1d0b70ade99f34ddb1)), closes [#278](https://github.com/rynfar/meridian/issues/278)
* strip orchestration wrapper tags before text prompt flattening ([#327](https://github.com/rynfar/meridian/issues/327)) ([ab98af1](https://github.com/rynfar/meridian/commit/ab98af138d82b0df0ae3cc0cbca6cf78b311b6c9)), closes [#167](https://github.com/rynfar/meridian/issues/167) [#317](https://github.com/rynfar/meridian/issues/317)
* strip thinking blocks and suppress Turn 2 prose in passthrough mode ([1a98fe0](https://github.com/rynfar/meridian/commit/1a98fe05975ef22e37d2266b7dd111881b8e6fb3))
* support running as root (Docker, Unraid, NAS) ([#256](https://github.com/rynfar/meridian/issues/256)) ([7dd0599](https://github.com/rynfar/meridian/commit/7dd0599e919295e467e7cab28d1716da5fb46dc1))
* surface MERIDIAN_SONNET_MODEL hint on 1m rate limit errors ([9d4611c](https://github.com/rynfar/meridian/commit/9d4611c6b7198241cad406aebaa91a7148738e78))
* **telemetry:** persist token health data in SQLite store ([88f02a5](https://github.com/rynfar/meridian/commit/88f02a54160cb29dfbb7e8af4fec5dd032e39f6f))
* treat identical message replay as diverged, not continuation ([c819b4e](https://github.com/rynfar/meridian/commit/c819b4ec5bf2452f1eddb76ee99fd123caa52a1a))
* treat identical message replay as diverged, not continuation ([465eb19](https://github.com/rynfar/meridian/commit/465eb194c41e0790947e735dfc5a291b34f7e494)), closes [#171](https://github.com/rynfar/meridian/issues/171)
* trigger npm publish with token ([c603363](https://github.com/rynfar/meridian/commit/c60336316102e440c22164eb5656a8142cea4cf0))
* update runCli test mock to match ProxyInstance shape ([29429f2](https://github.com/rynfar/meridian/commit/29429f25d9d4481a50c0de0934c95996d3a6343d))
* update SDK and fix streaming to filter tool_use blocks ([ae4d7ea](https://github.com/rynfar/meridian/commit/ae4d7ea4614f5f0774d505385b6248dbcbc65bc5))
* use dynamic import for sessionStore in test to share singleton with server ([548ecc1](https://github.com/rynfar/meridian/commit/548ecc1a9336ca02a1d86099c697e855a2393124))
* use envBool() for passthrough detection — Boolean('0') was truthy ([#261](https://github.com/rynfar/meridian/issues/261)) ([41d37da](https://github.com/rynfar/meridian/commit/41d37da234f5282020b2bc9915fef3ec453cff8d))
* use MERIDIAN_SESSION_DIR env var in shared store test for parallel-safe isolation ([43d1de6](https://github.com/rynfar/meridian/commit/43d1de6eb74802c5bebf34c3244e0ba998c48f36))
* use positional comparison in lineage overlap to prevent false compaction ([#283](https://github.com/rynfar/meridian/issues/283)) ([85b5cd7](https://github.com/rynfar/meridian/commit/85b5cd7e9f6422a149b943918836b6a3baac60ff))
* use positional comparison in lineage overlap to prevent false compaction ([#283](https://github.com/rynfar/meridian/issues/283)) ([1450cbd](https://github.com/rynfar/meridian/commit/1450cbd9f0513bd57b04df6d613d044af175ceaa))
* use subscription type to determine sonnet model variant ([#139](https://github.com/rynfar/meridian/issues/139)) ([7aee13c](https://github.com/rynfar/meridian/commit/7aee13c6f2e766dab77924138c35ce5d96efa778))
* write promptYesNo prompt to stderr so it shows in terminal ([#301](https://github.com/rynfar/meridian/issues/301)) ([099a716](https://github.com/rynfar/meridian/commit/099a7160577108cc1cfedc6dcec8f94cf6eb0422))

## [1.36.0](https://github.com/rynfar/meridian/compare/meridian-v1.35.0...meridian-v1.36.0) (2026-04-12)


### Features

* add optional API key authentication for network-exposed deployments ([19a1206](https://github.com/rynfar/meridian/commit/19a1206f1569630d3cc09f6145b4b2cff3065895))
* per-adapter SDK feature toggles with settings UI ([#349](https://github.com/rynfar/meridian/issues/349)) ([0cdedb3](https://github.com/rynfar/meridian/commit/0cdedb350c076f118b49cf92faf1f5a7eca2a258))


### Bug Fixes

* forward accumulated usage on non-stream responses ([b5539d0](https://github.com/rynfar/meridian/commit/b5539d0798d86d2587b987448a56c1b595922cc6))
* forward accumulated usage on non-stream responses ([5270ea2](https://github.com/rynfar/meridian/commit/5270ea2b750b949b93eb28d2a489c9c0ab85fadb))
* handle all SDK stale session error variants ([4c19d48](https://github.com/rynfar/meridian/commit/4c19d488a42b430c104c01ee1308c4a54059c044)), closes [#333](https://github.com/rynfar/meridian/issues/333)

## [1.35.0](https://github.com/rynfar/meridian/compare/meridian-v1.34.1...meridian-v1.35.0) (2026-04-10)


### Features

* add version field to /health endpoint response ([#331](https://github.com/rynfar/meridian/issues/331)) ([382aee0](https://github.com/rynfar/meridian/commit/382aee0bd481bd0e56c781bf8d00be00368e980e))
* **telemetry:** add Prometheus exposition format renderer ([9c57c3a](https://github.com/rynfar/meridian/commit/9c57c3a18a035bf4aebcc19f25879e6bd3ab174b))
* **telemetry:** add Prometheus metrics renderer and /metrics endpoint ([49a88f9](https://github.com/rynfar/meridian/commit/49a88f935a232811e4834cc608965747e25db3d5))
* **telemetry:** add SQLite-backed telemetry and diagnostic stores ([4671946](https://github.com/rynfar/meridian/commit/4671946fae9ff8f0f99103f74dec2ef4b5ba5d85))
* **telemetry:** add SQLite-backed telemetry persistence ([9eed59f](https://github.com/rynfar/meridian/commit/9eed59f49949ed7d21bc124885e839381740ba8e))
* **telemetry:** mount GET /metrics Prometheus endpoint ([9d79503](https://github.com/rynfar/meridian/commit/9d79503d724ba40ef48a132eaaad78463c49fc79))
* **telemetry:** wire SQLite singleton with env-based fallback ([fb050d5](https://github.com/rynfar/meridian/commit/fb050d50ef133074e413ce65a2380fc3faf8c087))


### Bug Fixes

* **telemetry:** persist token health data in SQLite store ([88f02a5](https://github.com/rynfar/meridian/commit/88f02a54160cb29dfbb7e8af4fec5dd032e39f6f))

## [1.34.1](https://github.com/rynfar/meridian/compare/meridian-v1.34.0...meridian-v1.34.1) (2026-04-09)


### Bug Fixes

* enable thinking token passthrough for Pi adapter ([c58c04e](https://github.com/rynfar/meridian/commit/c58c04e24b7f2dc8ef6fa503e789a304f60ac9ab)), closes [#323](https://github.com/rynfar/meridian/issues/323)
* fall back to "unknown" when agent name is entirely non-ASCII ([442e84c](https://github.com/rynfar/meridian/commit/442e84c553fc3152f4e65af845340cdc8295c051))
* sanitize agent name header to strip non-ASCII characters ([#326](https://github.com/rynfar/meridian/issues/326)) ([74bb8f3](https://github.com/rynfar/meridian/commit/74bb8f365a739c0a0951287a6ce6663d524a45a6))
* strip orchestration wrapper tags before text prompt flattening ([#327](https://github.com/rynfar/meridian/issues/327)) ([ab98af1](https://github.com/rynfar/meridian/commit/ab98af138d82b0df0ae3cc0cbca6cf78b311b6c9)), closes [#167](https://github.com/rynfar/meridian/issues/167) [#317](https://github.com/rynfar/meridian/issues/317)

## [1.34.0](https://github.com/rynfar/meridian/compare/meridian-v1.33.0...meridian-v1.34.0) (2026-04-08)


### Features

* add build pipeline for npm publishing, remove runtime Bun dependency ([4f62897](https://github.com/rynfar/meridian/commit/4f6289729608dad3bcf9e89833bc59506fe89efa))
* add diagnostic log viewer to telemetry dashboard ([d7ab690](https://github.com/rynfar/meridian/commit/d7ab690236f08e6f5c2cba9d043666a7efe8d33f))
* add env var to disable file change summaries ([#209](https://github.com/rynfar/meridian/issues/209)) ([374293f](https://github.com/rynfar/meridian/commit/374293feab42d554cf7dd41df377ac9e1d6a2c50))
* add favicon to telemetry dashboard ([#238](https://github.com/rynfar/meridian/issues/238)) ([52d2c09](https://github.com/rynfar/meridian/commit/52d2c0971a90e09c019c9a361f8407101493dad4))
* add ForgeCode agent adapter ([#315](https://github.com/rynfar/meridian/issues/315)) ([bb7d8e3](https://github.com/rynfar/meridian/commit/bb7d8e39db00542cda3b2c7b2ab41df302610a3c))
* add LiteLLM passthrough adapter ([#215](https://github.com/rynfar/meridian/issues/215)) ([beb5a5b](https://github.com/rynfar/meridian/commit/beb5a5bd0f7c38622d335b0711afb15ca93b8b4c))
* add live smoke tests + message validation ([#226](https://github.com/rynfar/meridian/issues/226)) ([8bc83fc](https://github.com/rynfar/meridian/commit/8bc83fc33c8ce0744884b78ba8b6c92f1484e7e3))
* add OpenAI-compatible /v1/chat/completions and /v1/models endpoints ([#234](https://github.com/rynfar/meridian/issues/234)) ([16a62b4](https://github.com/rynfar/meridian/commit/16a62b4f6a29f2dc8a1edc1590d401986fa51fe1))
* add pi coding agent adapter ([#259](https://github.com/rynfar/meridian/issues/259)) ([b20585f](https://github.com/rynfar/meridian/commit/b20585f8287a56fb62e54a1e4d4ccf2e7f35033b))
* add proxyOverheadMs metric to telemetry ([5c573b1](https://github.com/rynfar/meridian/commit/5c573b1b3c95a9a30e4cc77408ec08e47e4a2c24))
* add proxyOverheadMs metric to telemetry ([049063e](https://github.com/rynfar/meridian/commit/049063ee9df27ca3a100e9eb9e3eeba367560eaa)), closes [#104](https://github.com/rynfar/meridian/issues/104)
* add request debug logging for tool loop visibility ([0051d60](https://github.com/rynfar/meridian/commit/0051d601d923cd0775fcde88d488d399ba915e63))
* add session resume support for conversation continuity ([c40ff63](https://github.com/rynfar/meridian/commit/c40ff63149db52c68ebde816aaf13546cfd2d27f))
* add tabbed layout to telemetry dashboard ([6800ea5](https://github.com/rynfar/meridian/commit/6800ea56e6a09744f50e24ca12a0b40ae50c6abf))
* add telemetry dashboard with request performance tracking ([def290f](https://github.com/rynfar/meridian/commit/def290f975ed8c1229ecde13d9c1742142ce2e78))
* add telemetry dashboard with request performance tracking ([79c04a2](https://github.com/rynfar/meridian/commit/79c04a2179690e857c1e8998d4ea1b432d7a3082)), closes [#81](https://github.com/rynfar/meridian/issues/81)
* Claude Max proxy for OpenCode ([b9df612](https://github.com/rynfar/meridian/commit/b9df6121564b90b3dbbf821f981d67851d7a4e1e))
* clear error messages for auth failures and SDK crashes ([4e21e9a](https://github.com/rynfar/meridian/commit/4e21e9a735a90620806253e6db410b36895708b4))
* concurrency control, auto-restart supervisor, error handling ([318ca75](https://github.com/rynfar/meridian/commit/318ca751e3d1c6af1d7c29a86744da959b47e386))
* Crush (Charm) agent adapter with full E2E test suite ([#183](https://github.com/rynfar/meridian/issues/183)) ([7395b1f](https://github.com/rynfar/meridian/commit/7395b1fc91d67274c7dbf0ef695dd6ef51608e85))
* deferred tool loading with auto-defer for large tool sets ([#310](https://github.com/rynfar/meridian/issues/310)) ([f3c3230](https://github.com/rynfar/meridian/commit/f3c323029054496b6b5cb4e56c78c0ae4c61a62f)), closes [#303](https://github.com/rynfar/meridian/issues/303)
* detect rate-limited accounts and fall back from 1m models ([#149](https://github.com/rynfar/meridian/issues/149)) ([1b56c0b](https://github.com/rynfar/meridian/commit/1b56c0b02b7de1f7ac6f04dc27f72a23949f43ab))
* Docker support and README install options ([cfb8396](https://github.com/rynfar/meridian/commit/cfb8396878ab7194ab5c8039e6a0c7abb68368a0))
* Docker support and README install options ([d61670e](https://github.com/rynfar/meridian/commit/d61670eaa7ec2004743cf505ceffd359dc11166b)), closes [#15](https://github.com/rynfar/meridian/issues/15)
* Droid (Factory AI) agent adapter ([#181](https://github.com/rynfar/meridian/issues/181)) ([b07d2d4](https://github.com/rynfar/meridian/commit/b07d2d45a12b4e1a91ed49a6df2e040c2fd3fba0))
* enable 1M context window for Opus models ([e23afba](https://github.com/rynfar/meridian/commit/e23afba9e0936fe814bcd31e162512571e9805a6))
* enable concurrent requests for subagent support (Phase 3) ([34452a3](https://github.com/rynfar/meridian/commit/34452a332c91c047812b0073b576807d1c106dfd))
* error classification, health endpoint, and startup auth check ([43a80f1](https://github.com/rynfar/meridian/commit/43a80f1754499830e1e85adbd82eb65bb0212b42))
* export TypeScript declarations from dist ([cd06761](https://github.com/rynfar/meridian/commit/cd06761b761b3196df2db47c12e32956c4f82e4c))
* file change visibility in responses ([#189](https://github.com/rynfar/meridian/issues/189)) ([#192](https://github.com/rynfar/meridian/issues/192)) ([9112d4a](https://github.com/rynfar/meridian/commit/9112d4a01b55c13e0dcb2b6dba4c5ec713f2c65a))
* forward tool_use blocks to clients (Phase 1) ([6042cd7](https://github.com/rynfar/meridian/commit/6042cd70f79bb1a7c66ca0f5e091ee19dd28a256))
* fuzzy match agent names for reliable subagent delegation ([fec9516](https://github.com/rynfar/meridian/commit/fec9516b55341461c19129e94d3cc7d316876d71))
* fuzzy match agent names to fix invalid subagent_type values ([5364124](https://github.com/rynfar/meridian/commit/53641241bee09f7aa11ba0da7c235cd68c54d190))
* multi-profile support — switch Claude accounts without restarting ([#279](https://github.com/rynfar/meridian/issues/279)) ([7752413](https://github.com/rynfar/meridian/commit/7752413d5e9d3a81306893d50ff43f1c9d371318))
* multimodal content support (images, documents, files) ([0e6fc7a](https://github.com/rynfar/meridian/commit/0e6fc7ac6ef894a86d05fcd665a992816ba86139))
* multimodal content support (images, documents, files) ([bc072cb](https://github.com/rynfar/meridian/commit/bc072cbcbb18521328cc1e5309016f197d9d0040))
* passthrough mode for multi-model agent delegation ([4836a48](https://github.com/rynfar/meridian/commit/4836a48889a110050e5ffdbc6fabf4a547e30c95))
* passthrough mode for multi-model agent delegation ([a74ced9](https://github.com/rynfar/meridian/commit/a74ced9350be19a9916c13a944540135d9c4eabb)), closes [#21](https://github.com/rynfar/meridian/issues/21)
* passthrough SDK params (effort, thinking, taskBudget, betas) + usage logging ([#222](https://github.com/rynfar/meridian/issues/222)) ([533323c](https://github.com/rynfar/meridian/commit/533323cb067708b132691ff3713e922dafced0d9))
* per-terminal proxy launcher and shared session store ([836102c](https://github.com/rynfar/meridian/commit/836102cb8d9b36acc88e3d4e19d753df0515020c))
* per-terminal proxy launcher and shared session store ([d2ace88](https://github.com/rynfar/meridian/commit/d2ace88a927b225a148bc5e4239b779d3ddf6a78))
* PreToolUse hook for reliable subagent delegation ([01df852](https://github.com/rynfar/meridian/commit/01df852ef0d1ffd0bb888f2d6c0e392933c52b5e))
* register OpenCode tools as MCP tools in passthrough mode ([e683539](https://github.com/rynfar/meridian/commit/e6835398611374ca924d9e389d64c27ca5ce88c5))
* register SDK agent definitions from OpenCode's Task tool ([afa480f](https://github.com/rynfar/meridian/commit/afa480f2c0d39c1c88fec721137615f93e1a9d13))
* remove internal MCP tools, use maxTurns: 1 (Phase 2) ([a740574](https://github.com/rynfar/meridian/commit/a740574e1a91bb78fab8f7c717b3c16285ab0fb4))
* restore MCP tool federation for multi-turn agent sessions ([099a830](https://github.com/rynfar/meridian/commit/099a830ca7f48d060db4acd923cebee68a3e7fd0))
* session recovery logging and endpoint for conversation restoration ([#283](https://github.com/rynfar/meridian/issues/283)) ([781e302](https://github.com/rynfar/meridian/commit/781e302f3b99d8443ca2fff711c274d3a2c9c335))
* session resume support for conversation continuity ([1e98be0](https://github.com/rynfar/meridian/commit/1e98be0f8ffb9ff1c4d0d2c244c84a34b2504f32))
* show client model version in telemetry ([f77095f](https://github.com/rynfar/meridian/commit/f77095ff8ca8901bd2370b2735772102854a565a))
* show client model version in telemetry ([f3b8aa0](https://github.com/rynfar/meridian/commit/f3b8aa0bf5a53b44a137d0be2c5177a1dc8ab2ed)), closes [#169](https://github.com/rynfar/meridian/issues/169)
* subagent model selection via x-opencode-agent-mode header ([#235](https://github.com/rynfar/meridian/issues/235)) ([bfcd7a9](https://github.com/rynfar/meridian/commit/bfcd7a97c306b2e5b4b42d0597d32d4486911397))
* telemetry diagnostic log viewer with tabbed dashboard ([94f6c8b](https://github.com/rynfar/meridian/commit/94f6c8bf30ddc31f384efe0c481168b6ddf305e9))
* token telemetry, anomaly detection, passthrough default + thinking blocks ([#306](https://github.com/rynfar/meridian/issues/306)) ([44fcf14](https://github.com/rynfar/meridian/commit/44fcf143b838926a7bc2ce8371b6e04353cf141e))
* transparent API proxy with full tool execution and subagent support ([96be81c](https://github.com/rynfar/meridian/commit/96be81cb0f2e0420ad84b0b762bd0acf9832191e))
* true concurrent SDK sessions (no serialization) ([6dd5aa0](https://github.com/rynfar/meridian/commit/6dd5aa02132bd94257a1b400bd78047bd5fc851b))
* use PreToolUse hook for agent name correction (replaces stream hacks) ([7cb37b6](https://github.com/rynfar/meridian/commit/7cb37b66051b26058baf500da035ac600f51b8b9))
* validate passthrough architecture concept ([deed3db](https://github.com/rynfar/meridian/commit/deed3dbf1b3bfc42f80a0983e6ea5094e09ae2d6))


### Bug Fixes

* add --version and --help flags to CLI ([#196](https://github.com/rynfar/meridian/issues/196)) ([029d049](https://github.com/rynfar/meridian/commit/029d04936cead82fd845d048fcd3dfb2b286c181))
* add missing hasDeferredTools to test helpers for typecheck ([c3c596c](https://github.com/rynfar/meridian/commit/c3c596c7d6e3dbd41289dbc5d09afe43b8b0b319))
* add NPM_TOKEN to publish workflow ([8339bb0](https://github.com/rynfar/meridian/commit/8339bb09d258f54df6dbd96df96192ec25f20b37))
* add path parameter fallback in OpenCode file change tracking ([#253](https://github.com/rynfar/meridian/issues/253)) ([959a84e](https://github.com/rynfar/meridian/commit/959a84e9cfdb12a6bb47c752a468c6983fe20042))
* add SSE heartbeat to prevent connection resets ([194fd51](https://github.com/rynfar/meridian/commit/194fd51e2fdf375cbac06fbfcf634800adab5d72))
* add SSE heartbeat to prevent connection resets ([ec7120d](https://github.com/rynfar/meridian/commit/ec7120d22eef490e146530e5d66c1d90b055d0b5)), closes [#1](https://github.com/rynfar/meridian/issues/1)
* add workingDirectory to fingerprint hash for cross-project isolation ([69cfa1a](https://github.com/rynfar/meridian/commit/69cfa1af4f22229494bcc1c3f1cd13dcbe54280a)), closes [#111](https://github.com/rynfar/meridian/issues/111)
* allow 3 turns in passthrough resume to prevent max-turns error ([#308](https://github.com/rynfar/meridian/issues/308)) ([af4d7e0](https://github.com/rynfar/meridian/commit/af4d7e055ba563ad3e19beb0e237f67574c33dae))
* allow configuring MCP tool working directory via env var ([b4d7d74](https://github.com/rynfar/meridian/commit/b4d7d740658fe70602b4db8d62c15af5ecb34b28))
* allow-list safe anthropic-beta headers on claude-max profiles ([#293](https://github.com/rynfar/meridian/issues/293)) ([f28f074](https://github.com/rynfar/meridian/commit/f28f074e24714e6b3912060eb0e9362aebf66947)), closes [#278](https://github.com/rynfar/meridian/issues/278)
* auto-refresh expired OAuth token inline on 401 ([#230](https://github.com/rynfar/meridian/issues/230)) ([fd377a3](https://github.com/rynfar/meridian/commit/fd377a37257146b9bede11b07b64d10c5727fc9c))
* block all Claude Code-only tools in passthrough mode ([92fbe7b](https://github.com/rynfar/meridian/commit/92fbe7bd6ade265d70726c672ff9f4c119d42d3d)), closes [#35](https://github.com/rynfar/meridian/issues/35)
* block Claude Code-only tools in passthrough mode ([c06d1ea](https://github.com/rynfar/meridian/commit/c06d1ea0ecbaaac984c129d3121185badcd1de7f)), closes [#35](https://github.com/rynfar/meridian/issues/35)
* block CLAUDE_CODE_ONLY_TOOLS in normal (non-passthrough) mode ([54839b2](https://github.com/rynfar/meridian/commit/54839b2b512e7172b0973de1596287505980fe74))
* block CLAUDE_CODE_ONLY_TOOLS in normal (non-passthrough) mode ([46be89a](https://github.com/rynfar/meridian/commit/46be89aae0be674d94111b2b9bb597363ec25463))
* block SDK built-in tools, enforce MCP-only tool execution ([ca1f8e1](https://github.com/rynfar/meridian/commit/ca1f8e163b6f00f047a709a2d9b4ea581be0d6a9))
* block SDK tools with schema-incompatible OpenCode equivalents ([5bfd10f](https://github.com/rynfar/meridian/commit/5bfd10f9b4b0900954b17c153846cf9f2f79b292))
* cache failed auth status lookups to avoid repeated exec calls ([#145](https://github.com/rynfar/meridian/issues/145)) ([4a79701](https://github.com/rynfar/meridian/commit/4a7970109586b7eb07907eb547c40bcb9c7867ca))
* capture subprocess stderr to surface real exit-code-1 failures ([#213](https://github.com/rynfar/meridian/issues/213)) ([40eeda7](https://github.com/rynfar/meridian/commit/40eeda7c0219213c29f72ce84b44a2676e7442b3))
* CI workflow must use npm test, not bun test ([1644484](https://github.com/rynfar/meridian/commit/1644484b1990adc401a9e8b01d4cd4e41e5df193))
* concurrent requests with auto-restart supervisor ([1a8f695](https://github.com/rynfar/meridian/commit/1a8f6951437aeea6ea70c75c382c2d4c0bd582e5))
* correct cache hit rate percentage in stderr usage log ([#320](https://github.com/rynfar/meridian/issues/320)) ([ea2aa8b](https://github.com/rynfar/meridian/commit/ea2aa8b3389138562564e70e1c3039f249afe5f4))
* correct ci.yml YAML (remove stray XML artifact) ([#251](https://github.com/rynfar/meridian/issues/251)) ([207d8a3](https://github.com/rynfar/meridian/commit/207d8a3ccc55dc53d15c885d805097bd4a273ea0))
* deduplicate message_start/stop events in multi-turn streaming ([23a0044](https://github.com/rynfar/meridian/commit/23a0044bc4d06be97b002e83438b951c04d2251b)), closes [#20](https://github.com/rynfar/meridian/issues/20)
* deduplicate streaming events for cleaner multi-turn responses ([b98b2dd](https://github.com/rynfar/meridian/commit/b98b2dd130acc464845f718177217ce66ce53a2f))
* deduplicate tool_use blocks in streaming passthrough mode ([f8238b9](https://github.com/rynfar/meridian/commit/f8238b9e45f47da9c6ca0eaa3b812199dde800f6))
* deduplicate tool_use blocks in streaming passthrough mode ([0007887](https://github.com/rynfar/meridian/commit/000788786ed8a9d98a9ced2ad75ac36a8f6cc4d3)), closes [#69](https://github.com/rynfar/meridian/issues/69)
* default sonnet to 200k — sonnet[1m] requires Extra Usage on Max ([#255](https://github.com/rynfar/meridian/issues/255)) ([e629d6c](https://github.com/rynfar/meridian/commit/e629d6cbbdcf2716a7379c33c242b2d51d2eedd3))
* default to non-streaming (JSON) when stream field is omitted ([#241](https://github.com/rynfar/meridian/issues/241)) ([f9f4b6f](https://github.com/rynfar/meridian/commit/f9f4b6ff3a53a13a09b1cd341b39bf88be8e9fad))
* deny Task tool retries via canUseTool callback ([8b1a8b0](https://github.com/rynfar/meridian/commit/8b1a8b0b4fb229b5e7743f8a839eba5ab6111f3b))
* detect conversation divergence (undo/edit) via lineage hashing ([ced5819](https://github.com/rynfar/meridian/commit/ced58192a0af583db2e01311f80d7db6ed8908e6))
* detect conversation divergence (undo/edit) via lineage hashing ([a09558a](https://github.com/rynfar/meridian/commit/a09558a789ce7b133021f43c3ec3ec85f71014b5)), closes [#86](https://github.com/rynfar/meridian/issues/86)
* deterministically normalize agent names in task tool_use blocks ([64133e1](https://github.com/rynfar/meridian/commit/64133e1928836faf3d5347188183e540209ae8ca))
* disable all tools in Claude Code sessions ([7fab74c](https://github.com/rynfar/meridian/commit/7fab74ca05e95124d6ea75bc95314cbcea51d118))
* disable thinking at SDK level when strip-all removes thinking beta ([#313](https://github.com/rynfar/meridian/issues/313)) ([57b5cad](https://github.com/rynfar/meridian/commit/57b5cadd093e4224082c73de2059e6e4501e8d52))
* Docker auth persistence and non-root user ([afa18f7](https://github.com/rynfar/meridian/commit/afa18f7e9973d651e0f14f1e0623c51d9c8eb0ea))
* Docker auth persistence and non-root user ([c4f58a6](https://github.com/rynfar/meridian/commit/c4f58a68d3630aed1af863df2bdc7fbf034d92eb)), closes [#15](https://github.com/rynfar/meridian/issues/15)
* eliminate proxy-async-ops flaky test in CI ([4592dfd](https://github.com/rynfar/meridian/commit/4592dfda724799a7a21a4db34c8e0c529ced6717))
* emit message_delta and message_stop before error on mid-stream failures ([#185](https://github.com/rynfar/meridian/issues/185)) ([8bd9b48](https://github.com/rynfar/meridian/commit/8bd9b48a69016a75a512c68fc9e79bbc2b2a09cd)), closes [#168](https://github.com/rynfar/meridian/issues/168)
* enable 1M context window for Sonnet models ([0e3464a](https://github.com/rynfar/meridian/commit/0e3464ab8f6f8acd2eff118f8bbd49f446d442c4))
* enable 1M context window for Sonnet models ([08dc8ff](https://github.com/rynfar/meridian/commit/08dc8ff17624cacc54a5b6cecb072a118c7f46ea)), closes [#124](https://github.com/rynfar/meridian/issues/124)
* ensure Docker entrypoint scripts are executable ([#142](https://github.com/rynfar/meridian/issues/142)) ([6888f32](https://github.com/rynfar/meridian/commit/6888f32fa0a7355f702f44b101fe0629ae1a8201))
* escape quotes in dashboard onclick handlers ([6728fc3](https://github.com/rynfar/meridian/commit/6728fc31ea1679d653a89a7ea7622807cb95a0c1))
* export TypeScript declaration files from distFix/types export ([3a50c93](https://github.com/rynfar/meridian/commit/3a50c93ce55ccd40e9554f061ac0b852ec916df6))
* extract client working directory from system prompt for remote proxy ([fbf8cfb](https://github.com/rynfar/meridian/commit/fbf8cfb2a56e478490e823e3dceedadb4646b5ef))
* extract client working directory from system prompt for remote proxy ([10279ec](https://github.com/rynfar/meridian/commit/10279ec044a04f0001bc2dc79d24eed07769f05e)), closes [#123](https://github.com/rynfar/meridian/issues/123)
* fall back from sonnet[1m] to sonnet when extra usage not enabled ([#228](https://github.com/rynfar/meridian/issues/228)) ([7104d15](https://github.com/rynfar/meridian/commit/7104d156cbdcfb9eff16f949c29df3a26914fe20)), closes [#227](https://github.com/rynfar/meridian/issues/227)
* filter MCP tool events from stream, forward only client-facing tools ([18a0280](https://github.com/rynfar/meridian/commit/18a02805680c29c96dd53788601577c78c709b33))
* force executable to node in buildQueryOptions ([6e33926](https://github.com/rynfar/meridian/commit/6e33926d65d7cd3082d17f893654ae67f20504ce))
* include mcpTools.ts in published package files ([10d8ee8](https://github.com/rynfar/meridian/commit/10d8ee8441dada2fd454328161e4471de79e9776))
* include mcpTools.ts in published package files ([5039707](https://github.com/rynfar/meridian/commit/50397077c86627a9a5103a0e69dd781cae5cd145))
* include src/plugin/ in published package files ([799e29e](https://github.com/rynfar/meridian/commit/799e29e0c0ad9357518fecdb32f7a92715f2abac))
* include system prompt context in proxy requests ([948b8fb](https://github.com/rynfar/meridian/commit/948b8fb64c6a3d6d8e7434d668334eaee78258fa))
* increase session TTL to 24 hours, verified end-to-end ([181a5fe](https://github.com/rynfar/meridian/commit/181a5fe741507291fcad3bbb64b97076f45f2ba9))
* inject agent type hints to prevent capitalization errors ([172dca1](https://github.com/rynfar/meridian/commit/172dca1b7180c25a484b53ab2d1b766dc2113c2f))
* isolate auth status tests to prevent CI flakiness ([07d8331](https://github.com/rynfar/meridian/commit/07d83311f92445922f317f60736d78dd136494e2))
* isolate profile-switch-integration tests to prevent mock leakage ([c5e8740](https://github.com/rynfar/meridian/commit/c5e87409405a33bb75bde0534379cbee80cfdca1))
* isolate session recovery tests in CI sequential run ([2812576](https://github.com/rynfar/meridian/commit/28125762285dacc0fb4900438f3af975d9faa1bd))
* isolate session recovery tests in CI sequential run ([6c905ab](https://github.com/rynfar/meridian/commit/6c905ab7a23835ef67ffd222d481da09a079a0bd))
* isolate shared store context-usage test into its own file to prevent parallel contamination ([2a1fd66](https://github.com/rynfar/meridian/commit/2a1fd66ceab736def705545994807273ed7f2dc0))
* make CLAUDE_PROXY_WORKDIR override extracted cwd ([#154](https://github.com/rynfar/meridian/issues/154)) ([#158](https://github.com/rynfar/meridian/issues/158)) ([7c68ee6](https://github.com/rynfar/meridian/commit/7c68ee64435a53c1e0fec3025e688f067f0089c0))
* make tsconfig.json optional in Docker COPY to prevent build failure ([9526f54](https://github.com/rynfar/meridian/commit/9526f54323ec6d8f2f603f9d9fd9d1e5dd227cee))
* make tsconfig.json optional in Docker COPY to prevent build failure ([fe61ebf](https://github.com/rynfar/meridian/commit/fe61ebf3ec65eae8940a71b1d5bc2ca15fb3e860)), closes [#70](https://github.com/rynfar/meridian/issues/70)
* migrate all session store tests to setSessionStoreDir ([fc8d72b](https://github.com/rynfar/meridian/commit/fc8d72be677a8cb4fdcb734cb8ad5b83626ce5ea))
* mock Date.now in pruning test to prevent CI failure ([5ca8653](https://github.com/rynfar/meridian/commit/5ca8653a854960ef2998c3850d804e6a192ab10f))
* mock Date.now in pruning test to prevent flaky CI failure ([ea56c74](https://github.com/rynfar/meridian/commit/ea56c74ebeaa6275daa43a5aba6892c5f78558f7))
* move clearSessionCache to afterEach in shared store test to avoid wiping store before lookup ([3fe65fb](https://github.com/rynfar/meridian/commit/3fe65fb40df71773ffc14ce02f91a7f234525d0f))
* move npm publish into release-please workflow ([82db07c](https://github.com/rynfar/meridian/commit/82db07c07bf87bfc69ae08cc8f24c007408ad3ed))
* move npm publish into release-please workflow ([f7c4b2c](https://github.com/rynfar/meridian/commit/f7c4b2c08a6993d20239e63b9fb668017577ab32))
* narrow event type before translateAnthropicSseEvent to satisfy tsc ([8417623](https://github.com/rynfar/meridian/commit/8417623a7404915eb16103429b892d44bae4d310))
* npm publish with automation token ([230b185](https://github.com/rynfar/meridian/commit/230b185a4b75dff8826d1a63bffbc975502c7d4c))
* only block tools with no OpenCode equivalent ([cc73e9e](https://github.com/rynfar/meridian/commit/cc73e9eac063ac22053e84c9244dc9c8de6a2a0e)), closes [#35](https://github.com/rynfar/meridian/issues/35)
* only send new messages on resume, not full history ([b1e101b](https://github.com/rynfar/meridian/commit/b1e101b0dec5056fe1df18f23adebc4734c2230c))
* only send new messages on resume, not full history ([5dcbae3](https://github.com/rynfar/meridian/commit/5dcbae3917070a4b5fe3db1fd480b96bfd6c883a)), closes [#49](https://github.com/rynfar/meridian/issues/49)
* OpenCode auto-detection, adapter telemetry, pi adapter improvements ([13bd6cd](https://github.com/rynfar/meridian/commit/13bd6cd792282fdd575e7fc92bf72fbe2ee547f9))
* optimize Docker layer ordering to cache dependencies ([dd4351a](https://github.com/rynfar/meridian/commit/dd4351ad52f1a558ed143595a9fffa8ae8a449c9))
* optimize Docker layer ordering to cache dependencies ([8f29948](https://github.com/rynfar/meridian/commit/8f2994844abc9413abfcd9faf96767d1eadad8f4)), closes [#125](https://github.com/rynfar/meridian/issues/125)
* optimize docker-compose with lightweight init and dedup config ([a737190](https://github.com/rynfar/meridian/commit/a737190449d1e0feaa05c6b6d23c1affda05e08f))
* optimize Dockerfile with multi-stage build and node:22-slim runtime ([679ceef](https://github.com/rynfar/meridian/commit/679ceefd2f7f74a596959d3b64a7d5cf4de06737))
* pass OpenCode system prompt via SDK appendSystemPrompt ([1375a7e](https://github.com/rynfar/meridian/commit/1375a7ed32740cca5e7fc25397e7ac5f79d9e8e8))
* pass OpenCode system prompt via SDK appendSystemPrompt ([9ff630c](https://github.com/rynfar/meridian/commit/9ff630c0dca72525cc157652a4c2409c2e9d1e84)), closes [#74](https://github.com/rynfar/meridian/issues/74)
* pass system prompt via appendSystemPrompt instead of merging into prompt ([2b55399](https://github.com/rynfar/meridian/commit/2b5539919de9d538e142b0d5b81f83ef9d513a90))
* pass systemContext to storeSession for consistent fingerprinting ([055b025](https://github.com/rynfar/meridian/commit/055b02571c985c979c90deb491894b863fa9832d))
* pass systemContext to storeSession for consistent fingerprinting ([617530d](https://github.com/rynfar/meridian/commit/617530daa216daa916d72c5a612c8ee574ceff74))
* pass working directory to SDK for correct system prompt ([c0a3120](https://github.com/rynfar/meridian/commit/c0a3120d3f5db54a429ca759017f5838ff94c33f))
* pass working directory to SDK query for correct system prompt ([d7bfc42](https://github.com/rynfar/meridian/commit/d7bfc4267dcc70809ee341ed7fed576c21297c13)), closes [#18](https://github.com/rynfar/meridian/issues/18)
* passthrough mode tool_use broken for multi-turn and streaming ([#207](https://github.com/rynfar/meridian/issues/207)) ([ae2e941](https://github.com/rynfar/meridian/commit/ae2e941d0c47ad35b7dcd4b07c114aabb31be3a1))
* prefer system claude binary over cli.js when not running under bun ([#217](https://github.com/rynfar/meridian/issues/217)) ([88a3eff](https://github.com/rynfar/meridian/commit/88a3eff1bf6e978d3442e8738982425a8470c5d6))
* prevent @hono/node-server from overriding global Response/Request ([#141](https://github.com/rynfar/meridian/issues/141)) ([64b9a1d](https://github.com/rynfar/meridian/commit/64b9a1d01034de1ffb60fe0ddfb57d4c1916056b))
* prevent cross-project session contamination in fingerprint cache ([93ef050](https://github.com/rynfar/meridian/commit/93ef05030825f2668e49063d5991e188af483f5f))
* prevent empty/failed streaming responses in OpenCode proxy ([da170e7](https://github.com/rynfar/meridian/commit/da170e7f1931340d9587a68c1fc1c24b6a5a52e8))
* prevent env var loop and MCP server transport reuse with SDK &gt;=0.2.81 ([b20dfee](https://github.com/rynfar/meridian/commit/b20dfee5658738716fa329279a1f4f712aff8d90))
* prevent env var loop and MCP server transport reuse with SDK &gt;=0.2.81 ([b3f3ad6](https://github.com/rynfar/meridian/commit/b3f3ad6b3bb7ccd7fa76746987c2ef944c780690))
* prevent false positives in file changes extraction from bash commands ([#236](https://github.com/rynfar/meridian/issues/236)) ([0464024](https://github.com/rynfar/meridian/commit/04640245945870126d1163acaeb4eb29acf52779))
* **proxy:** add LRU eviction to bound session cache growth ([661f007](https://github.com/rynfar/meridian/commit/661f007300fd5ea1893a1147f3761021efd9318f))
* **proxy:** add LRU eviction to bound session cache growth ([93d7959](https://github.com/rynfar/meridian/commit/93d7959ffbfce0d44312f3d1cc4325fabfdf028a))
* **proxy:** convert blocking execSync calls to async ([fb79545](https://github.com/rynfar/meridian/commit/fb795457649653375a5122d9e3deebb8d86251df))
* **proxy:** convert blocking execSync calls to async ([e59637f](https://github.com/rynfar/meridian/commit/e59637f04728cafc5845a872c22bd7504723d9d5))
* queue concurrent streaming requests to avoid ~60s delay ([fb30a48](https://github.com/rynfar/meridian/commit/fb30a489abccb917a30c09d85c908f90a30143ee))
* queue concurrent streaming requests to avoid ~60s delay ([054dd2c](https://github.com/rynfar/meridian/commit/054dd2cc6499b51c032ccbe7a08937dbe49e51ff))
* rate-limit retry with backoff and auth status resilience ([#156](https://github.com/rynfar/meridian/issues/156)) ([f0dd8dd](https://github.com/rynfar/meridian/commit/f0dd8ddc826bc8ea5218e42e9c3619775150001d))
* redesign session management with per-message hashing, SDK-native undo, and compaction survival ([f1a7e7b](https://github.com/rynfar/meridian/commit/f1a7e7b6785a3d5b32d2e091e467d93b89862e39))
* redesign session management with per-message hashing, SDK-native undo, and compaction survival ([291e20f](https://github.com/rynfar/meridian/commit/291e20f93f91dfe8942c84a38847926b20db7598))
* reduce token overhead in passthrough mode ([#191](https://github.com/rynfar/meridian/issues/191)) ([98e8f9b](https://github.com/rynfar/meridian/commit/98e8f9b2689ad9cda4d1db511cb1fd38ee44e919))
* remap block indices across multi-turn streaming responses ([#153](https://github.com/rynfar/meridian/issues/153)) ([#159](https://github.com/rynfar/meridian/issues/159)) ([39f09ca](https://github.com/rynfar/meridian/commit/39f09cacbbc272ebf23364400a4a60489b84a7d4))
* remove bun install from publish job ([966b2ea](https://github.com/rynfar/meridian/commit/966b2ea8a06f4dc12dd4f0f19be94b3539b83dfd))
* remove bun install from publish job ([cd36411](https://github.com/rynfar/meridian/commit/cd36411193af22e779638232427dd8c49f8926e0))
* remove duplicate cleanup timer and stop re-throwing in error event handler ([ae7404a](https://github.com/rynfar/meridian/commit/ae7404af675599de2ce4159bf82ed148b6104bb8))
* remove Hono type leak from public API and fix exports ([1764596](https://github.com/rynfar/meridian/commit/17645967e0bfa993c118206b1cb672ac53cc77b0))
* remove mock.module leak that breaks session store tests ([576bbe2](https://github.com/rynfar/meridian/commit/576bbe2326aa6f6b7bc53764029940218e1d8b17))
* remove mock.module leak that breaks session store tests ([795fade](https://github.com/rynfar/meridian/commit/795fadee02e18a55f0b7e661640167b485de571f))
* replace global claude-code install with SDK cli.js shim in Dockerfile ([5391f14](https://github.com/rynfar/meridian/commit/5391f140bfb9262da2b387d841ffb0b5384627f7))
* replace time-based session TTL with durable count-bounded storage ([121e82d](https://github.com/rynfar/meridian/commit/121e82d95b6b84f3b6ad46d116cdc6ee8bdfe029))
* replace time-based session TTL with durable count-bounded storage ([71b2cc7](https://github.com/rynfar/meridian/commit/71b2cc7661f407c827a43b5cc1f66885c7d25041)), closes [#99](https://github.com/rynfar/meridian/issues/99)
* replace ubuntu base image with multi-stage node:22 build to fix Docker build failures ([1702a15](https://github.com/rynfar/meridian/commit/1702a15ea5ff58149bc7cceb670cf37a6baae0c4))
* resolve Claude executable path and enable true SSE streaming ([d95bacb](https://github.com/rynfar/meridian/commit/d95bacbc0b2a60f78e11086d9979ff1374383b78))
* resolve UID mismatch between claude user and docker-compose init volume ([b8da7b4](https://github.com/rynfar/meridian/commit/b8da7b4c1ad3b0fa2e38c30024aa44fbc87c761c))
* resolve UID mismatch between claude user and docker-compose init volume ([7e353ad](https://github.com/rynfar/meridian/commit/7e353adf840f94fb27d9a59cd3659e5dbceb207d))
* respect client stream parameter in passthrough adapter ([#254](https://github.com/rynfar/meridian/issues/254)) ([1ec2abb](https://github.com/rynfar/meridian/commit/1ec2abbc0f6196fda79ba6ce631e5829e06d0b7e))
* restore concurrency queue, idle timeout, and Docker crash recovery ([7270b47](https://github.com/rynfar/meridian/commit/7270b47451c0a6859ab815df1df0b1def4583842))
* restore MCP tools with bypassPermissions for correct tool execution ([d25e45d](https://github.com/rynfar/meridian/commit/d25e45d0ce05018840db76d13401eda9ef70cfa9))
* retry as fresh session when undo hits stale UUID ([#146](https://github.com/rynfar/meridian/issues/146)) ([67442c4](https://github.com/rynfar/meridian/commit/67442c42442af1651306f92b9eb2fa003ac29b77)), closes [#140](https://github.com/rynfar/meridian/issues/140)
* revert to Bun.serve, document known concurrent crash ([ecbaec2](https://github.com/rynfar/meridian/commit/ecbaec2b779ea8a0fa6b92f9f684a638ef98b128))
* run MCP tools in the caller project directory ([25767ea](https://github.com/rynfar/meridian/commit/25767ea8a6979dfed41e378caaac4e0dec04ac55))
* run proxy-extra-usage-fallback in isolation to prevent mock leak ([287dd9a](https://github.com/rynfar/meridian/commit/287dd9a87676a642bcc3b87b8474a37dbb6cc5c3))
* run session store tests sequentially to avoid shared module state ([bb4555c](https://github.com/rynfar/meridian/commit/bb4555c40c4d61537ae41525af20fa149dc9de87))
* session store test race condition on CI ([90f927d](https://github.com/rynfar/meridian/commit/90f927d8f0821ad7ed2548455fa96001d08510d6))
* **session-store:** add file locking and error logging ([b996a81](https://github.com/rynfar/meridian/commit/b996a81a8b8e9cb4775b584358ae16baa6aae6e8))
* **session-store:** add file locking for concurrent access safety ([10c9a3c](https://github.com/rynfar/meridian/commit/10c9a3c047978fe2e98d291254919bd992461218))
* show friendly error message when port is already in use ([7b9d96a](https://github.com/rynfar/meridian/commit/7b9d96a29cfc54ee7e9c288a4a0fa759bc51ed40)), closes [#16](https://github.com/rynfar/meridian/issues/16)
* skip file locking in session store tests ([875e136](https://github.com/rynfar/meridian/commit/875e136091ff4521364429c13db2a25907777b4a))
* skip labeling in release-please to avoid stale PR node errors ([7212318](https://github.com/rynfar/meridian/commit/72123181228b71ad2cbc6694dfac3989597dac7c))
* skip system context and assistant messages on resume ([1698713](https://github.com/rynfar/meridian/commit/1698713c0206716647e51392f056cb1aabb05f74))
* stabilize fingerprint resume by removing volatile systemContext and normalizing content format ([3256aac](https://github.com/rynfar/meridian/commit/3256aacd32528f1d82e4298306e12d31296a9ef3))
* stabilize fingerprint resume by removing volatile systemContext and normalizing content format ([be88868](https://github.com/rynfar/meridian/commit/be88868a21da4239644af5c405de12f4f970ce5f)), closes [#111](https://github.com/rynfar/meridian/issues/111)
* strip anthropic-beta headers for Max subscriptions to prevent extra usage billing ([#281](https://github.com/rynfar/meridian/issues/281)) ([9c673c0](https://github.com/rynfar/meridian/commit/9c673c066682b0f43048ff1d0b70ade99f34ddb1)), closes [#278](https://github.com/rynfar/meridian/issues/278)
* strip thinking blocks and suppress Turn 2 prose in passthrough mode ([1a98fe0](https://github.com/rynfar/meridian/commit/1a98fe05975ef22e37d2266b7dd111881b8e6fb3))
* support running as root (Docker, Unraid, NAS) ([#256](https://github.com/rynfar/meridian/issues/256)) ([7dd0599](https://github.com/rynfar/meridian/commit/7dd0599e919295e467e7cab28d1716da5fb46dc1))
* surface MERIDIAN_SONNET_MODEL hint on 1m rate limit errors ([9d4611c](https://github.com/rynfar/meridian/commit/9d4611c6b7198241cad406aebaa91a7148738e78))
* treat identical message replay as diverged, not continuation ([c819b4e](https://github.com/rynfar/meridian/commit/c819b4ec5bf2452f1eddb76ee99fd123caa52a1a))
* treat identical message replay as diverged, not continuation ([465eb19](https://github.com/rynfar/meridian/commit/465eb194c41e0790947e735dfc5a291b34f7e494)), closes [#171](https://github.com/rynfar/meridian/issues/171)
* trigger npm publish with token ([c603363](https://github.com/rynfar/meridian/commit/c60336316102e440c22164eb5656a8142cea4cf0))
* update runCli test mock to match ProxyInstance shape ([29429f2](https://github.com/rynfar/meridian/commit/29429f25d9d4481a50c0de0934c95996d3a6343d))
* update SDK and fix streaming to filter tool_use blocks ([ae4d7ea](https://github.com/rynfar/meridian/commit/ae4d7ea4614f5f0774d505385b6248dbcbc65bc5))
* use dynamic import for sessionStore in test to share singleton with server ([548ecc1](https://github.com/rynfar/meridian/commit/548ecc1a9336ca02a1d86099c697e855a2393124))
* use envBool() for passthrough detection — Boolean('0') was truthy ([#261](https://github.com/rynfar/meridian/issues/261)) ([41d37da](https://github.com/rynfar/meridian/commit/41d37da234f5282020b2bc9915fef3ec453cff8d))
* use MERIDIAN_SESSION_DIR env var in shared store test for parallel-safe isolation ([43d1de6](https://github.com/rynfar/meridian/commit/43d1de6eb74802c5bebf34c3244e0ba998c48f36))
* use positional comparison in lineage overlap to prevent false compaction ([#283](https://github.com/rynfar/meridian/issues/283)) ([85b5cd7](https://github.com/rynfar/meridian/commit/85b5cd7e9f6422a149b943918836b6a3baac60ff))
* use positional comparison in lineage overlap to prevent false compaction ([#283](https://github.com/rynfar/meridian/issues/283)) ([1450cbd](https://github.com/rynfar/meridian/commit/1450cbd9f0513bd57b04df6d613d044af175ceaa))
* use subscription type to determine sonnet model variant ([#139](https://github.com/rynfar/meridian/issues/139)) ([7aee13c](https://github.com/rynfar/meridian/commit/7aee13c6f2e766dab77924138c35ce5d96efa778))
* write promptYesNo prompt to stderr so it shows in terminal ([#301](https://github.com/rynfar/meridian/issues/301)) ([099a716](https://github.com/rynfar/meridian/commit/099a7160577108cc1cfedc6dcec8f94cf6eb0422))

## [1.33.0](https://github.com/rynfar/meridian/compare/meridian-v1.32.0...meridian-v1.33.0) (2026-04-08)


### Features

* add build pipeline for npm publishing, remove runtime Bun dependency ([4f62897](https://github.com/rynfar/meridian/commit/4f6289729608dad3bcf9e89833bc59506fe89efa))
* add diagnostic log viewer to telemetry dashboard ([d7ab690](https://github.com/rynfar/meridian/commit/d7ab690236f08e6f5c2cba9d043666a7efe8d33f))
* add env var to disable file change summaries ([#209](https://github.com/rynfar/meridian/issues/209)) ([374293f](https://github.com/rynfar/meridian/commit/374293feab42d554cf7dd41df377ac9e1d6a2c50))
* add favicon to telemetry dashboard ([#238](https://github.com/rynfar/meridian/issues/238)) ([52d2c09](https://github.com/rynfar/meridian/commit/52d2c0971a90e09c019c9a361f8407101493dad4))
* add ForgeCode agent adapter ([#315](https://github.com/rynfar/meridian/issues/315)) ([bb7d8e3](https://github.com/rynfar/meridian/commit/bb7d8e39db00542cda3b2c7b2ab41df302610a3c))
* add LiteLLM passthrough adapter ([#215](https://github.com/rynfar/meridian/issues/215)) ([beb5a5b](https://github.com/rynfar/meridian/commit/beb5a5bd0f7c38622d335b0711afb15ca93b8b4c))
* add live smoke tests + message validation ([#226](https://github.com/rynfar/meridian/issues/226)) ([8bc83fc](https://github.com/rynfar/meridian/commit/8bc83fc33c8ce0744884b78ba8b6c92f1484e7e3))
* add OpenAI-compatible /v1/chat/completions and /v1/models endpoints ([#234](https://github.com/rynfar/meridian/issues/234)) ([16a62b4](https://github.com/rynfar/meridian/commit/16a62b4f6a29f2dc8a1edc1590d401986fa51fe1))
* add pi coding agent adapter ([#259](https://github.com/rynfar/meridian/issues/259)) ([b20585f](https://github.com/rynfar/meridian/commit/b20585f8287a56fb62e54a1e4d4ccf2e7f35033b))
* add proxyOverheadMs metric to telemetry ([5c573b1](https://github.com/rynfar/meridian/commit/5c573b1b3c95a9a30e4cc77408ec08e47e4a2c24))
* add proxyOverheadMs metric to telemetry ([049063e](https://github.com/rynfar/meridian/commit/049063ee9df27ca3a100e9eb9e3eeba367560eaa)), closes [#104](https://github.com/rynfar/meridian/issues/104)
* add request debug logging for tool loop visibility ([0051d60](https://github.com/rynfar/meridian/commit/0051d601d923cd0775fcde88d488d399ba915e63))
* add session resume support for conversation continuity ([c40ff63](https://github.com/rynfar/meridian/commit/c40ff63149db52c68ebde816aaf13546cfd2d27f))
* add tabbed layout to telemetry dashboard ([6800ea5](https://github.com/rynfar/meridian/commit/6800ea56e6a09744f50e24ca12a0b40ae50c6abf))
* add telemetry dashboard with request performance tracking ([def290f](https://github.com/rynfar/meridian/commit/def290f975ed8c1229ecde13d9c1742142ce2e78))
* add telemetry dashboard with request performance tracking ([79c04a2](https://github.com/rynfar/meridian/commit/79c04a2179690e857c1e8998d4ea1b432d7a3082)), closes [#81](https://github.com/rynfar/meridian/issues/81)
* Claude Max proxy for OpenCode ([b9df612](https://github.com/rynfar/meridian/commit/b9df6121564b90b3dbbf821f981d67851d7a4e1e))
* clear error messages for auth failures and SDK crashes ([4e21e9a](https://github.com/rynfar/meridian/commit/4e21e9a735a90620806253e6db410b36895708b4))
* concurrency control, auto-restart supervisor, error handling ([318ca75](https://github.com/rynfar/meridian/commit/318ca751e3d1c6af1d7c29a86744da959b47e386))
* Crush (Charm) agent adapter with full E2E test suite ([#183](https://github.com/rynfar/meridian/issues/183)) ([7395b1f](https://github.com/rynfar/meridian/commit/7395b1fc91d67274c7dbf0ef695dd6ef51608e85))
* deferred tool loading with auto-defer for large tool sets ([#310](https://github.com/rynfar/meridian/issues/310)) ([f3c3230](https://github.com/rynfar/meridian/commit/f3c323029054496b6b5cb4e56c78c0ae4c61a62f)), closes [#303](https://github.com/rynfar/meridian/issues/303)
* detect rate-limited accounts and fall back from 1m models ([#149](https://github.com/rynfar/meridian/issues/149)) ([1b56c0b](https://github.com/rynfar/meridian/commit/1b56c0b02b7de1f7ac6f04dc27f72a23949f43ab))
* Docker support and README install options ([cfb8396](https://github.com/rynfar/meridian/commit/cfb8396878ab7194ab5c8039e6a0c7abb68368a0))
* Docker support and README install options ([d61670e](https://github.com/rynfar/meridian/commit/d61670eaa7ec2004743cf505ceffd359dc11166b)), closes [#15](https://github.com/rynfar/meridian/issues/15)
* Droid (Factory AI) agent adapter ([#181](https://github.com/rynfar/meridian/issues/181)) ([b07d2d4](https://github.com/rynfar/meridian/commit/b07d2d45a12b4e1a91ed49a6df2e040c2fd3fba0))
* enable 1M context window for Opus models ([e23afba](https://github.com/rynfar/meridian/commit/e23afba9e0936fe814bcd31e162512571e9805a6))
* enable concurrent requests for subagent support (Phase 3) ([34452a3](https://github.com/rynfar/meridian/commit/34452a332c91c047812b0073b576807d1c106dfd))
* error classification, health endpoint, and startup auth check ([43a80f1](https://github.com/rynfar/meridian/commit/43a80f1754499830e1e85adbd82eb65bb0212b42))
* export TypeScript declarations from dist ([cd06761](https://github.com/rynfar/meridian/commit/cd06761b761b3196df2db47c12e32956c4f82e4c))
* file change visibility in responses ([#189](https://github.com/rynfar/meridian/issues/189)) ([#192](https://github.com/rynfar/meridian/issues/192)) ([9112d4a](https://github.com/rynfar/meridian/commit/9112d4a01b55c13e0dcb2b6dba4c5ec713f2c65a))
* forward tool_use blocks to clients (Phase 1) ([6042cd7](https://github.com/rynfar/meridian/commit/6042cd70f79bb1a7c66ca0f5e091ee19dd28a256))
* fuzzy match agent names for reliable subagent delegation ([fec9516](https://github.com/rynfar/meridian/commit/fec9516b55341461c19129e94d3cc7d316876d71))
* fuzzy match agent names to fix invalid subagent_type values ([5364124](https://github.com/rynfar/meridian/commit/53641241bee09f7aa11ba0da7c235cd68c54d190))
* multi-profile support — switch Claude accounts without restarting ([#279](https://github.com/rynfar/meridian/issues/279)) ([7752413](https://github.com/rynfar/meridian/commit/7752413d5e9d3a81306893d50ff43f1c9d371318))
* multimodal content support (images, documents, files) ([0e6fc7a](https://github.com/rynfar/meridian/commit/0e6fc7ac6ef894a86d05fcd665a992816ba86139))
* multimodal content support (images, documents, files) ([bc072cb](https://github.com/rynfar/meridian/commit/bc072cbcbb18521328cc1e5309016f197d9d0040))
* passthrough mode for multi-model agent delegation ([4836a48](https://github.com/rynfar/meridian/commit/4836a48889a110050e5ffdbc6fabf4a547e30c95))
* passthrough mode for multi-model agent delegation ([a74ced9](https://github.com/rynfar/meridian/commit/a74ced9350be19a9916c13a944540135d9c4eabb)), closes [#21](https://github.com/rynfar/meridian/issues/21)
* passthrough SDK params (effort, thinking, taskBudget, betas) + usage logging ([#222](https://github.com/rynfar/meridian/issues/222)) ([533323c](https://github.com/rynfar/meridian/commit/533323cb067708b132691ff3713e922dafced0d9))
* per-terminal proxy launcher and shared session store ([836102c](https://github.com/rynfar/meridian/commit/836102cb8d9b36acc88e3d4e19d753df0515020c))
* per-terminal proxy launcher and shared session store ([d2ace88](https://github.com/rynfar/meridian/commit/d2ace88a927b225a148bc5e4239b779d3ddf6a78))
* PreToolUse hook for reliable subagent delegation ([01df852](https://github.com/rynfar/meridian/commit/01df852ef0d1ffd0bb888f2d6c0e392933c52b5e))
* register OpenCode tools as MCP tools in passthrough mode ([e683539](https://github.com/rynfar/meridian/commit/e6835398611374ca924d9e389d64c27ca5ce88c5))
* register SDK agent definitions from OpenCode's Task tool ([afa480f](https://github.com/rynfar/meridian/commit/afa480f2c0d39c1c88fec721137615f93e1a9d13))
* remove internal MCP tools, use maxTurns: 1 (Phase 2) ([a740574](https://github.com/rynfar/meridian/commit/a740574e1a91bb78fab8f7c717b3c16285ab0fb4))
* restore MCP tool federation for multi-turn agent sessions ([099a830](https://github.com/rynfar/meridian/commit/099a830ca7f48d060db4acd923cebee68a3e7fd0))
* session recovery logging and endpoint for conversation restoration ([#283](https://github.com/rynfar/meridian/issues/283)) ([781e302](https://github.com/rynfar/meridian/commit/781e302f3b99d8443ca2fff711c274d3a2c9c335))
* session resume support for conversation continuity ([1e98be0](https://github.com/rynfar/meridian/commit/1e98be0f8ffb9ff1c4d0d2c244c84a34b2504f32))
* show client model version in telemetry ([f77095f](https://github.com/rynfar/meridian/commit/f77095ff8ca8901bd2370b2735772102854a565a))
* show client model version in telemetry ([f3b8aa0](https://github.com/rynfar/meridian/commit/f3b8aa0bf5a53b44a137d0be2c5177a1dc8ab2ed)), closes [#169](https://github.com/rynfar/meridian/issues/169)
* subagent model selection via x-opencode-agent-mode header ([#235](https://github.com/rynfar/meridian/issues/235)) ([bfcd7a9](https://github.com/rynfar/meridian/commit/bfcd7a97c306b2e5b4b42d0597d32d4486911397))
* telemetry diagnostic log viewer with tabbed dashboard ([94f6c8b](https://github.com/rynfar/meridian/commit/94f6c8bf30ddc31f384efe0c481168b6ddf305e9))
* token telemetry, anomaly detection, passthrough default + thinking blocks ([#306](https://github.com/rynfar/meridian/issues/306)) ([44fcf14](https://github.com/rynfar/meridian/commit/44fcf143b838926a7bc2ce8371b6e04353cf141e))
* transparent API proxy with full tool execution and subagent support ([96be81c](https://github.com/rynfar/meridian/commit/96be81cb0f2e0420ad84b0b762bd0acf9832191e))
* true concurrent SDK sessions (no serialization) ([6dd5aa0](https://github.com/rynfar/meridian/commit/6dd5aa02132bd94257a1b400bd78047bd5fc851b))
* use PreToolUse hook for agent name correction (replaces stream hacks) ([7cb37b6](https://github.com/rynfar/meridian/commit/7cb37b66051b26058baf500da035ac600f51b8b9))
* validate passthrough architecture concept ([deed3db](https://github.com/rynfar/meridian/commit/deed3dbf1b3bfc42f80a0983e6ea5094e09ae2d6))


### Bug Fixes

* add --version and --help flags to CLI ([#196](https://github.com/rynfar/meridian/issues/196)) ([029d049](https://github.com/rynfar/meridian/commit/029d04936cead82fd845d048fcd3dfb2b286c181))
* add missing hasDeferredTools to test helpers for typecheck ([c3c596c](https://github.com/rynfar/meridian/commit/c3c596c7d6e3dbd41289dbc5d09afe43b8b0b319))
* add NPM_TOKEN to publish workflow ([8339bb0](https://github.com/rynfar/meridian/commit/8339bb09d258f54df6dbd96df96192ec25f20b37))
* add path parameter fallback in OpenCode file change tracking ([#253](https://github.com/rynfar/meridian/issues/253)) ([959a84e](https://github.com/rynfar/meridian/commit/959a84e9cfdb12a6bb47c752a468c6983fe20042))
* add SSE heartbeat to prevent connection resets ([194fd51](https://github.com/rynfar/meridian/commit/194fd51e2fdf375cbac06fbfcf634800adab5d72))
* add SSE heartbeat to prevent connection resets ([ec7120d](https://github.com/rynfar/meridian/commit/ec7120d22eef490e146530e5d66c1d90b055d0b5)), closes [#1](https://github.com/rynfar/meridian/issues/1)
* add workingDirectory to fingerprint hash for cross-project isolation ([69cfa1a](https://github.com/rynfar/meridian/commit/69cfa1af4f22229494bcc1c3f1cd13dcbe54280a)), closes [#111](https://github.com/rynfar/meridian/issues/111)
* allow 3 turns in passthrough resume to prevent max-turns error ([#308](https://github.com/rynfar/meridian/issues/308)) ([af4d7e0](https://github.com/rynfar/meridian/commit/af4d7e055ba563ad3e19beb0e237f67574c33dae))
* allow configuring MCP tool working directory via env var ([b4d7d74](https://github.com/rynfar/meridian/commit/b4d7d740658fe70602b4db8d62c15af5ecb34b28))
* allow-list safe anthropic-beta headers on claude-max profiles ([#293](https://github.com/rynfar/meridian/issues/293)) ([f28f074](https://github.com/rynfar/meridian/commit/f28f074e24714e6b3912060eb0e9362aebf66947)), closes [#278](https://github.com/rynfar/meridian/issues/278)
* auto-refresh expired OAuth token inline on 401 ([#230](https://github.com/rynfar/meridian/issues/230)) ([fd377a3](https://github.com/rynfar/meridian/commit/fd377a37257146b9bede11b07b64d10c5727fc9c))
* block all Claude Code-only tools in passthrough mode ([92fbe7b](https://github.com/rynfar/meridian/commit/92fbe7bd6ade265d70726c672ff9f4c119d42d3d)), closes [#35](https://github.com/rynfar/meridian/issues/35)
* block Claude Code-only tools in passthrough mode ([c06d1ea](https://github.com/rynfar/meridian/commit/c06d1ea0ecbaaac984c129d3121185badcd1de7f)), closes [#35](https://github.com/rynfar/meridian/issues/35)
* block CLAUDE_CODE_ONLY_TOOLS in normal (non-passthrough) mode ([54839b2](https://github.com/rynfar/meridian/commit/54839b2b512e7172b0973de1596287505980fe74))
* block CLAUDE_CODE_ONLY_TOOLS in normal (non-passthrough) mode ([46be89a](https://github.com/rynfar/meridian/commit/46be89aae0be674d94111b2b9bb597363ec25463))
* block SDK built-in tools, enforce MCP-only tool execution ([ca1f8e1](https://github.com/rynfar/meridian/commit/ca1f8e163b6f00f047a709a2d9b4ea581be0d6a9))
* block SDK tools with schema-incompatible OpenCode equivalents ([5bfd10f](https://github.com/rynfar/meridian/commit/5bfd10f9b4b0900954b17c153846cf9f2f79b292))
* cache failed auth status lookups to avoid repeated exec calls ([#145](https://github.com/rynfar/meridian/issues/145)) ([4a79701](https://github.com/rynfar/meridian/commit/4a7970109586b7eb07907eb547c40bcb9c7867ca))
* capture subprocess stderr to surface real exit-code-1 failures ([#213](https://github.com/rynfar/meridian/issues/213)) ([40eeda7](https://github.com/rynfar/meridian/commit/40eeda7c0219213c29f72ce84b44a2676e7442b3))
* CI workflow must use npm test, not bun test ([1644484](https://github.com/rynfar/meridian/commit/1644484b1990adc401a9e8b01d4cd4e41e5df193))
* concurrent requests with auto-restart supervisor ([1a8f695](https://github.com/rynfar/meridian/commit/1a8f6951437aeea6ea70c75c382c2d4c0bd582e5))
* correct cache hit rate percentage in stderr usage log ([#320](https://github.com/rynfar/meridian/issues/320)) ([ea2aa8b](https://github.com/rynfar/meridian/commit/ea2aa8b3389138562564e70e1c3039f249afe5f4))
* correct ci.yml YAML (remove stray XML artifact) ([#251](https://github.com/rynfar/meridian/issues/251)) ([207d8a3](https://github.com/rynfar/meridian/commit/207d8a3ccc55dc53d15c885d805097bd4a273ea0))
* deduplicate message_start/stop events in multi-turn streaming ([23a0044](https://github.com/rynfar/meridian/commit/23a0044bc4d06be97b002e83438b951c04d2251b)), closes [#20](https://github.com/rynfar/meridian/issues/20)
* deduplicate streaming events for cleaner multi-turn responses ([b98b2dd](https://github.com/rynfar/meridian/commit/b98b2dd130acc464845f718177217ce66ce53a2f))
* deduplicate tool_use blocks in streaming passthrough mode ([f8238b9](https://github.com/rynfar/meridian/commit/f8238b9e45f47da9c6ca0eaa3b812199dde800f6))
* deduplicate tool_use blocks in streaming passthrough mode ([0007887](https://github.com/rynfar/meridian/commit/000788786ed8a9d98a9ced2ad75ac36a8f6cc4d3)), closes [#69](https://github.com/rynfar/meridian/issues/69)
* default sonnet to 200k — sonnet[1m] requires Extra Usage on Max ([#255](https://github.com/rynfar/meridian/issues/255)) ([e629d6c](https://github.com/rynfar/meridian/commit/e629d6cbbdcf2716a7379c33c242b2d51d2eedd3))
* default to non-streaming (JSON) when stream field is omitted ([#241](https://github.com/rynfar/meridian/issues/241)) ([f9f4b6f](https://github.com/rynfar/meridian/commit/f9f4b6ff3a53a13a09b1cd341b39bf88be8e9fad))
* deny Task tool retries via canUseTool callback ([8b1a8b0](https://github.com/rynfar/meridian/commit/8b1a8b0b4fb229b5e7743f8a839eba5ab6111f3b))
* detect conversation divergence (undo/edit) via lineage hashing ([ced5819](https://github.com/rynfar/meridian/commit/ced58192a0af583db2e01311f80d7db6ed8908e6))
* detect conversation divergence (undo/edit) via lineage hashing ([a09558a](https://github.com/rynfar/meridian/commit/a09558a789ce7b133021f43c3ec3ec85f71014b5)), closes [#86](https://github.com/rynfar/meridian/issues/86)
* deterministically normalize agent names in task tool_use blocks ([64133e1](https://github.com/rynfar/meridian/commit/64133e1928836faf3d5347188183e540209ae8ca))
* disable all tools in Claude Code sessions ([7fab74c](https://github.com/rynfar/meridian/commit/7fab74ca05e95124d6ea75bc95314cbcea51d118))
* disable thinking at SDK level when strip-all removes thinking beta ([#313](https://github.com/rynfar/meridian/issues/313)) ([57b5cad](https://github.com/rynfar/meridian/commit/57b5cadd093e4224082c73de2059e6e4501e8d52))
* Docker auth persistence and non-root user ([afa18f7](https://github.com/rynfar/meridian/commit/afa18f7e9973d651e0f14f1e0623c51d9c8eb0ea))
* Docker auth persistence and non-root user ([c4f58a6](https://github.com/rynfar/meridian/commit/c4f58a68d3630aed1af863df2bdc7fbf034d92eb)), closes [#15](https://github.com/rynfar/meridian/issues/15)
* eliminate proxy-async-ops flaky test in CI ([4592dfd](https://github.com/rynfar/meridian/commit/4592dfda724799a7a21a4db34c8e0c529ced6717))
* emit message_delta and message_stop before error on mid-stream failures ([#185](https://github.com/rynfar/meridian/issues/185)) ([8bd9b48](https://github.com/rynfar/meridian/commit/8bd9b48a69016a75a512c68fc9e79bbc2b2a09cd)), closes [#168](https://github.com/rynfar/meridian/issues/168)
* enable 1M context window for Sonnet models ([0e3464a](https://github.com/rynfar/meridian/commit/0e3464ab8f6f8acd2eff118f8bbd49f446d442c4))
* enable 1M context window for Sonnet models ([08dc8ff](https://github.com/rynfar/meridian/commit/08dc8ff17624cacc54a5b6cecb072a118c7f46ea)), closes [#124](https://github.com/rynfar/meridian/issues/124)
* ensure Docker entrypoint scripts are executable ([#142](https://github.com/rynfar/meridian/issues/142)) ([6888f32](https://github.com/rynfar/meridian/commit/6888f32fa0a7355f702f44b101fe0629ae1a8201))
* escape quotes in dashboard onclick handlers ([6728fc3](https://github.com/rynfar/meridian/commit/6728fc31ea1679d653a89a7ea7622807cb95a0c1))
* export TypeScript declaration files from distFix/types export ([3a50c93](https://github.com/rynfar/meridian/commit/3a50c93ce55ccd40e9554f061ac0b852ec916df6))
* extract client working directory from system prompt for remote proxy ([fbf8cfb](https://github.com/rynfar/meridian/commit/fbf8cfb2a56e478490e823e3dceedadb4646b5ef))
* extract client working directory from system prompt for remote proxy ([10279ec](https://github.com/rynfar/meridian/commit/10279ec044a04f0001bc2dc79d24eed07769f05e)), closes [#123](https://github.com/rynfar/meridian/issues/123)
* fall back from sonnet[1m] to sonnet when extra usage not enabled ([#228](https://github.com/rynfar/meridian/issues/228)) ([7104d15](https://github.com/rynfar/meridian/commit/7104d156cbdcfb9eff16f949c29df3a26914fe20)), closes [#227](https://github.com/rynfar/meridian/issues/227)
* filter MCP tool events from stream, forward only client-facing tools ([18a0280](https://github.com/rynfar/meridian/commit/18a02805680c29c96dd53788601577c78c709b33))
* force executable to node in buildQueryOptions ([6e33926](https://github.com/rynfar/meridian/commit/6e33926d65d7cd3082d17f893654ae67f20504ce))
* include mcpTools.ts in published package files ([10d8ee8](https://github.com/rynfar/meridian/commit/10d8ee8441dada2fd454328161e4471de79e9776))
* include mcpTools.ts in published package files ([5039707](https://github.com/rynfar/meridian/commit/50397077c86627a9a5103a0e69dd781cae5cd145))
* include src/plugin/ in published package files ([799e29e](https://github.com/rynfar/meridian/commit/799e29e0c0ad9357518fecdb32f7a92715f2abac))
* include system prompt context in proxy requests ([948b8fb](https://github.com/rynfar/meridian/commit/948b8fb64c6a3d6d8e7434d668334eaee78258fa))
* increase session TTL to 24 hours, verified end-to-end ([181a5fe](https://github.com/rynfar/meridian/commit/181a5fe741507291fcad3bbb64b97076f45f2ba9))
* inject agent type hints to prevent capitalization errors ([172dca1](https://github.com/rynfar/meridian/commit/172dca1b7180c25a484b53ab2d1b766dc2113c2f))
* isolate auth status tests to prevent CI flakiness ([07d8331](https://github.com/rynfar/meridian/commit/07d83311f92445922f317f60736d78dd136494e2))
* isolate profile-switch-integration tests to prevent mock leakage ([c5e8740](https://github.com/rynfar/meridian/commit/c5e87409405a33bb75bde0534379cbee80cfdca1))
* isolate session recovery tests in CI sequential run ([2812576](https://github.com/rynfar/meridian/commit/28125762285dacc0fb4900438f3af975d9faa1bd))
* isolate session recovery tests in CI sequential run ([6c905ab](https://github.com/rynfar/meridian/commit/6c905ab7a23835ef67ffd222d481da09a079a0bd))
* isolate shared store context-usage test into its own file to prevent parallel contamination ([2a1fd66](https://github.com/rynfar/meridian/commit/2a1fd66ceab736def705545994807273ed7f2dc0))
* make CLAUDE_PROXY_WORKDIR override extracted cwd ([#154](https://github.com/rynfar/meridian/issues/154)) ([#158](https://github.com/rynfar/meridian/issues/158)) ([7c68ee6](https://github.com/rynfar/meridian/commit/7c68ee64435a53c1e0fec3025e688f067f0089c0))
* make tsconfig.json optional in Docker COPY to prevent build failure ([9526f54](https://github.com/rynfar/meridian/commit/9526f54323ec6d8f2f603f9d9fd9d1e5dd227cee))
* make tsconfig.json optional in Docker COPY to prevent build failure ([fe61ebf](https://github.com/rynfar/meridian/commit/fe61ebf3ec65eae8940a71b1d5bc2ca15fb3e860)), closes [#70](https://github.com/rynfar/meridian/issues/70)
* migrate all session store tests to setSessionStoreDir ([fc8d72b](https://github.com/rynfar/meridian/commit/fc8d72be677a8cb4fdcb734cb8ad5b83626ce5ea))
* mock Date.now in pruning test to prevent CI failure ([5ca8653](https://github.com/rynfar/meridian/commit/5ca8653a854960ef2998c3850d804e6a192ab10f))
* mock Date.now in pruning test to prevent flaky CI failure ([ea56c74](https://github.com/rynfar/meridian/commit/ea56c74ebeaa6275daa43a5aba6892c5f78558f7))
* move clearSessionCache to afterEach in shared store test to avoid wiping store before lookup ([3fe65fb](https://github.com/rynfar/meridian/commit/3fe65fb40df71773ffc14ce02f91a7f234525d0f))
* move npm publish into release-please workflow ([82db07c](https://github.com/rynfar/meridian/commit/82db07c07bf87bfc69ae08cc8f24c007408ad3ed))
* move npm publish into release-please workflow ([f7c4b2c](https://github.com/rynfar/meridian/commit/f7c4b2c08a6993d20239e63b9fb668017577ab32))
* narrow event type before translateAnthropicSseEvent to satisfy tsc ([8417623](https://github.com/rynfar/meridian/commit/8417623a7404915eb16103429b892d44bae4d310))
* npm publish with automation token ([230b185](https://github.com/rynfar/meridian/commit/230b185a4b75dff8826d1a63bffbc975502c7d4c))
* only block tools with no OpenCode equivalent ([cc73e9e](https://github.com/rynfar/meridian/commit/cc73e9eac063ac22053e84c9244dc9c8de6a2a0e)), closes [#35](https://github.com/rynfar/meridian/issues/35)
* only send new messages on resume, not full history ([b1e101b](https://github.com/rynfar/meridian/commit/b1e101b0dec5056fe1df18f23adebc4734c2230c))
* only send new messages on resume, not full history ([5dcbae3](https://github.com/rynfar/meridian/commit/5dcbae3917070a4b5fe3db1fd480b96bfd6c883a)), closes [#49](https://github.com/rynfar/meridian/issues/49)
* OpenCode auto-detection, adapter telemetry, pi adapter improvements ([13bd6cd](https://github.com/rynfar/meridian/commit/13bd6cd792282fdd575e7fc92bf72fbe2ee547f9))
* optimize Docker layer ordering to cache dependencies ([dd4351a](https://github.com/rynfar/meridian/commit/dd4351ad52f1a558ed143595a9fffa8ae8a449c9))
* optimize Docker layer ordering to cache dependencies ([8f29948](https://github.com/rynfar/meridian/commit/8f2994844abc9413abfcd9faf96767d1eadad8f4)), closes [#125](https://github.com/rynfar/meridian/issues/125)
* optimize docker-compose with lightweight init and dedup config ([a737190](https://github.com/rynfar/meridian/commit/a737190449d1e0feaa05c6b6d23c1affda05e08f))
* optimize Dockerfile with multi-stage build and node:22-slim runtime ([679ceef](https://github.com/rynfar/meridian/commit/679ceefd2f7f74a596959d3b64a7d5cf4de06737))
* pass OpenCode system prompt via SDK appendSystemPrompt ([1375a7e](https://github.com/rynfar/meridian/commit/1375a7ed32740cca5e7fc25397e7ac5f79d9e8e8))
* pass OpenCode system prompt via SDK appendSystemPrompt ([9ff630c](https://github.com/rynfar/meridian/commit/9ff630c0dca72525cc157652a4c2409c2e9d1e84)), closes [#74](https://github.com/rynfar/meridian/issues/74)
* pass system prompt via appendSystemPrompt instead of merging into prompt ([2b55399](https://github.com/rynfar/meridian/commit/2b5539919de9d538e142b0d5b81f83ef9d513a90))
* pass systemContext to storeSession for consistent fingerprinting ([055b025](https://github.com/rynfar/meridian/commit/055b02571c985c979c90deb491894b863fa9832d))
* pass systemContext to storeSession for consistent fingerprinting ([617530d](https://github.com/rynfar/meridian/commit/617530daa216daa916d72c5a612c8ee574ceff74))
* pass working directory to SDK for correct system prompt ([c0a3120](https://github.com/rynfar/meridian/commit/c0a3120d3f5db54a429ca759017f5838ff94c33f))
* pass working directory to SDK query for correct system prompt ([d7bfc42](https://github.com/rynfar/meridian/commit/d7bfc4267dcc70809ee341ed7fed576c21297c13)), closes [#18](https://github.com/rynfar/meridian/issues/18)
* passthrough mode tool_use broken for multi-turn and streaming ([#207](https://github.com/rynfar/meridian/issues/207)) ([ae2e941](https://github.com/rynfar/meridian/commit/ae2e941d0c47ad35b7dcd4b07c114aabb31be3a1))
* prefer system claude binary over cli.js when not running under bun ([#217](https://github.com/rynfar/meridian/issues/217)) ([88a3eff](https://github.com/rynfar/meridian/commit/88a3eff1bf6e978d3442e8738982425a8470c5d6))
* prevent @hono/node-server from overriding global Response/Request ([#141](https://github.com/rynfar/meridian/issues/141)) ([64b9a1d](https://github.com/rynfar/meridian/commit/64b9a1d01034de1ffb60fe0ddfb57d4c1916056b))
* prevent cross-project session contamination in fingerprint cache ([93ef050](https://github.com/rynfar/meridian/commit/93ef05030825f2668e49063d5991e188af483f5f))
* prevent empty/failed streaming responses in OpenCode proxy ([da170e7](https://github.com/rynfar/meridian/commit/da170e7f1931340d9587a68c1fc1c24b6a5a52e8))
* prevent env var loop and MCP server transport reuse with SDK &gt;=0.2.81 ([b20dfee](https://github.com/rynfar/meridian/commit/b20dfee5658738716fa329279a1f4f712aff8d90))
* prevent env var loop and MCP server transport reuse with SDK &gt;=0.2.81 ([b3f3ad6](https://github.com/rynfar/meridian/commit/b3f3ad6b3bb7ccd7fa76746987c2ef944c780690))
* prevent false positives in file changes extraction from bash commands ([#236](https://github.com/rynfar/meridian/issues/236)) ([0464024](https://github.com/rynfar/meridian/commit/04640245945870126d1163acaeb4eb29acf52779))
* **proxy:** add LRU eviction to bound session cache growth ([661f007](https://github.com/rynfar/meridian/commit/661f007300fd5ea1893a1147f3761021efd9318f))
* **proxy:** add LRU eviction to bound session cache growth ([93d7959](https://github.com/rynfar/meridian/commit/93d7959ffbfce0d44312f3d1cc4325fabfdf028a))
* **proxy:** convert blocking execSync calls to async ([fb79545](https://github.com/rynfar/meridian/commit/fb795457649653375a5122d9e3deebb8d86251df))
* **proxy:** convert blocking execSync calls to async ([e59637f](https://github.com/rynfar/meridian/commit/e59637f04728cafc5845a872c22bd7504723d9d5))
* queue concurrent streaming requests to avoid ~60s delay ([fb30a48](https://github.com/rynfar/meridian/commit/fb30a489abccb917a30c09d85c908f90a30143ee))
* queue concurrent streaming requests to avoid ~60s delay ([054dd2c](https://github.com/rynfar/meridian/commit/054dd2cc6499b51c032ccbe7a08937dbe49e51ff))
* rate-limit retry with backoff and auth status resilience ([#156](https://github.com/rynfar/meridian/issues/156)) ([f0dd8dd](https://github.com/rynfar/meridian/commit/f0dd8ddc826bc8ea5218e42e9c3619775150001d))
* redesign session management with per-message hashing, SDK-native undo, and compaction survival ([f1a7e7b](https://github.com/rynfar/meridian/commit/f1a7e7b6785a3d5b32d2e091e467d93b89862e39))
* redesign session management with per-message hashing, SDK-native undo, and compaction survival ([291e20f](https://github.com/rynfar/meridian/commit/291e20f93f91dfe8942c84a38847926b20db7598))
* reduce token overhead in passthrough mode ([#191](https://github.com/rynfar/meridian/issues/191)) ([98e8f9b](https://github.com/rynfar/meridian/commit/98e8f9b2689ad9cda4d1db511cb1fd38ee44e919))
* remap block indices across multi-turn streaming responses ([#153](https://github.com/rynfar/meridian/issues/153)) ([#159](https://github.com/rynfar/meridian/issues/159)) ([39f09ca](https://github.com/rynfar/meridian/commit/39f09cacbbc272ebf23364400a4a60489b84a7d4))
* remove bun install from publish job ([966b2ea](https://github.com/rynfar/meridian/commit/966b2ea8a06f4dc12dd4f0f19be94b3539b83dfd))
* remove bun install from publish job ([cd36411](https://github.com/rynfar/meridian/commit/cd36411193af22e779638232427dd8c49f8926e0))
* remove duplicate cleanup timer and stop re-throwing in error event handler ([ae7404a](https://github.com/rynfar/meridian/commit/ae7404af675599de2ce4159bf82ed148b6104bb8))
* remove Hono type leak from public API and fix exports ([1764596](https://github.com/rynfar/meridian/commit/17645967e0bfa993c118206b1cb672ac53cc77b0))
* remove mock.module leak that breaks session store tests ([576bbe2](https://github.com/rynfar/meridian/commit/576bbe2326aa6f6b7bc53764029940218e1d8b17))
* remove mock.module leak that breaks session store tests ([795fade](https://github.com/rynfar/meridian/commit/795fadee02e18a55f0b7e661640167b485de571f))
* replace global claude-code install with SDK cli.js shim in Dockerfile ([5391f14](https://github.com/rynfar/meridian/commit/5391f140bfb9262da2b387d841ffb0b5384627f7))
* replace time-based session TTL with durable count-bounded storage ([121e82d](https://github.com/rynfar/meridian/commit/121e82d95b6b84f3b6ad46d116cdc6ee8bdfe029))
* replace time-based session TTL with durable count-bounded storage ([71b2cc7](https://github.com/rynfar/meridian/commit/71b2cc7661f407c827a43b5cc1f66885c7d25041)), closes [#99](https://github.com/rynfar/meridian/issues/99)
* replace ubuntu base image with multi-stage node:22 build to fix Docker build failures ([1702a15](https://github.com/rynfar/meridian/commit/1702a15ea5ff58149bc7cceb670cf37a6baae0c4))
* resolve Claude executable path and enable true SSE streaming ([d95bacb](https://github.com/rynfar/meridian/commit/d95bacbc0b2a60f78e11086d9979ff1374383b78))
* resolve UID mismatch between claude user and docker-compose init volume ([b8da7b4](https://github.com/rynfar/meridian/commit/b8da7b4c1ad3b0fa2e38c30024aa44fbc87c761c))
* resolve UID mismatch between claude user and docker-compose init volume ([7e353ad](https://github.com/rynfar/meridian/commit/7e353adf840f94fb27d9a59cd3659e5dbceb207d))
* respect client stream parameter in passthrough adapter ([#254](https://github.com/rynfar/meridian/issues/254)) ([1ec2abb](https://github.com/rynfar/meridian/commit/1ec2abbc0f6196fda79ba6ce631e5829e06d0b7e))
* restore concurrency queue, idle timeout, and Docker crash recovery ([7270b47](https://github.com/rynfar/meridian/commit/7270b47451c0a6859ab815df1df0b1def4583842))
* restore MCP tools with bypassPermissions for correct tool execution ([d25e45d](https://github.com/rynfar/meridian/commit/d25e45d0ce05018840db76d13401eda9ef70cfa9))
* retry as fresh session when undo hits stale UUID ([#146](https://github.com/rynfar/meridian/issues/146)) ([67442c4](https://github.com/rynfar/meridian/commit/67442c42442af1651306f92b9eb2fa003ac29b77)), closes [#140](https://github.com/rynfar/meridian/issues/140)
* revert to Bun.serve, document known concurrent crash ([ecbaec2](https://github.com/rynfar/meridian/commit/ecbaec2b779ea8a0fa6b92f9f684a638ef98b128))
* run MCP tools in the caller project directory ([25767ea](https://github.com/rynfar/meridian/commit/25767ea8a6979dfed41e378caaac4e0dec04ac55))
* run proxy-extra-usage-fallback in isolation to prevent mock leak ([287dd9a](https://github.com/rynfar/meridian/commit/287dd9a87676a642bcc3b87b8474a37dbb6cc5c3))
* run session store tests sequentially to avoid shared module state ([bb4555c](https://github.com/rynfar/meridian/commit/bb4555c40c4d61537ae41525af20fa149dc9de87))
* session store test race condition on CI ([90f927d](https://github.com/rynfar/meridian/commit/90f927d8f0821ad7ed2548455fa96001d08510d6))
* **session-store:** add file locking and error logging ([b996a81](https://github.com/rynfar/meridian/commit/b996a81a8b8e9cb4775b584358ae16baa6aae6e8))
* **session-store:** add file locking for concurrent access safety ([10c9a3c](https://github.com/rynfar/meridian/commit/10c9a3c047978fe2e98d291254919bd992461218))
* show friendly error message when port is already in use ([7b9d96a](https://github.com/rynfar/meridian/commit/7b9d96a29cfc54ee7e9c288a4a0fa759bc51ed40)), closes [#16](https://github.com/rynfar/meridian/issues/16)
* skip file locking in session store tests ([875e136](https://github.com/rynfar/meridian/commit/875e136091ff4521364429c13db2a25907777b4a))
* skip labeling in release-please to avoid stale PR node errors ([7212318](https://github.com/rynfar/meridian/commit/72123181228b71ad2cbc6694dfac3989597dac7c))
* skip system context and assistant messages on resume ([1698713](https://github.com/rynfar/meridian/commit/1698713c0206716647e51392f056cb1aabb05f74))
* stabilize fingerprint resume by removing volatile systemContext and normalizing content format ([3256aac](https://github.com/rynfar/meridian/commit/3256aacd32528f1d82e4298306e12d31296a9ef3))
* stabilize fingerprint resume by removing volatile systemContext and normalizing content format ([be88868](https://github.com/rynfar/meridian/commit/be88868a21da4239644af5c405de12f4f970ce5f)), closes [#111](https://github.com/rynfar/meridian/issues/111)
* strip anthropic-beta headers for Max subscriptions to prevent extra usage billing ([#281](https://github.com/rynfar/meridian/issues/281)) ([9c673c0](https://github.com/rynfar/meridian/commit/9c673c066682b0f43048ff1d0b70ade99f34ddb1)), closes [#278](https://github.com/rynfar/meridian/issues/278)
* strip thinking blocks and suppress Turn 2 prose in passthrough mode ([1a98fe0](https://github.com/rynfar/meridian/commit/1a98fe05975ef22e37d2266b7dd111881b8e6fb3))
* support running as root (Docker, Unraid, NAS) ([#256](https://github.com/rynfar/meridian/issues/256)) ([7dd0599](https://github.com/rynfar/meridian/commit/7dd0599e919295e467e7cab28d1716da5fb46dc1))
* surface MERIDIAN_SONNET_MODEL hint on 1m rate limit errors ([9d4611c](https://github.com/rynfar/meridian/commit/9d4611c6b7198241cad406aebaa91a7148738e78))
* treat identical message replay as diverged, not continuation ([c819b4e](https://github.com/rynfar/meridian/commit/c819b4ec5bf2452f1eddb76ee99fd123caa52a1a))
* treat identical message replay as diverged, not continuation ([465eb19](https://github.com/rynfar/meridian/commit/465eb194c41e0790947e735dfc5a291b34f7e494)), closes [#171](https://github.com/rynfar/meridian/issues/171)
* trigger npm publish with token ([c603363](https://github.com/rynfar/meridian/commit/c60336316102e440c22164eb5656a8142cea4cf0))
* update runCli test mock to match ProxyInstance shape ([29429f2](https://github.com/rynfar/meridian/commit/29429f25d9d4481a50c0de0934c95996d3a6343d))
* update SDK and fix streaming to filter tool_use blocks ([ae4d7ea](https://github.com/rynfar/meridian/commit/ae4d7ea4614f5f0774d505385b6248dbcbc65bc5))
* use dynamic import for sessionStore in test to share singleton with server ([548ecc1](https://github.com/rynfar/meridian/commit/548ecc1a9336ca02a1d86099c697e855a2393124))
* use envBool() for passthrough detection — Boolean('0') was truthy ([#261](https://github.com/rynfar/meridian/issues/261)) ([41d37da](https://github.com/rynfar/meridian/commit/41d37da234f5282020b2bc9915fef3ec453cff8d))
* use MERIDIAN_SESSION_DIR env var in shared store test for parallel-safe isolation ([43d1de6](https://github.com/rynfar/meridian/commit/43d1de6eb74802c5bebf34c3244e0ba998c48f36))
* use positional comparison in lineage overlap to prevent false compaction ([#283](https://github.com/rynfar/meridian/issues/283)) ([85b5cd7](https://github.com/rynfar/meridian/commit/85b5cd7e9f6422a149b943918836b6a3baac60ff))
* use positional comparison in lineage overlap to prevent false compaction ([#283](https://github.com/rynfar/meridian/issues/283)) ([1450cbd](https://github.com/rynfar/meridian/commit/1450cbd9f0513bd57b04df6d613d044af175ceaa))
* use subscription type to determine sonnet model variant ([#139](https://github.com/rynfar/meridian/issues/139)) ([7aee13c](https://github.com/rynfar/meridian/commit/7aee13c6f2e766dab77924138c35ce5d96efa778))
* write promptYesNo prompt to stderr so it shows in terminal ([#301](https://github.com/rynfar/meridian/issues/301)) ([099a716](https://github.com/rynfar/meridian/commit/099a7160577108cc1cfedc6dcec8f94cf6eb0422))

## [1.32.0](https://github.com/rynfar/meridian/compare/meridian-v1.31.2...meridian-v1.32.0) (2026-04-08)


### Features

* add ForgeCode agent adapter ([#315](https://github.com/rynfar/meridian/issues/315)) ([bb7d8e3](https://github.com/rynfar/meridian/commit/bb7d8e39db00542cda3b2c7b2ab41df302610a3c))


### Bug Fixes

* skip labeling in release-please to avoid stale PR node errors ([7212318](https://github.com/rynfar/meridian/commit/72123181228b71ad2cbc6694dfac3989597dac7c))

## [1.31.2](https://github.com/rynfar/meridian/compare/meridian-v1.31.1...meridian-v1.31.2) (2026-04-07)


### Bug Fixes

* disable thinking at SDK level when strip-all removes thinking beta ([#313](https://github.com/rynfar/meridian/issues/313)) ([57b5cad](https://github.com/rynfar/meridian/commit/57b5cadd093e4224082c73de2059e6e4501e8d52))

## [1.31.1](https://github.com/rynfar/meridian/compare/meridian-v1.31.0...meridian-v1.31.1) (2026-04-07)


### Bug Fixes

* add missing hasDeferredTools to test helpers for typecheck ([c3c596c](https://github.com/rynfar/meridian/commit/c3c596c7d6e3dbd41289dbc5d09afe43b8b0b319))

## [1.31.0](https://github.com/rynfar/meridian/compare/meridian-v1.30.1...meridian-v1.31.0) (2026-04-07)


### Features

* deferred tool loading with auto-defer for large tool sets ([#310](https://github.com/rynfar/meridian/issues/310)) ([f3c3230](https://github.com/rynfar/meridian/commit/f3c323029054496b6b5cb4e56c78c0ae4c61a62f)), closes [#303](https://github.com/rynfar/meridian/issues/303)

## [1.30.1](https://github.com/rynfar/meridian/compare/meridian-v1.30.0...meridian-v1.30.1) (2026-04-07)


### Bug Fixes

* allow 3 turns in passthrough resume to prevent max-turns error ([#308](https://github.com/rynfar/meridian/issues/308)) ([af4d7e0](https://github.com/rynfar/meridian/commit/af4d7e055ba563ad3e19beb0e237f67574c33dae))

## [1.30.0](https://github.com/rynfar/meridian/compare/meridian-v1.29.2...meridian-v1.30.0) (2026-04-07)


### Features

* token telemetry, anomaly detection, passthrough default + thinking blocks ([#306](https://github.com/rynfar/meridian/issues/306)) ([44fcf14](https://github.com/rynfar/meridian/commit/44fcf143b838926a7bc2ce8371b6e04353cf141e))

## [1.29.2](https://github.com/rynfar/meridian/compare/v1.29.1...v1.29.2) (2026-04-06)


### Bug Fixes

* allow-list safe anthropic-beta headers on claude-max profiles ([#293](https://github.com/rynfar/meridian/issues/293)) ([f28f074](https://github.com/rynfar/meridian/commit/f28f074e24714e6b3912060eb0e9362aebf66947)), closes [#278](https://github.com/rynfar/meridian/issues/278)

## [1.27.6](https://github.com/rynfar/meridian/compare/v1.27.5...v1.27.6) (2026-04-05)


### Bug Fixes

* support running as root (Docker, Unraid, NAS) ([#256](https://github.com/rynfar/meridian/issues/256)) ([7dd0599](https://github.com/rynfar/meridian/commit/7dd0599e919295e467e7cab28d1716da5fb46dc1))

## [1.27.5](https://github.com/rynfar/meridian/compare/v1.27.4...v1.27.5) (2026-04-05)


### Bug Fixes

* replace global claude-code install with SDK cli.js shim in Dockerfile ([5391f14](https://github.com/rynfar/meridian/commit/5391f140bfb9262da2b387d841ffb0b5384627f7))

## [1.27.4](https://github.com/rynfar/meridian/compare/v1.27.3...v1.27.4) (2026-04-05)


### Bug Fixes

* add path parameter fallback in OpenCode file change tracking ([#253](https://github.com/rynfar/meridian/issues/253)) ([959a84e](https://github.com/rynfar/meridian/commit/959a84e9cfdb12a6bb47c752a468c6983fe20042))

## [1.27.3](https://github.com/rynfar/meridian/compare/v1.27.2...v1.27.3) (2026-04-05)


### Bug Fixes

* use envBool() for passthrough detection — Boolean('0') was truthy ([#261](https://github.com/rynfar/meridian/issues/261)) ([41d37da](https://github.com/rynfar/meridian/commit/41d37da234f5282020b2bc9915fef3ec453cff8d))

## [1.27.2](https://github.com/rynfar/meridian/compare/v1.27.1...v1.27.2) (2026-04-05)


### Bug Fixes

* respect client stream parameter in passthrough adapter ([#254](https://github.com/rynfar/meridian/issues/254)) ([1ec2abb](https://github.com/rynfar/meridian/commit/1ec2abbc0f6196fda79ba6ce631e5829e06d0b7e))

## [1.27.1](https://github.com/rynfar/meridian/compare/v1.27.0...v1.27.1) (2026-04-05)


### Bug Fixes

* default sonnet to 200k — sonnet[1m] requires Extra Usage on Max ([#255](https://github.com/rynfar/meridian/issues/255)) ([e629d6c](https://github.com/rynfar/meridian/commit/e629d6cbbdcf2716a7379c33c242b2d51d2eedd3))
* OpenCode auto-detection, adapter telemetry, pi adapter improvements ([13bd6cd](https://github.com/rynfar/meridian/commit/13bd6cd792282fdd575e7fc92bf72fbe2ee547f9))
* strip thinking blocks and suppress Turn 2 prose in passthrough mode ([1a98fe0](https://github.com/rynfar/meridian/commit/1a98fe05975ef22e37d2266b7dd111881b8e6fb3))

## [1.27.0](https://github.com/rynfar/meridian/compare/v1.26.6...v1.27.0) (2026-04-04)


### Features

* add pi coding agent adapter ([#259](https://github.com/rynfar/meridian/issues/259)) ([b20585f](https://github.com/rynfar/meridian/commit/b20585f8287a56fb62e54a1e4d4ccf2e7f35033b))

## [1.26.6](https://github.com/rynfar/meridian/compare/v1.26.5...v1.26.6) (2026-04-03)


### Bug Fixes

* correct ci.yml YAML (remove stray XML artifact) ([#251](https://github.com/rynfar/meridian/issues/251)) ([207d8a3](https://github.com/rynfar/meridian/commit/207d8a3ccc55dc53d15c885d805097bd4a273ea0))
* force executable to node in buildQueryOptions ([6e33926](https://github.com/rynfar/meridian/commit/6e33926d65d7cd3082d17f893654ae67f20504ce))

## [1.26.5](https://github.com/rynfar/meridian/compare/v1.26.4...v1.26.5) (2026-04-03)


### Bug Fixes

* isolate shared store context-usage test into its own file to prevent parallel contamination ([2a1fd66](https://github.com/rynfar/meridian/commit/2a1fd66ceab736def705545994807273ed7f2dc0))

## [1.26.4](https://github.com/rynfar/meridian/compare/v1.26.3...v1.26.4) (2026-04-03)


### Bug Fixes

* use MERIDIAN_SESSION_DIR env var in shared store test for parallel-safe isolation ([43d1de6](https://github.com/rynfar/meridian/commit/43d1de6eb74802c5bebf34c3244e0ba998c48f36))

## [1.26.3](https://github.com/rynfar/meridian/compare/v1.26.2...v1.26.3) (2026-04-03)


### Bug Fixes

* move clearSessionCache to afterEach in shared store test to avoid wiping store before lookup ([3fe65fb](https://github.com/rynfar/meridian/commit/3fe65fb40df71773ffc14ce02f91a7f234525d0f))

## [1.26.2](https://github.com/rynfar/meridian/compare/v1.26.1...v1.26.2) (2026-04-03)


### Bug Fixes

* use dynamic import for sessionStore in test to share singleton with server ([548ecc1](https://github.com/rynfar/meridian/commit/548ecc1a9336ca02a1d86099c697e855a2393124))

## [1.26.1](https://github.com/rynfar/meridian/compare/v1.26.0...v1.26.1) (2026-04-03)


### Bug Fixes

* narrow event type before translateAnthropicSseEvent to satisfy tsc ([8417623](https://github.com/rynfar/meridian/commit/8417623a7404915eb16103429b892d44bae4d310))

## [1.26.0](https://github.com/rynfar/meridian/compare/v1.25.1...v1.26.0) (2026-04-03)


### Features

* add OpenAI-compatible /v1/chat/completions and /v1/models endpoints ([#234](https://github.com/rynfar/meridian/issues/234)) ([16a62b4](https://github.com/rynfar/meridian/commit/16a62b4f6a29f2dc8a1edc1590d401986fa51fe1))
* passthrough SDK params (effort, thinking, taskBudget, betas) + usage logging ([#222](https://github.com/rynfar/meridian/issues/222)) ([533323c](https://github.com/rynfar/meridian/commit/533323cb067708b132691ff3713e922dafced0d9))

## [1.25.1](https://github.com/rynfar/meridian/compare/v1.25.0...v1.25.1) (2026-04-03)


### Bug Fixes

* isolate auth status tests to prevent CI flakiness ([07d8331](https://github.com/rynfar/meridian/commit/07d83311f92445922f317f60736d78dd136494e2))

## [1.25.0](https://github.com/rynfar/meridian/compare/v1.24.5...v1.25.0) (2026-04-03)


### Features

* add favicon to telemetry dashboard ([#238](https://github.com/rynfar/meridian/issues/238)) ([52d2c09](https://github.com/rynfar/meridian/commit/52d2c0971a90e09c019c9a361f8407101493dad4))
* add live smoke tests + message validation ([#226](https://github.com/rynfar/meridian/issues/226)) ([8bc83fc](https://github.com/rynfar/meridian/commit/8bc83fc33c8ce0744884b78ba8b6c92f1484e7e3))
* subagent model selection via x-opencode-agent-mode header ([#235](https://github.com/rynfar/meridian/issues/235)) ([bfcd7a9](https://github.com/rynfar/meridian/commit/bfcd7a97c306b2e5b4b42d0597d32d4486911397))


### Bug Fixes

* default to non-streaming (JSON) when stream field is omitted ([#241](https://github.com/rynfar/meridian/issues/241)) ([f9f4b6f](https://github.com/rynfar/meridian/commit/f9f4b6ff3a53a13a09b1cd341b39bf88be8e9fad))
* prevent false positives in file changes extraction from bash commands ([#236](https://github.com/rynfar/meridian/issues/236)) ([0464024](https://github.com/rynfar/meridian/commit/04640245945870126d1163acaeb4eb29acf52779))

## [1.24.5](https://github.com/rynfar/meridian/compare/v1.24.4...v1.24.5) (2026-04-02)


### Bug Fixes

* run proxy-extra-usage-fallback in isolation to prevent mock leak ([287dd9a](https://github.com/rynfar/meridian/commit/287dd9a87676a642bcc3b87b8474a37dbb6cc5c3))

## [1.24.4](https://github.com/rynfar/meridian/compare/v1.24.3...v1.24.4) (2026-04-02)


### Bug Fixes

* eliminate proxy-async-ops flaky test in CI ([4592dfd](https://github.com/rynfar/meridian/commit/4592dfda724799a7a21a4db34c8e0c529ced6717))
* surface MERIDIAN_SONNET_MODEL hint on 1m rate limit errors ([9d4611c](https://github.com/rynfar/meridian/commit/9d4611c6b7198241cad406aebaa91a7148738e78))

## [1.24.3](https://github.com/rynfar/meridian/compare/v1.24.2...v1.24.3) (2026-04-02)


### Bug Fixes

* auto-refresh expired OAuth token inline on 401 ([#230](https://github.com/rynfar/meridian/issues/230)) ([fd377a3](https://github.com/rynfar/meridian/commit/fd377a37257146b9bede11b07b64d10c5727fc9c))

## [1.24.2](https://github.com/rynfar/meridian/compare/v1.24.1...v1.24.2) (2026-04-02)


### Bug Fixes

* fall back from sonnet[1m] to sonnet when extra usage not enabled ([#228](https://github.com/rynfar/meridian/issues/228)) ([7104d15](https://github.com/rynfar/meridian/commit/7104d156cbdcfb9eff16f949c29df3a26914fe20)), closes [#227](https://github.com/rynfar/meridian/issues/227)

## [1.24.1](https://github.com/rynfar/meridian/compare/v1.24.0...v1.24.1) (2026-04-01)


### Bug Fixes

* prefer system claude binary over cli.js when not running under bun ([#217](https://github.com/rynfar/meridian/issues/217)) ([88a3eff](https://github.com/rynfar/meridian/commit/88a3eff1bf6e978d3442e8738982425a8470c5d6))

## [1.24.0](https://github.com/rynfar/meridian/compare/v1.23.1...v1.24.0) (2026-04-01)


### Features

* add build pipeline for npm publishing, remove runtime Bun dependency ([4f62897](https://github.com/rynfar/meridian/commit/4f6289729608dad3bcf9e89833bc59506fe89efa))
* add diagnostic log viewer to telemetry dashboard ([d7ab690](https://github.com/rynfar/meridian/commit/d7ab690236f08e6f5c2cba9d043666a7efe8d33f))
* add env var to disable file change summaries ([#209](https://github.com/rynfar/meridian/issues/209)) ([374293f](https://github.com/rynfar/meridian/commit/374293feab42d554cf7dd41df377ac9e1d6a2c50))
* add LiteLLM passthrough adapter ([#215](https://github.com/rynfar/meridian/issues/215)) ([beb5a5b](https://github.com/rynfar/meridian/commit/beb5a5bd0f7c38622d335b0711afb15ca93b8b4c))
* add proxyOverheadMs metric to telemetry ([5c573b1](https://github.com/rynfar/meridian/commit/5c573b1b3c95a9a30e4cc77408ec08e47e4a2c24))
* add proxyOverheadMs metric to telemetry ([049063e](https://github.com/rynfar/meridian/commit/049063ee9df27ca3a100e9eb9e3eeba367560eaa)), closes [#104](https://github.com/rynfar/meridian/issues/104)
* add request debug logging for tool loop visibility ([0051d60](https://github.com/rynfar/meridian/commit/0051d601d923cd0775fcde88d488d399ba915e63))
* add session resume support for conversation continuity ([c40ff63](https://github.com/rynfar/meridian/commit/c40ff63149db52c68ebde816aaf13546cfd2d27f))
* add tabbed layout to telemetry dashboard ([6800ea5](https://github.com/rynfar/meridian/commit/6800ea56e6a09744f50e24ca12a0b40ae50c6abf))
* add telemetry dashboard with request performance tracking ([def290f](https://github.com/rynfar/meridian/commit/def290f975ed8c1229ecde13d9c1742142ce2e78))
* add telemetry dashboard with request performance tracking ([79c04a2](https://github.com/rynfar/meridian/commit/79c04a2179690e857c1e8998d4ea1b432d7a3082)), closes [#81](https://github.com/rynfar/meridian/issues/81)
* Claude Max proxy for OpenCode ([b9df612](https://github.com/rynfar/meridian/commit/b9df6121564b90b3dbbf821f981d67851d7a4e1e))
* clear error messages for auth failures and SDK crashes ([4e21e9a](https://github.com/rynfar/meridian/commit/4e21e9a735a90620806253e6db410b36895708b4))
* concurrency control, auto-restart supervisor, error handling ([318ca75](https://github.com/rynfar/meridian/commit/318ca751e3d1c6af1d7c29a86744da959b47e386))
* Crush (Charm) agent adapter with full E2E test suite ([#183](https://github.com/rynfar/meridian/issues/183)) ([7395b1f](https://github.com/rynfar/meridian/commit/7395b1fc91d67274c7dbf0ef695dd6ef51608e85))
* detect rate-limited accounts and fall back from 1m models ([#149](https://github.com/rynfar/meridian/issues/149)) ([1b56c0b](https://github.com/rynfar/meridian/commit/1b56c0b02b7de1f7ac6f04dc27f72a23949f43ab))
* Docker support and README install options ([cfb8396](https://github.com/rynfar/meridian/commit/cfb8396878ab7194ab5c8039e6a0c7abb68368a0))
* Docker support and README install options ([d61670e](https://github.com/rynfar/meridian/commit/d61670eaa7ec2004743cf505ceffd359dc11166b)), closes [#15](https://github.com/rynfar/meridian/issues/15)
* Droid (Factory AI) agent adapter ([#181](https://github.com/rynfar/meridian/issues/181)) ([b07d2d4](https://github.com/rynfar/meridian/commit/b07d2d45a12b4e1a91ed49a6df2e040c2fd3fba0))
* enable 1M context window for Opus models ([e23afba](https://github.com/rynfar/meridian/commit/e23afba9e0936fe814bcd31e162512571e9805a6))
* enable concurrent requests for subagent support (Phase 3) ([34452a3](https://github.com/rynfar/meridian/commit/34452a332c91c047812b0073b576807d1c106dfd))
* error classification, health endpoint, and startup auth check ([43a80f1](https://github.com/rynfar/meridian/commit/43a80f1754499830e1e85adbd82eb65bb0212b42))
* export TypeScript declarations from dist ([cd06761](https://github.com/rynfar/meridian/commit/cd06761b761b3196df2db47c12e32956c4f82e4c))
* file change visibility in responses ([#189](https://github.com/rynfar/meridian/issues/189)) ([#192](https://github.com/rynfar/meridian/issues/192)) ([9112d4a](https://github.com/rynfar/meridian/commit/9112d4a01b55c13e0dcb2b6dba4c5ec713f2c65a))
* forward tool_use blocks to clients (Phase 1) ([6042cd7](https://github.com/rynfar/meridian/commit/6042cd70f79bb1a7c66ca0f5e091ee19dd28a256))
* fuzzy match agent names for reliable subagent delegation ([fec9516](https://github.com/rynfar/meridian/commit/fec9516b55341461c19129e94d3cc7d316876d71))
* fuzzy match agent names to fix invalid subagent_type values ([5364124](https://github.com/rynfar/meridian/commit/53641241bee09f7aa11ba0da7c235cd68c54d190))
* multimodal content support (images, documents, files) ([0e6fc7a](https://github.com/rynfar/meridian/commit/0e6fc7ac6ef894a86d05fcd665a992816ba86139))
* multimodal content support (images, documents, files) ([bc072cb](https://github.com/rynfar/meridian/commit/bc072cbcbb18521328cc1e5309016f197d9d0040))
* passthrough mode for multi-model agent delegation ([4836a48](https://github.com/rynfar/meridian/commit/4836a48889a110050e5ffdbc6fabf4a547e30c95))
* passthrough mode for multi-model agent delegation ([a74ced9](https://github.com/rynfar/meridian/commit/a74ced9350be19a9916c13a944540135d9c4eabb)), closes [#21](https://github.com/rynfar/meridian/issues/21)
* per-terminal proxy launcher and shared session store ([836102c](https://github.com/rynfar/meridian/commit/836102cb8d9b36acc88e3d4e19d753df0515020c))
* per-terminal proxy launcher and shared session store ([d2ace88](https://github.com/rynfar/meridian/commit/d2ace88a927b225a148bc5e4239b779d3ddf6a78))
* PreToolUse hook for reliable subagent delegation ([01df852](https://github.com/rynfar/meridian/commit/01df852ef0d1ffd0bb888f2d6c0e392933c52b5e))
* register OpenCode tools as MCP tools in passthrough mode ([e683539](https://github.com/rynfar/meridian/commit/e6835398611374ca924d9e389d64c27ca5ce88c5))
* register SDK agent definitions from OpenCode's Task tool ([afa480f](https://github.com/rynfar/meridian/commit/afa480f2c0d39c1c88fec721137615f93e1a9d13))
* remove internal MCP tools, use maxTurns: 1 (Phase 2) ([a740574](https://github.com/rynfar/meridian/commit/a740574e1a91bb78fab8f7c717b3c16285ab0fb4))
* restore MCP tool federation for multi-turn agent sessions ([099a830](https://github.com/rynfar/meridian/commit/099a830ca7f48d060db4acd923cebee68a3e7fd0))
* session resume support for conversation continuity ([1e98be0](https://github.com/rynfar/meridian/commit/1e98be0f8ffb9ff1c4d0d2c244c84a34b2504f32))
* show client model version in telemetry ([f77095f](https://github.com/rynfar/meridian/commit/f77095ff8ca8901bd2370b2735772102854a565a))
* show client model version in telemetry ([f3b8aa0](https://github.com/rynfar/meridian/commit/f3b8aa0bf5a53b44a137d0be2c5177a1dc8ab2ed)), closes [#169](https://github.com/rynfar/meridian/issues/169)
* telemetry diagnostic log viewer with tabbed dashboard ([94f6c8b](https://github.com/rynfar/meridian/commit/94f6c8bf30ddc31f384efe0c481168b6ddf305e9))
* transparent API proxy with full tool execution and subagent support ([96be81c](https://github.com/rynfar/meridian/commit/96be81cb0f2e0420ad84b0b762bd0acf9832191e))
* true concurrent SDK sessions (no serialization) ([6dd5aa0](https://github.com/rynfar/meridian/commit/6dd5aa02132bd94257a1b400bd78047bd5fc851b))
* use PreToolUse hook for agent name correction (replaces stream hacks) ([7cb37b6](https://github.com/rynfar/meridian/commit/7cb37b66051b26058baf500da035ac600f51b8b9))
* validate passthrough architecture concept ([deed3db](https://github.com/rynfar/meridian/commit/deed3dbf1b3bfc42f80a0983e6ea5094e09ae2d6))


### Bug Fixes

* add --version and --help flags to CLI ([#196](https://github.com/rynfar/meridian/issues/196)) ([029d049](https://github.com/rynfar/meridian/commit/029d04936cead82fd845d048fcd3dfb2b286c181))
* add NPM_TOKEN to publish workflow ([8339bb0](https://github.com/rynfar/meridian/commit/8339bb09d258f54df6dbd96df96192ec25f20b37))
* add SSE heartbeat to prevent connection resets ([194fd51](https://github.com/rynfar/meridian/commit/194fd51e2fdf375cbac06fbfcf634800adab5d72))
* add SSE heartbeat to prevent connection resets ([ec7120d](https://github.com/rynfar/meridian/commit/ec7120d22eef490e146530e5d66c1d90b055d0b5)), closes [#1](https://github.com/rynfar/meridian/issues/1)
* add workingDirectory to fingerprint hash for cross-project isolation ([69cfa1a](https://github.com/rynfar/meridian/commit/69cfa1af4f22229494bcc1c3f1cd13dcbe54280a)), closes [#111](https://github.com/rynfar/meridian/issues/111)
* allow configuring MCP tool working directory via env var ([b4d7d74](https://github.com/rynfar/meridian/commit/b4d7d740658fe70602b4db8d62c15af5ecb34b28))
* block all Claude Code-only tools in passthrough mode ([92fbe7b](https://github.com/rynfar/meridian/commit/92fbe7bd6ade265d70726c672ff9f4c119d42d3d)), closes [#35](https://github.com/rynfar/meridian/issues/35)
* block Claude Code-only tools in passthrough mode ([c06d1ea](https://github.com/rynfar/meridian/commit/c06d1ea0ecbaaac984c129d3121185badcd1de7f)), closes [#35](https://github.com/rynfar/meridian/issues/35)
* block CLAUDE_CODE_ONLY_TOOLS in normal (non-passthrough) mode ([54839b2](https://github.com/rynfar/meridian/commit/54839b2b512e7172b0973de1596287505980fe74))
* block CLAUDE_CODE_ONLY_TOOLS in normal (non-passthrough) mode ([46be89a](https://github.com/rynfar/meridian/commit/46be89aae0be674d94111b2b9bb597363ec25463))
* block SDK built-in tools, enforce MCP-only tool execution ([ca1f8e1](https://github.com/rynfar/meridian/commit/ca1f8e163b6f00f047a709a2d9b4ea581be0d6a9))
* block SDK tools with schema-incompatible OpenCode equivalents ([5bfd10f](https://github.com/rynfar/meridian/commit/5bfd10f9b4b0900954b17c153846cf9f2f79b292))
* cache failed auth status lookups to avoid repeated exec calls ([#145](https://github.com/rynfar/meridian/issues/145)) ([4a79701](https://github.com/rynfar/meridian/commit/4a7970109586b7eb07907eb547c40bcb9c7867ca))
* capture subprocess stderr to surface real exit-code-1 failures ([#213](https://github.com/rynfar/meridian/issues/213)) ([40eeda7](https://github.com/rynfar/meridian/commit/40eeda7c0219213c29f72ce84b44a2676e7442b3))
* CI workflow must use npm test, not bun test ([1644484](https://github.com/rynfar/meridian/commit/1644484b1990adc401a9e8b01d4cd4e41e5df193))
* concurrent requests with auto-restart supervisor ([1a8f695](https://github.com/rynfar/meridian/commit/1a8f6951437aeea6ea70c75c382c2d4c0bd582e5))
* deduplicate message_start/stop events in multi-turn streaming ([23a0044](https://github.com/rynfar/meridian/commit/23a0044bc4d06be97b002e83438b951c04d2251b)), closes [#20](https://github.com/rynfar/meridian/issues/20)
* deduplicate streaming events for cleaner multi-turn responses ([b98b2dd](https://github.com/rynfar/meridian/commit/b98b2dd130acc464845f718177217ce66ce53a2f))
* deduplicate tool_use blocks in streaming passthrough mode ([f8238b9](https://github.com/rynfar/meridian/commit/f8238b9e45f47da9c6ca0eaa3b812199dde800f6))
* deduplicate tool_use blocks in streaming passthrough mode ([0007887](https://github.com/rynfar/meridian/commit/000788786ed8a9d98a9ced2ad75ac36a8f6cc4d3)), closes [#69](https://github.com/rynfar/meridian/issues/69)
* deny Task tool retries via canUseTool callback ([8b1a8b0](https://github.com/rynfar/meridian/commit/8b1a8b0b4fb229b5e7743f8a839eba5ab6111f3b))
* detect conversation divergence (undo/edit) via lineage hashing ([ced5819](https://github.com/rynfar/meridian/commit/ced58192a0af583db2e01311f80d7db6ed8908e6))
* detect conversation divergence (undo/edit) via lineage hashing ([a09558a](https://github.com/rynfar/meridian/commit/a09558a789ce7b133021f43c3ec3ec85f71014b5)), closes [#86](https://github.com/rynfar/meridian/issues/86)
* deterministically normalize agent names in task tool_use blocks ([64133e1](https://github.com/rynfar/meridian/commit/64133e1928836faf3d5347188183e540209ae8ca))
* disable all tools in Claude Code sessions ([7fab74c](https://github.com/rynfar/meridian/commit/7fab74ca05e95124d6ea75bc95314cbcea51d118))
* Docker auth persistence and non-root user ([afa18f7](https://github.com/rynfar/meridian/commit/afa18f7e9973d651e0f14f1e0623c51d9c8eb0ea))
* Docker auth persistence and non-root user ([c4f58a6](https://github.com/rynfar/meridian/commit/c4f58a68d3630aed1af863df2bdc7fbf034d92eb)), closes [#15](https://github.com/rynfar/meridian/issues/15)
* emit message_delta and message_stop before error on mid-stream failures ([#185](https://github.com/rynfar/meridian/issues/185)) ([8bd9b48](https://github.com/rynfar/meridian/commit/8bd9b48a69016a75a512c68fc9e79bbc2b2a09cd)), closes [#168](https://github.com/rynfar/meridian/issues/168)
* enable 1M context window for Sonnet models ([0e3464a](https://github.com/rynfar/meridian/commit/0e3464ab8f6f8acd2eff118f8bbd49f446d442c4))
* enable 1M context window for Sonnet models ([08dc8ff](https://github.com/rynfar/meridian/commit/08dc8ff17624cacc54a5b6cecb072a118c7f46ea)), closes [#124](https://github.com/rynfar/meridian/issues/124)
* ensure Docker entrypoint scripts are executable ([#142](https://github.com/rynfar/meridian/issues/142)) ([6888f32](https://github.com/rynfar/meridian/commit/6888f32fa0a7355f702f44b101fe0629ae1a8201))
* escape quotes in dashboard onclick handlers ([6728fc3](https://github.com/rynfar/meridian/commit/6728fc31ea1679d653a89a7ea7622807cb95a0c1))
* export TypeScript declaration files from distFix/types export ([3a50c93](https://github.com/rynfar/meridian/commit/3a50c93ce55ccd40e9554f061ac0b852ec916df6))
* extract client working directory from system prompt for remote proxy ([fbf8cfb](https://github.com/rynfar/meridian/commit/fbf8cfb2a56e478490e823e3dceedadb4646b5ef))
* extract client working directory from system prompt for remote proxy ([10279ec](https://github.com/rynfar/meridian/commit/10279ec044a04f0001bc2dc79d24eed07769f05e)), closes [#123](https://github.com/rynfar/meridian/issues/123)
* filter MCP tool events from stream, forward only client-facing tools ([18a0280](https://github.com/rynfar/meridian/commit/18a02805680c29c96dd53788601577c78c709b33))
* include mcpTools.ts in published package files ([10d8ee8](https://github.com/rynfar/meridian/commit/10d8ee8441dada2fd454328161e4471de79e9776))
* include mcpTools.ts in published package files ([5039707](https://github.com/rynfar/meridian/commit/50397077c86627a9a5103a0e69dd781cae5cd145))
* include src/plugin/ in published package files ([799e29e](https://github.com/rynfar/meridian/commit/799e29e0c0ad9357518fecdb32f7a92715f2abac))
* include system prompt context in proxy requests ([948b8fb](https://github.com/rynfar/meridian/commit/948b8fb64c6a3d6d8e7434d668334eaee78258fa))
* increase session TTL to 24 hours, verified end-to-end ([181a5fe](https://github.com/rynfar/meridian/commit/181a5fe741507291fcad3bbb64b97076f45f2ba9))
* inject agent type hints to prevent capitalization errors ([172dca1](https://github.com/rynfar/meridian/commit/172dca1b7180c25a484b53ab2d1b766dc2113c2f))
* make CLAUDE_PROXY_WORKDIR override extracted cwd ([#154](https://github.com/rynfar/meridian/issues/154)) ([#158](https://github.com/rynfar/meridian/issues/158)) ([7c68ee6](https://github.com/rynfar/meridian/commit/7c68ee64435a53c1e0fec3025e688f067f0089c0))
* make tsconfig.json optional in Docker COPY to prevent build failure ([9526f54](https://github.com/rynfar/meridian/commit/9526f54323ec6d8f2f603f9d9fd9d1e5dd227cee))
* make tsconfig.json optional in Docker COPY to prevent build failure ([fe61ebf](https://github.com/rynfar/meridian/commit/fe61ebf3ec65eae8940a71b1d5bc2ca15fb3e860)), closes [#70](https://github.com/rynfar/meridian/issues/70)
* migrate all session store tests to setSessionStoreDir ([fc8d72b](https://github.com/rynfar/meridian/commit/fc8d72be677a8cb4fdcb734cb8ad5b83626ce5ea))
* mock Date.now in pruning test to prevent CI failure ([5ca8653](https://github.com/rynfar/meridian/commit/5ca8653a854960ef2998c3850d804e6a192ab10f))
* mock Date.now in pruning test to prevent flaky CI failure ([ea56c74](https://github.com/rynfar/meridian/commit/ea56c74ebeaa6275daa43a5aba6892c5f78558f7))
* move npm publish into release-please workflow ([82db07c](https://github.com/rynfar/meridian/commit/82db07c07bf87bfc69ae08cc8f24c007408ad3ed))
* move npm publish into release-please workflow ([f7c4b2c](https://github.com/rynfar/meridian/commit/f7c4b2c08a6993d20239e63b9fb668017577ab32))
* npm publish with automation token ([230b185](https://github.com/rynfar/meridian/commit/230b185a4b75dff8826d1a63bffbc975502c7d4c))
* only block tools with no OpenCode equivalent ([cc73e9e](https://github.com/rynfar/meridian/commit/cc73e9eac063ac22053e84c9244dc9c8de6a2a0e)), closes [#35](https://github.com/rynfar/meridian/issues/35)
* only send new messages on resume, not full history ([b1e101b](https://github.com/rynfar/meridian/commit/b1e101b0dec5056fe1df18f23adebc4734c2230c))
* only send new messages on resume, not full history ([5dcbae3](https://github.com/rynfar/meridian/commit/5dcbae3917070a4b5fe3db1fd480b96bfd6c883a)), closes [#49](https://github.com/rynfar/meridian/issues/49)
* optimize Docker layer ordering to cache dependencies ([dd4351a](https://github.com/rynfar/meridian/commit/dd4351ad52f1a558ed143595a9fffa8ae8a449c9))
* optimize Docker layer ordering to cache dependencies ([8f29948](https://github.com/rynfar/meridian/commit/8f2994844abc9413abfcd9faf96767d1eadad8f4)), closes [#125](https://github.com/rynfar/meridian/issues/125)
* optimize docker-compose with lightweight init and dedup config ([a737190](https://github.com/rynfar/meridian/commit/a737190449d1e0feaa05c6b6d23c1affda05e08f))
* optimize Dockerfile with multi-stage build and node:22-slim runtime ([679ceef](https://github.com/rynfar/meridian/commit/679ceefd2f7f74a596959d3b64a7d5cf4de06737))
* pass OpenCode system prompt via SDK appendSystemPrompt ([1375a7e](https://github.com/rynfar/meridian/commit/1375a7ed32740cca5e7fc25397e7ac5f79d9e8e8))
* pass OpenCode system prompt via SDK appendSystemPrompt ([9ff630c](https://github.com/rynfar/meridian/commit/9ff630c0dca72525cc157652a4c2409c2e9d1e84)), closes [#74](https://github.com/rynfar/meridian/issues/74)
* pass system prompt via appendSystemPrompt instead of merging into prompt ([2b55399](https://github.com/rynfar/meridian/commit/2b5539919de9d538e142b0d5b81f83ef9d513a90))
* pass systemContext to storeSession for consistent fingerprinting ([055b025](https://github.com/rynfar/meridian/commit/055b02571c985c979c90deb491894b863fa9832d))
* pass systemContext to storeSession for consistent fingerprinting ([617530d](https://github.com/rynfar/meridian/commit/617530daa216daa916d72c5a612c8ee574ceff74))
* pass working directory to SDK for correct system prompt ([c0a3120](https://github.com/rynfar/meridian/commit/c0a3120d3f5db54a429ca759017f5838ff94c33f))
* pass working directory to SDK query for correct system prompt ([d7bfc42](https://github.com/rynfar/meridian/commit/d7bfc4267dcc70809ee341ed7fed576c21297c13)), closes [#18](https://github.com/rynfar/meridian/issues/18)
* passthrough mode tool_use broken for multi-turn and streaming ([#207](https://github.com/rynfar/meridian/issues/207)) ([ae2e941](https://github.com/rynfar/meridian/commit/ae2e941d0c47ad35b7dcd4b07c114aabb31be3a1))
* prevent @hono/node-server from overriding global Response/Request ([#141](https://github.com/rynfar/meridian/issues/141)) ([64b9a1d](https://github.com/rynfar/meridian/commit/64b9a1d01034de1ffb60fe0ddfb57d4c1916056b))
* prevent cross-project session contamination in fingerprint cache ([93ef050](https://github.com/rynfar/meridian/commit/93ef05030825f2668e49063d5991e188af483f5f))
* prevent empty/failed streaming responses in OpenCode proxy ([da170e7](https://github.com/rynfar/meridian/commit/da170e7f1931340d9587a68c1fc1c24b6a5a52e8))
* prevent env var loop and MCP server transport reuse with SDK &gt;=0.2.81 ([b20dfee](https://github.com/rynfar/meridian/commit/b20dfee5658738716fa329279a1f4f712aff8d90))
* prevent env var loop and MCP server transport reuse with SDK &gt;=0.2.81 ([b3f3ad6](https://github.com/rynfar/meridian/commit/b3f3ad6b3bb7ccd7fa76746987c2ef944c780690))
* **proxy:** add LRU eviction to bound session cache growth ([661f007](https://github.com/rynfar/meridian/commit/661f007300fd5ea1893a1147f3761021efd9318f))
* **proxy:** add LRU eviction to bound session cache growth ([93d7959](https://github.com/rynfar/meridian/commit/93d7959ffbfce0d44312f3d1cc4325fabfdf028a))
* **proxy:** convert blocking execSync calls to async ([fb79545](https://github.com/rynfar/meridian/commit/fb795457649653375a5122d9e3deebb8d86251df))
* **proxy:** convert blocking execSync calls to async ([e59637f](https://github.com/rynfar/meridian/commit/e59637f04728cafc5845a872c22bd7504723d9d5))
* queue concurrent streaming requests to avoid ~60s delay ([fb30a48](https://github.com/rynfar/meridian/commit/fb30a489abccb917a30c09d85c908f90a30143ee))
* queue concurrent streaming requests to avoid ~60s delay ([054dd2c](https://github.com/rynfar/meridian/commit/054dd2cc6499b51c032ccbe7a08937dbe49e51ff))
* rate-limit retry with backoff and auth status resilience ([#156](https://github.com/rynfar/meridian/issues/156)) ([f0dd8dd](https://github.com/rynfar/meridian/commit/f0dd8ddc826bc8ea5218e42e9c3619775150001d))
* redesign session management with per-message hashing, SDK-native undo, and compaction survival ([f1a7e7b](https://github.com/rynfar/meridian/commit/f1a7e7b6785a3d5b32d2e091e467d93b89862e39))
* redesign session management with per-message hashing, SDK-native undo, and compaction survival ([291e20f](https://github.com/rynfar/meridian/commit/291e20f93f91dfe8942c84a38847926b20db7598))
* reduce token overhead in passthrough mode ([#191](https://github.com/rynfar/meridian/issues/191)) ([98e8f9b](https://github.com/rynfar/meridian/commit/98e8f9b2689ad9cda4d1db511cb1fd38ee44e919))
* remap block indices across multi-turn streaming responses ([#153](https://github.com/rynfar/meridian/issues/153)) ([#159](https://github.com/rynfar/meridian/issues/159)) ([39f09ca](https://github.com/rynfar/meridian/commit/39f09cacbbc272ebf23364400a4a60489b84a7d4))
* remove bun install from publish job ([966b2ea](https://github.com/rynfar/meridian/commit/966b2ea8a06f4dc12dd4f0f19be94b3539b83dfd))
* remove bun install from publish job ([cd36411](https://github.com/rynfar/meridian/commit/cd36411193af22e779638232427dd8c49f8926e0))
* remove duplicate cleanup timer and stop re-throwing in error event handler ([ae7404a](https://github.com/rynfar/meridian/commit/ae7404af675599de2ce4159bf82ed148b6104bb8))
* remove Hono type leak from public API and fix exports ([1764596](https://github.com/rynfar/meridian/commit/17645967e0bfa993c118206b1cb672ac53cc77b0))
* remove mock.module leak that breaks session store tests ([576bbe2](https://github.com/rynfar/meridian/commit/576bbe2326aa6f6b7bc53764029940218e1d8b17))
* remove mock.module leak that breaks session store tests ([795fade](https://github.com/rynfar/meridian/commit/795fadee02e18a55f0b7e661640167b485de571f))
* replace time-based session TTL with durable count-bounded storage ([121e82d](https://github.com/rynfar/meridian/commit/121e82d95b6b84f3b6ad46d116cdc6ee8bdfe029))
* replace time-based session TTL with durable count-bounded storage ([71b2cc7](https://github.com/rynfar/meridian/commit/71b2cc7661f407c827a43b5cc1f66885c7d25041)), closes [#99](https://github.com/rynfar/meridian/issues/99)
* replace ubuntu base image with multi-stage node:22 build to fix Docker build failures ([1702a15](https://github.com/rynfar/meridian/commit/1702a15ea5ff58149bc7cceb670cf37a6baae0c4))
* resolve Claude executable path and enable true SSE streaming ([d95bacb](https://github.com/rynfar/meridian/commit/d95bacbc0b2a60f78e11086d9979ff1374383b78))
* resolve UID mismatch between claude user and docker-compose init volume ([b8da7b4](https://github.com/rynfar/meridian/commit/b8da7b4c1ad3b0fa2e38c30024aa44fbc87c761c))
* resolve UID mismatch between claude user and docker-compose init volume ([7e353ad](https://github.com/rynfar/meridian/commit/7e353adf840f94fb27d9a59cd3659e5dbceb207d))
* restore concurrency queue, idle timeout, and Docker crash recovery ([7270b47](https://github.com/rynfar/meridian/commit/7270b47451c0a6859ab815df1df0b1def4583842))
* restore MCP tools with bypassPermissions for correct tool execution ([d25e45d](https://github.com/rynfar/meridian/commit/d25e45d0ce05018840db76d13401eda9ef70cfa9))
* retry as fresh session when undo hits stale UUID ([#146](https://github.com/rynfar/meridian/issues/146)) ([67442c4](https://github.com/rynfar/meridian/commit/67442c42442af1651306f92b9eb2fa003ac29b77)), closes [#140](https://github.com/rynfar/meridian/issues/140)
* revert to Bun.serve, document known concurrent crash ([ecbaec2](https://github.com/rynfar/meridian/commit/ecbaec2b779ea8a0fa6b92f9f684a638ef98b128))
* run MCP tools in the caller project directory ([25767ea](https://github.com/rynfar/meridian/commit/25767ea8a6979dfed41e378caaac4e0dec04ac55))
* run session store tests sequentially to avoid shared module state ([bb4555c](https://github.com/rynfar/meridian/commit/bb4555c40c4d61537ae41525af20fa149dc9de87))
* session store test race condition on CI ([90f927d](https://github.com/rynfar/meridian/commit/90f927d8f0821ad7ed2548455fa96001d08510d6))
* **session-store:** add file locking and error logging ([b996a81](https://github.com/rynfar/meridian/commit/b996a81a8b8e9cb4775b584358ae16baa6aae6e8))
* **session-store:** add file locking for concurrent access safety ([10c9a3c](https://github.com/rynfar/meridian/commit/10c9a3c047978fe2e98d291254919bd992461218))
* show friendly error message when port is already in use ([7b9d96a](https://github.com/rynfar/meridian/commit/7b9d96a29cfc54ee7e9c288a4a0fa759bc51ed40)), closes [#16](https://github.com/rynfar/meridian/issues/16)
* skip file locking in session store tests ([875e136](https://github.com/rynfar/meridian/commit/875e136091ff4521364429c13db2a25907777b4a))
* skip system context and assistant messages on resume ([1698713](https://github.com/rynfar/meridian/commit/1698713c0206716647e51392f056cb1aabb05f74))
* stabilize fingerprint resume by removing volatile systemContext and normalizing content format ([3256aac](https://github.com/rynfar/meridian/commit/3256aacd32528f1d82e4298306e12d31296a9ef3))
* stabilize fingerprint resume by removing volatile systemContext and normalizing content format ([be88868](https://github.com/rynfar/meridian/commit/be88868a21da4239644af5c405de12f4f970ce5f)), closes [#111](https://github.com/rynfar/meridian/issues/111)
* treat identical message replay as diverged, not continuation ([c819b4e](https://github.com/rynfar/meridian/commit/c819b4ec5bf2452f1eddb76ee99fd123caa52a1a))
* treat identical message replay as diverged, not continuation ([465eb19](https://github.com/rynfar/meridian/commit/465eb194c41e0790947e735dfc5a291b34f7e494)), closes [#171](https://github.com/rynfar/meridian/issues/171)
* trigger npm publish with token ([c603363](https://github.com/rynfar/meridian/commit/c60336316102e440c22164eb5656a8142cea4cf0))
* update runCli test mock to match ProxyInstance shape ([29429f2](https://github.com/rynfar/meridian/commit/29429f25d9d4481a50c0de0934c95996d3a6343d))
* update SDK and fix streaming to filter tool_use blocks ([ae4d7ea](https://github.com/rynfar/meridian/commit/ae4d7ea4614f5f0774d505385b6248dbcbc65bc5))
* use subscription type to determine sonnet model variant ([#139](https://github.com/rynfar/meridian/issues/139)) ([7aee13c](https://github.com/rynfar/meridian/commit/7aee13c6f2e766dab77924138c35ce5d96efa778))

## [1.23.1](https://github.com/rynfar/meridian/compare/v1.23.0...v1.23.1) (2026-04-01)


### Bug Fixes

* capture subprocess stderr to surface real exit-code-1 failures ([#213](https://github.com/rynfar/meridian/issues/213)) ([40eeda7](https://github.com/rynfar/meridian/commit/40eeda7c0219213c29f72ce84b44a2676e7442b3))

## [1.23.0](https://github.com/rynfar/meridian/compare/v1.22.2...v1.23.0) (2026-04-01)


### Features

* add env var to disable file change summaries ([#209](https://github.com/rynfar/meridian/issues/209)) ([374293f](https://github.com/rynfar/meridian/commit/374293feab42d554cf7dd41df377ac9e1d6a2c50))

## [1.22.2](https://github.com/rynfar/meridian/compare/v1.22.1...v1.22.2) (2026-04-01)


### Bug Fixes

* passthrough mode tool_use broken for multi-turn and streaming ([#207](https://github.com/rynfar/meridian/issues/207)) ([ae2e941](https://github.com/rynfar/meridian/commit/ae2e941d0c47ad35b7dcd4b07c114aabb31be3a1))

## [1.22.1](https://github.com/rynfar/meridian/compare/v1.22.0...v1.22.1) (2026-03-30)


### Bug Fixes

* add --version and --help flags to CLI ([#196](https://github.com/rynfar/meridian/issues/196)) ([029d049](https://github.com/rynfar/meridian/commit/029d04936cead82fd845d048fcd3dfb2b286c181))

## [1.22.0](https://github.com/rynfar/meridian/compare/v1.21.1...v1.22.0) (2026-03-30)


### Features

* file change visibility in responses ([#189](https://github.com/rynfar/meridian/issues/189)) ([#192](https://github.com/rynfar/meridian/issues/192)) ([9112d4a](https://github.com/rynfar/meridian/commit/9112d4a01b55c13e0dcb2b6dba4c5ec713f2c65a))


### Bug Fixes

* reduce token overhead in passthrough mode ([#191](https://github.com/rynfar/meridian/issues/191)) ([98e8f9b](https://github.com/rynfar/meridian/commit/98e8f9b2689ad9cda4d1db511cb1fd38ee44e919))

## [1.21.1](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.21.0...v1.21.1) (2026-03-29)


### Bug Fixes

* emit message_delta and message_stop before error on mid-stream failures ([#185](https://github.com/rynfar/opencode-claude-max-proxy/issues/185)) ([8bd9b48](https://github.com/rynfar/opencode-claude-max-proxy/commit/8bd9b48a69016a75a512c68fc9e79bbc2b2a09cd)), closes [#168](https://github.com/rynfar/opencode-claude-max-proxy/issues/168)

## [1.21.0](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.20.0...v1.21.0) (2026-03-29)


### Features

* Crush (Charm) agent adapter with full E2E test suite ([#183](https://github.com/rynfar/opencode-claude-max-proxy/issues/183)) ([7395b1f](https://github.com/rynfar/opencode-claude-max-proxy/commit/7395b1fc91d67274c7dbf0ef695dd6ef51608e85))

## [1.20.0](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.19.4...v1.20.0) (2026-03-29)


### Features

* Droid (Factory AI) agent adapter ([#181](https://github.com/rynfar/opencode-claude-max-proxy/issues/181)) ([b07d2d4](https://github.com/rynfar/opencode-claude-max-proxy/commit/b07d2d45a12b4e1a91ed49a6df2e040c2fd3fba0))

## [1.19.4](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.19.3...v1.19.4) (2026-03-29)


### Bug Fixes

* CI workflow must use npm test, not bun test ([1644484](https://github.com/rynfar/opencode-claude-max-proxy/commit/1644484b1990adc401a9e8b01d4cd4e41e5df193))

## [1.19.3](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.19.2...v1.19.3) (2026-03-29)


### Bug Fixes

* run session store tests sequentially to avoid shared module state ([bb4555c](https://github.com/rynfar/opencode-claude-max-proxy/commit/bb4555c40c4d61537ae41525af20fa149dc9de87))

## [1.19.2](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.19.1...v1.19.2) (2026-03-28)


### Bug Fixes

* migrate all session store tests to setSessionStoreDir ([fc8d72b](https://github.com/rynfar/opencode-claude-max-proxy/commit/fc8d72be677a8cb4fdcb734cb8ad5b83626ce5ea))

## [1.19.1](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.19.0...v1.19.1) (2026-03-28)


### Bug Fixes

* skip file locking in session store tests ([875e136](https://github.com/rynfar/opencode-claude-max-proxy/commit/875e136091ff4521364429c13db2a25907777b4a))

## [1.19.0](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.18.2...v1.19.0) (2026-03-27)


### Features

* show client model version in telemetry ([f77095f](https://github.com/rynfar/opencode-claude-max-proxy/commit/f77095ff8ca8901bd2370b2735772102854a565a))
* show client model version in telemetry ([f3b8aa0](https://github.com/rynfar/opencode-claude-max-proxy/commit/f3b8aa0bf5a53b44a137d0be2c5177a1dc8ab2ed)), closes [#169](https://github.com/rynfar/opencode-claude-max-proxy/issues/169)


### Bug Fixes

* treat identical message replay as diverged, not continuation ([c819b4e](https://github.com/rynfar/opencode-claude-max-proxy/commit/c819b4ec5bf2452f1eddb76ee99fd123caa52a1a))
* treat identical message replay as diverged, not continuation ([465eb19](https://github.com/rynfar/opencode-claude-max-proxy/commit/465eb194c41e0790947e735dfc5a291b34f7e494)), closes [#171](https://github.com/rynfar/opencode-claude-max-proxy/issues/171)

## [1.18.2](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.18.1...v1.18.2) (2026-03-26)


### Bug Fixes

* session store test race condition on CI ([90f927d](https://github.com/rynfar/opencode-claude-max-proxy/commit/90f927d8f0821ad7ed2548455fa96001d08510d6))

## [1.18.1](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.18.0...v1.18.1) (2026-03-26)


### Bug Fixes

* ensure Docker entrypoint scripts are executable ([#142](https://github.com/rynfar/opencode-claude-max-proxy/issues/142)) ([6888f32](https://github.com/rynfar/opencode-claude-max-proxy/commit/6888f32fa0a7355f702f44b101fe0629ae1a8201))
* make CLAUDE_PROXY_WORKDIR override extracted cwd ([#154](https://github.com/rynfar/opencode-claude-max-proxy/issues/154)) ([#158](https://github.com/rynfar/opencode-claude-max-proxy/issues/158)) ([7c68ee6](https://github.com/rynfar/opencode-claude-max-proxy/commit/7c68ee64435a53c1e0fec3025e688f067f0089c0))
* rate-limit retry with backoff and auth status resilience ([#156](https://github.com/rynfar/opencode-claude-max-proxy/issues/156)) ([f0dd8dd](https://github.com/rynfar/opencode-claude-max-proxy/commit/f0dd8ddc826bc8ea5218e42e9c3619775150001d))
* remap block indices across multi-turn streaming responses ([#153](https://github.com/rynfar/opencode-claude-max-proxy/issues/153)) ([#159](https://github.com/rynfar/opencode-claude-max-proxy/issues/159)) ([39f09ca](https://github.com/rynfar/opencode-claude-max-proxy/commit/39f09cacbbc272ebf23364400a4a60489b84a7d4))

## [1.18.0](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.17.2...v1.18.0) (2026-03-26)


### Features

* detect rate-limited accounts and fall back from 1m models ([#149](https://github.com/rynfar/opencode-claude-max-proxy/issues/149)) ([1b56c0b](https://github.com/rynfar/opencode-claude-max-proxy/commit/1b56c0b02b7de1f7ac6f04dc27f72a23949f43ab))

## [1.17.2](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.17.1...v1.17.2) (2026-03-25)


### Bug Fixes

* cache failed auth status lookups to avoid repeated exec calls ([#145](https://github.com/rynfar/opencode-claude-max-proxy/issues/145)) ([4a79701](https://github.com/rynfar/opencode-claude-max-proxy/commit/4a7970109586b7eb07907eb547c40bcb9c7867ca))
* retry as fresh session when undo hits stale UUID ([#146](https://github.com/rynfar/opencode-claude-max-proxy/issues/146)) ([67442c4](https://github.com/rynfar/opencode-claude-max-proxy/commit/67442c42442af1651306f92b9eb2fa003ac29b77)), closes [#140](https://github.com/rynfar/opencode-claude-max-proxy/issues/140)
* use subscription type to determine sonnet model variant ([#139](https://github.com/rynfar/opencode-claude-max-proxy/issues/139)) ([7aee13c](https://github.com/rynfar/opencode-claude-max-proxy/commit/7aee13c6f2e766dab77924138c35ce5d96efa778))

## [1.17.1](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.17.0...v1.17.1) (2026-03-25)


### Bug Fixes

* prevent @hono/node-server from overriding global Response/Request ([#141](https://github.com/rynfar/opencode-claude-max-proxy/issues/141)) ([64b9a1d](https://github.com/rynfar/opencode-claude-max-proxy/commit/64b9a1d01034de1ffb60fe0ddfb57d4c1916056b))

## [1.17.0](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.16.2...v1.17.0) (2026-03-24)


### Features

* add diagnostic log viewer to telemetry dashboard ([d7ab690](https://github.com/rynfar/opencode-claude-max-proxy/commit/d7ab690236f08e6f5c2cba9d043666a7efe8d33f))
* add tabbed layout to telemetry dashboard ([6800ea5](https://github.com/rynfar/opencode-claude-max-proxy/commit/6800ea56e6a09744f50e24ca12a0b40ae50c6abf))
* telemetry diagnostic log viewer with tabbed dashboard ([94f6c8b](https://github.com/rynfar/opencode-claude-max-proxy/commit/94f6c8bf30ddc31f384efe0c481168b6ddf305e9))


### Bug Fixes

* escape quotes in dashboard onclick handlers ([6728fc3](https://github.com/rynfar/opencode-claude-max-proxy/commit/6728fc31ea1679d653a89a7ea7622807cb95a0c1))

## [1.16.2](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.16.1...v1.16.2) (2026-03-24)


### Bug Fixes

* redesign session management with per-message hashing, SDK-native undo, and compaction survival ([f1a7e7b](https://github.com/rynfar/opencode-claude-max-proxy/commit/f1a7e7b6785a3d5b32d2e091e467d93b89862e39))
* redesign session management with per-message hashing, SDK-native undo, and compaction survival ([291e20f](https://github.com/rynfar/opencode-claude-max-proxy/commit/291e20f93f91dfe8942c84a38847926b20db7598))

## [1.16.1](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.16.0...v1.16.1) (2026-03-24)


### Bug Fixes

* enable 1M context window for Sonnet models ([0e3464a](https://github.com/rynfar/opencode-claude-max-proxy/commit/0e3464ab8f6f8acd2eff118f8bbd49f446d442c4))
* enable 1M context window for Sonnet models ([08dc8ff](https://github.com/rynfar/opencode-claude-max-proxy/commit/08dc8ff17624cacc54a5b6cecb072a118c7f46ea)), closes [#124](https://github.com/rynfar/opencode-claude-max-proxy/issues/124)
* extract client working directory from system prompt for remote proxy ([fbf8cfb](https://github.com/rynfar/opencode-claude-max-proxy/commit/fbf8cfb2a56e478490e823e3dceedadb4646b5ef))
* extract client working directory from system prompt for remote proxy ([10279ec](https://github.com/rynfar/opencode-claude-max-proxy/commit/10279ec044a04f0001bc2dc79d24eed07769f05e)), closes [#123](https://github.com/rynfar/opencode-claude-max-proxy/issues/123)
* optimize Docker layer ordering to cache dependencies ([dd4351a](https://github.com/rynfar/opencode-claude-max-proxy/commit/dd4351ad52f1a558ed143595a9fffa8ae8a449c9))
* optimize Docker layer ordering to cache dependencies ([8f29948](https://github.com/rynfar/opencode-claude-max-proxy/commit/8f2994844abc9413abfcd9faf96767d1eadad8f4)), closes [#125](https://github.com/rynfar/opencode-claude-max-proxy/issues/125)

## [1.16.0](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.15.3...v1.16.0) (2026-03-24)


### Features

* add build pipeline for npm publishing, remove runtime Bun dependency ([4f62897](https://github.com/rynfar/opencode-claude-max-proxy/commit/4f6289729608dad3bcf9e89833bc59506fe89efa))
* add proxyOverheadMs metric to telemetry ([5c573b1](https://github.com/rynfar/opencode-claude-max-proxy/commit/5c573b1b3c95a9a30e4cc77408ec08e47e4a2c24))
* add proxyOverheadMs metric to telemetry ([049063e](https://github.com/rynfar/opencode-claude-max-proxy/commit/049063ee9df27ca3a100e9eb9e3eeba367560eaa)), closes [#104](https://github.com/rynfar/opencode-claude-max-proxy/issues/104)
* add request debug logging for tool loop visibility ([0051d60](https://github.com/rynfar/opencode-claude-max-proxy/commit/0051d601d923cd0775fcde88d488d399ba915e63))
* add session resume support for conversation continuity ([c40ff63](https://github.com/rynfar/opencode-claude-max-proxy/commit/c40ff63149db52c68ebde816aaf13546cfd2d27f))
* add telemetry dashboard with request performance tracking ([def290f](https://github.com/rynfar/opencode-claude-max-proxy/commit/def290f975ed8c1229ecde13d9c1742142ce2e78))
* add telemetry dashboard with request performance tracking ([79c04a2](https://github.com/rynfar/opencode-claude-max-proxy/commit/79c04a2179690e857c1e8998d4ea1b432d7a3082)), closes [#81](https://github.com/rynfar/opencode-claude-max-proxy/issues/81)
* Claude Max proxy for OpenCode ([b9df612](https://github.com/rynfar/opencode-claude-max-proxy/commit/b9df6121564b90b3dbbf821f981d67851d7a4e1e))
* clear error messages for auth failures and SDK crashes ([4e21e9a](https://github.com/rynfar/opencode-claude-max-proxy/commit/4e21e9a735a90620806253e6db410b36895708b4))
* concurrency control, auto-restart supervisor, error handling ([318ca75](https://github.com/rynfar/opencode-claude-max-proxy/commit/318ca751e3d1c6af1d7c29a86744da959b47e386))
* Docker support and README install options ([cfb8396](https://github.com/rynfar/opencode-claude-max-proxy/commit/cfb8396878ab7194ab5c8039e6a0c7abb68368a0))
* Docker support and README install options ([d61670e](https://github.com/rynfar/opencode-claude-max-proxy/commit/d61670eaa7ec2004743cf505ceffd359dc11166b)), closes [#15](https://github.com/rynfar/opencode-claude-max-proxy/issues/15)
* enable 1M context window for Opus models ([e23afba](https://github.com/rynfar/opencode-claude-max-proxy/commit/e23afba9e0936fe814bcd31e162512571e9805a6))
* enable concurrent requests for subagent support (Phase 3) ([34452a3](https://github.com/rynfar/opencode-claude-max-proxy/commit/34452a332c91c047812b0073b576807d1c106dfd))
* error classification, health endpoint, and startup auth check ([43a80f1](https://github.com/rynfar/opencode-claude-max-proxy/commit/43a80f1754499830e1e85adbd82eb65bb0212b42))
* export TypeScript declarations from dist ([cd06761](https://github.com/rynfar/opencode-claude-max-proxy/commit/cd06761b761b3196df2db47c12e32956c4f82e4c))
* forward tool_use blocks to clients (Phase 1) ([6042cd7](https://github.com/rynfar/opencode-claude-max-proxy/commit/6042cd70f79bb1a7c66ca0f5e091ee19dd28a256))
* fuzzy match agent names for reliable subagent delegation ([fec9516](https://github.com/rynfar/opencode-claude-max-proxy/commit/fec9516b55341461c19129e94d3cc7d316876d71))
* fuzzy match agent names to fix invalid subagent_type values ([5364124](https://github.com/rynfar/opencode-claude-max-proxy/commit/53641241bee09f7aa11ba0da7c235cd68c54d190))
* multimodal content support (images, documents, files) ([0e6fc7a](https://github.com/rynfar/opencode-claude-max-proxy/commit/0e6fc7ac6ef894a86d05fcd665a992816ba86139))
* multimodal content support (images, documents, files) ([bc072cb](https://github.com/rynfar/opencode-claude-max-proxy/commit/bc072cbcbb18521328cc1e5309016f197d9d0040))
* passthrough mode for multi-model agent delegation ([4836a48](https://github.com/rynfar/opencode-claude-max-proxy/commit/4836a48889a110050e5ffdbc6fabf4a547e30c95))
* passthrough mode for multi-model agent delegation ([a74ced9](https://github.com/rynfar/opencode-claude-max-proxy/commit/a74ced9350be19a9916c13a944540135d9c4eabb)), closes [#21](https://github.com/rynfar/opencode-claude-max-proxy/issues/21)
* per-terminal proxy launcher and shared session store ([836102c](https://github.com/rynfar/opencode-claude-max-proxy/commit/836102cb8d9b36acc88e3d4e19d753df0515020c))
* per-terminal proxy launcher and shared session store ([d2ace88](https://github.com/rynfar/opencode-claude-max-proxy/commit/d2ace88a927b225a148bc5e4239b779d3ddf6a78))
* PreToolUse hook for reliable subagent delegation ([01df852](https://github.com/rynfar/opencode-claude-max-proxy/commit/01df852ef0d1ffd0bb888f2d6c0e392933c52b5e))
* register OpenCode tools as MCP tools in passthrough mode ([e683539](https://github.com/rynfar/opencode-claude-max-proxy/commit/e6835398611374ca924d9e389d64c27ca5ce88c5))
* register SDK agent definitions from OpenCode's Task tool ([afa480f](https://github.com/rynfar/opencode-claude-max-proxy/commit/afa480f2c0d39c1c88fec721137615f93e1a9d13))
* remove internal MCP tools, use maxTurns: 1 (Phase 2) ([a740574](https://github.com/rynfar/opencode-claude-max-proxy/commit/a740574e1a91bb78fab8f7c717b3c16285ab0fb4))
* restore MCP tool federation for multi-turn agent sessions ([099a830](https://github.com/rynfar/opencode-claude-max-proxy/commit/099a830ca7f48d060db4acd923cebee68a3e7fd0))
* session resume support for conversation continuity ([1e98be0](https://github.com/rynfar/opencode-claude-max-proxy/commit/1e98be0f8ffb9ff1c4d0d2c244c84a34b2504f32))
* transparent API proxy with full tool execution and subagent support ([96be81c](https://github.com/rynfar/opencode-claude-max-proxy/commit/96be81cb0f2e0420ad84b0b762bd0acf9832191e))
* true concurrent SDK sessions (no serialization) ([6dd5aa0](https://github.com/rynfar/opencode-claude-max-proxy/commit/6dd5aa02132bd94257a1b400bd78047bd5fc851b))
* use PreToolUse hook for agent name correction (replaces stream hacks) ([7cb37b6](https://github.com/rynfar/opencode-claude-max-proxy/commit/7cb37b66051b26058baf500da035ac600f51b8b9))
* validate passthrough architecture concept ([deed3db](https://github.com/rynfar/opencode-claude-max-proxy/commit/deed3dbf1b3bfc42f80a0983e6ea5094e09ae2d6))


### Bug Fixes

* add NPM_TOKEN to publish workflow ([8339bb0](https://github.com/rynfar/opencode-claude-max-proxy/commit/8339bb09d258f54df6dbd96df96192ec25f20b37))
* add SSE heartbeat to prevent connection resets ([194fd51](https://github.com/rynfar/opencode-claude-max-proxy/commit/194fd51e2fdf375cbac06fbfcf634800adab5d72))
* add SSE heartbeat to prevent connection resets ([ec7120d](https://github.com/rynfar/opencode-claude-max-proxy/commit/ec7120d22eef490e146530e5d66c1d90b055d0b5)), closes [#1](https://github.com/rynfar/opencode-claude-max-proxy/issues/1)
* add workingDirectory to fingerprint hash for cross-project isolation ([69cfa1a](https://github.com/rynfar/opencode-claude-max-proxy/commit/69cfa1af4f22229494bcc1c3f1cd13dcbe54280a)), closes [#111](https://github.com/rynfar/opencode-claude-max-proxy/issues/111)
* allow configuring MCP tool working directory via env var ([b4d7d74](https://github.com/rynfar/opencode-claude-max-proxy/commit/b4d7d740658fe70602b4db8d62c15af5ecb34b28))
* block all Claude Code-only tools in passthrough mode ([92fbe7b](https://github.com/rynfar/opencode-claude-max-proxy/commit/92fbe7bd6ade265d70726c672ff9f4c119d42d3d)), closes [#35](https://github.com/rynfar/opencode-claude-max-proxy/issues/35)
* block Claude Code-only tools in passthrough mode ([c06d1ea](https://github.com/rynfar/opencode-claude-max-proxy/commit/c06d1ea0ecbaaac984c129d3121185badcd1de7f)), closes [#35](https://github.com/rynfar/opencode-claude-max-proxy/issues/35)
* block CLAUDE_CODE_ONLY_TOOLS in normal (non-passthrough) mode ([54839b2](https://github.com/rynfar/opencode-claude-max-proxy/commit/54839b2b512e7172b0973de1596287505980fe74))
* block CLAUDE_CODE_ONLY_TOOLS in normal (non-passthrough) mode ([46be89a](https://github.com/rynfar/opencode-claude-max-proxy/commit/46be89aae0be674d94111b2b9bb597363ec25463))
* block SDK built-in tools, enforce MCP-only tool execution ([ca1f8e1](https://github.com/rynfar/opencode-claude-max-proxy/commit/ca1f8e163b6f00f047a709a2d9b4ea581be0d6a9))
* block SDK tools with schema-incompatible OpenCode equivalents ([5bfd10f](https://github.com/rynfar/opencode-claude-max-proxy/commit/5bfd10f9b4b0900954b17c153846cf9f2f79b292))
* concurrent requests with auto-restart supervisor ([1a8f695](https://github.com/rynfar/opencode-claude-max-proxy/commit/1a8f6951437aeea6ea70c75c382c2d4c0bd582e5))
* deduplicate message_start/stop events in multi-turn streaming ([23a0044](https://github.com/rynfar/opencode-claude-max-proxy/commit/23a0044bc4d06be97b002e83438b951c04d2251b)), closes [#20](https://github.com/rynfar/opencode-claude-max-proxy/issues/20)
* deduplicate streaming events for cleaner multi-turn responses ([b98b2dd](https://github.com/rynfar/opencode-claude-max-proxy/commit/b98b2dd130acc464845f718177217ce66ce53a2f))
* deduplicate tool_use blocks in streaming passthrough mode ([f8238b9](https://github.com/rynfar/opencode-claude-max-proxy/commit/f8238b9e45f47da9c6ca0eaa3b812199dde800f6))
* deduplicate tool_use blocks in streaming passthrough mode ([0007887](https://github.com/rynfar/opencode-claude-max-proxy/commit/000788786ed8a9d98a9ced2ad75ac36a8f6cc4d3)), closes [#69](https://github.com/rynfar/opencode-claude-max-proxy/issues/69)
* deny Task tool retries via canUseTool callback ([8b1a8b0](https://github.com/rynfar/opencode-claude-max-proxy/commit/8b1a8b0b4fb229b5e7743f8a839eba5ab6111f3b))
* detect conversation divergence (undo/edit) via lineage hashing ([ced5819](https://github.com/rynfar/opencode-claude-max-proxy/commit/ced58192a0af583db2e01311f80d7db6ed8908e6))
* detect conversation divergence (undo/edit) via lineage hashing ([a09558a](https://github.com/rynfar/opencode-claude-max-proxy/commit/a09558a789ce7b133021f43c3ec3ec85f71014b5)), closes [#86](https://github.com/rynfar/opencode-claude-max-proxy/issues/86)
* deterministically normalize agent names in task tool_use blocks ([64133e1](https://github.com/rynfar/opencode-claude-max-proxy/commit/64133e1928836faf3d5347188183e540209ae8ca))
* disable all tools in Claude Code sessions ([7fab74c](https://github.com/rynfar/opencode-claude-max-proxy/commit/7fab74ca05e95124d6ea75bc95314cbcea51d118))
* Docker auth persistence and non-root user ([afa18f7](https://github.com/rynfar/opencode-claude-max-proxy/commit/afa18f7e9973d651e0f14f1e0623c51d9c8eb0ea))
* Docker auth persistence and non-root user ([c4f58a6](https://github.com/rynfar/opencode-claude-max-proxy/commit/c4f58a68d3630aed1af863df2bdc7fbf034d92eb)), closes [#15](https://github.com/rynfar/opencode-claude-max-proxy/issues/15)
* export TypeScript declaration files from distFix/types export ([3a50c93](https://github.com/rynfar/opencode-claude-max-proxy/commit/3a50c93ce55ccd40e9554f061ac0b852ec916df6))
* filter MCP tool events from stream, forward only client-facing tools ([18a0280](https://github.com/rynfar/opencode-claude-max-proxy/commit/18a02805680c29c96dd53788601577c78c709b33))
* include mcpTools.ts in published package files ([10d8ee8](https://github.com/rynfar/opencode-claude-max-proxy/commit/10d8ee8441dada2fd454328161e4471de79e9776))
* include mcpTools.ts in published package files ([5039707](https://github.com/rynfar/opencode-claude-max-proxy/commit/50397077c86627a9a5103a0e69dd781cae5cd145))
* include src/plugin/ in published package files ([799e29e](https://github.com/rynfar/opencode-claude-max-proxy/commit/799e29e0c0ad9357518fecdb32f7a92715f2abac))
* include system prompt context in proxy requests ([948b8fb](https://github.com/rynfar/opencode-claude-max-proxy/commit/948b8fb64c6a3d6d8e7434d668334eaee78258fa))
* increase session TTL to 24 hours, verified end-to-end ([181a5fe](https://github.com/rynfar/opencode-claude-max-proxy/commit/181a5fe741507291fcad3bbb64b97076f45f2ba9))
* inject agent type hints to prevent capitalization errors ([172dca1](https://github.com/rynfar/opencode-claude-max-proxy/commit/172dca1b7180c25a484b53ab2d1b766dc2113c2f))
* make tsconfig.json optional in Docker COPY to prevent build failure ([9526f54](https://github.com/rynfar/opencode-claude-max-proxy/commit/9526f54323ec6d8f2f603f9d9fd9d1e5dd227cee))
* make tsconfig.json optional in Docker COPY to prevent build failure ([fe61ebf](https://github.com/rynfar/opencode-claude-max-proxy/commit/fe61ebf3ec65eae8940a71b1d5bc2ca15fb3e860)), closes [#70](https://github.com/rynfar/opencode-claude-max-proxy/issues/70)
* mock Date.now in pruning test to prevent CI failure ([5ca8653](https://github.com/rynfar/opencode-claude-max-proxy/commit/5ca8653a854960ef2998c3850d804e6a192ab10f))
* mock Date.now in pruning test to prevent flaky CI failure ([ea56c74](https://github.com/rynfar/opencode-claude-max-proxy/commit/ea56c74ebeaa6275daa43a5aba6892c5f78558f7))
* move npm publish into release-please workflow ([82db07c](https://github.com/rynfar/opencode-claude-max-proxy/commit/82db07c07bf87bfc69ae08cc8f24c007408ad3ed))
* move npm publish into release-please workflow ([f7c4b2c](https://github.com/rynfar/opencode-claude-max-proxy/commit/f7c4b2c08a6993d20239e63b9fb668017577ab32))
* npm publish with automation token ([230b185](https://github.com/rynfar/opencode-claude-max-proxy/commit/230b185a4b75dff8826d1a63bffbc975502c7d4c))
* only block tools with no OpenCode equivalent ([cc73e9e](https://github.com/rynfar/opencode-claude-max-proxy/commit/cc73e9eac063ac22053e84c9244dc9c8de6a2a0e)), closes [#35](https://github.com/rynfar/opencode-claude-max-proxy/issues/35)
* only send new messages on resume, not full history ([b1e101b](https://github.com/rynfar/opencode-claude-max-proxy/commit/b1e101b0dec5056fe1df18f23adebc4734c2230c))
* only send new messages on resume, not full history ([5dcbae3](https://github.com/rynfar/opencode-claude-max-proxy/commit/5dcbae3917070a4b5fe3db1fd480b96bfd6c883a)), closes [#49](https://github.com/rynfar/opencode-claude-max-proxy/issues/49)
* optimize docker-compose with lightweight init and dedup config ([a737190](https://github.com/rynfar/opencode-claude-max-proxy/commit/a737190449d1e0feaa05c6b6d23c1affda05e08f))
* optimize Dockerfile with multi-stage build and node:22-slim runtime ([679ceef](https://github.com/rynfar/opencode-claude-max-proxy/commit/679ceefd2f7f74a596959d3b64a7d5cf4de06737))
* pass OpenCode system prompt via SDK appendSystemPrompt ([1375a7e](https://github.com/rynfar/opencode-claude-max-proxy/commit/1375a7ed32740cca5e7fc25397e7ac5f79d9e8e8))
* pass OpenCode system prompt via SDK appendSystemPrompt ([9ff630c](https://github.com/rynfar/opencode-claude-max-proxy/commit/9ff630c0dca72525cc157652a4c2409c2e9d1e84)), closes [#74](https://github.com/rynfar/opencode-claude-max-proxy/issues/74)
* pass system prompt via appendSystemPrompt instead of merging into prompt ([2b55399](https://github.com/rynfar/opencode-claude-max-proxy/commit/2b5539919de9d538e142b0d5b81f83ef9d513a90))
* pass systemContext to storeSession for consistent fingerprinting ([055b025](https://github.com/rynfar/opencode-claude-max-proxy/commit/055b02571c985c979c90deb491894b863fa9832d))
* pass systemContext to storeSession for consistent fingerprinting ([617530d](https://github.com/rynfar/opencode-claude-max-proxy/commit/617530daa216daa916d72c5a612c8ee574ceff74))
* pass working directory to SDK for correct system prompt ([c0a3120](https://github.com/rynfar/opencode-claude-max-proxy/commit/c0a3120d3f5db54a429ca759017f5838ff94c33f))
* pass working directory to SDK query for correct system prompt ([d7bfc42](https://github.com/rynfar/opencode-claude-max-proxy/commit/d7bfc4267dcc70809ee341ed7fed576c21297c13)), closes [#18](https://github.com/rynfar/opencode-claude-max-proxy/issues/18)
* prevent cross-project session contamination in fingerprint cache ([93ef050](https://github.com/rynfar/opencode-claude-max-proxy/commit/93ef05030825f2668e49063d5991e188af483f5f))
* prevent empty/failed streaming responses in OpenCode proxy ([da170e7](https://github.com/rynfar/opencode-claude-max-proxy/commit/da170e7f1931340d9587a68c1fc1c24b6a5a52e8))
* prevent env var loop and MCP server transport reuse with SDK &gt;=0.2.81 ([b20dfee](https://github.com/rynfar/opencode-claude-max-proxy/commit/b20dfee5658738716fa329279a1f4f712aff8d90))
* prevent env var loop and MCP server transport reuse with SDK &gt;=0.2.81 ([b3f3ad6](https://github.com/rynfar/opencode-claude-max-proxy/commit/b3f3ad6b3bb7ccd7fa76746987c2ef944c780690))
* **proxy:** add LRU eviction to bound session cache growth ([661f007](https://github.com/rynfar/opencode-claude-max-proxy/commit/661f007300fd5ea1893a1147f3761021efd9318f))
* **proxy:** add LRU eviction to bound session cache growth ([93d7959](https://github.com/rynfar/opencode-claude-max-proxy/commit/93d7959ffbfce0d44312f3d1cc4325fabfdf028a))
* **proxy:** convert blocking execSync calls to async ([fb79545](https://github.com/rynfar/opencode-claude-max-proxy/commit/fb795457649653375a5122d9e3deebb8d86251df))
* **proxy:** convert blocking execSync calls to async ([e59637f](https://github.com/rynfar/opencode-claude-max-proxy/commit/e59637f04728cafc5845a872c22bd7504723d9d5))
* queue concurrent streaming requests to avoid ~60s delay ([fb30a48](https://github.com/rynfar/opencode-claude-max-proxy/commit/fb30a489abccb917a30c09d85c908f90a30143ee))
* queue concurrent streaming requests to avoid ~60s delay ([054dd2c](https://github.com/rynfar/opencode-claude-max-proxy/commit/054dd2cc6499b51c032ccbe7a08937dbe49e51ff))
* remove bun install from publish job ([966b2ea](https://github.com/rynfar/opencode-claude-max-proxy/commit/966b2ea8a06f4dc12dd4f0f19be94b3539b83dfd))
* remove bun install from publish job ([cd36411](https://github.com/rynfar/opencode-claude-max-proxy/commit/cd36411193af22e779638232427dd8c49f8926e0))
* remove duplicate cleanup timer and stop re-throwing in error event handler ([ae7404a](https://github.com/rynfar/opencode-claude-max-proxy/commit/ae7404af675599de2ce4159bf82ed148b6104bb8))
* remove Hono type leak from public API and fix exports ([1764596](https://github.com/rynfar/opencode-claude-max-proxy/commit/17645967e0bfa993c118206b1cb672ac53cc77b0))
* remove mock.module leak that breaks session store tests ([576bbe2](https://github.com/rynfar/opencode-claude-max-proxy/commit/576bbe2326aa6f6b7bc53764029940218e1d8b17))
* remove mock.module leak that breaks session store tests ([795fade](https://github.com/rynfar/opencode-claude-max-proxy/commit/795fadee02e18a55f0b7e661640167b485de571f))
* replace time-based session TTL with durable count-bounded storage ([121e82d](https://github.com/rynfar/opencode-claude-max-proxy/commit/121e82d95b6b84f3b6ad46d116cdc6ee8bdfe029))
* replace time-based session TTL with durable count-bounded storage ([71b2cc7](https://github.com/rynfar/opencode-claude-max-proxy/commit/71b2cc7661f407c827a43b5cc1f66885c7d25041)), closes [#99](https://github.com/rynfar/opencode-claude-max-proxy/issues/99)
* replace ubuntu base image with multi-stage node:22 build to fix Docker build failures ([1702a15](https://github.com/rynfar/opencode-claude-max-proxy/commit/1702a15ea5ff58149bc7cceb670cf37a6baae0c4))
* resolve Claude executable path and enable true SSE streaming ([d95bacb](https://github.com/rynfar/opencode-claude-max-proxy/commit/d95bacbc0b2a60f78e11086d9979ff1374383b78))
* resolve UID mismatch between claude user and docker-compose init volume ([b8da7b4](https://github.com/rynfar/opencode-claude-max-proxy/commit/b8da7b4c1ad3b0fa2e38c30024aa44fbc87c761c))
* resolve UID mismatch between claude user and docker-compose init volume ([7e353ad](https://github.com/rynfar/opencode-claude-max-proxy/commit/7e353adf840f94fb27d9a59cd3659e5dbceb207d))
* restore concurrency queue, idle timeout, and Docker crash recovery ([7270b47](https://github.com/rynfar/opencode-claude-max-proxy/commit/7270b47451c0a6859ab815df1df0b1def4583842))
* restore MCP tools with bypassPermissions for correct tool execution ([d25e45d](https://github.com/rynfar/opencode-claude-max-proxy/commit/d25e45d0ce05018840db76d13401eda9ef70cfa9))
* revert to Bun.serve, document known concurrent crash ([ecbaec2](https://github.com/rynfar/opencode-claude-max-proxy/commit/ecbaec2b779ea8a0fa6b92f9f684a638ef98b128))
* run MCP tools in the caller project directory ([25767ea](https://github.com/rynfar/opencode-claude-max-proxy/commit/25767ea8a6979dfed41e378caaac4e0dec04ac55))
* **session-store:** add file locking and error logging ([b996a81](https://github.com/rynfar/opencode-claude-max-proxy/commit/b996a81a8b8e9cb4775b584358ae16baa6aae6e8))
* **session-store:** add file locking for concurrent access safety ([10c9a3c](https://github.com/rynfar/opencode-claude-max-proxy/commit/10c9a3c047978fe2e98d291254919bd992461218))
* show friendly error message when port is already in use ([7b9d96a](https://github.com/rynfar/opencode-claude-max-proxy/commit/7b9d96a29cfc54ee7e9c288a4a0fa759bc51ed40)), closes [#16](https://github.com/rynfar/opencode-claude-max-proxy/issues/16)
* skip system context and assistant messages on resume ([1698713](https://github.com/rynfar/opencode-claude-max-proxy/commit/1698713c0206716647e51392f056cb1aabb05f74))
* stabilize fingerprint resume by removing volatile systemContext and normalizing content format ([3256aac](https://github.com/rynfar/opencode-claude-max-proxy/commit/3256aacd32528f1d82e4298306e12d31296a9ef3))
* stabilize fingerprint resume by removing volatile systemContext and normalizing content format ([be88868](https://github.com/rynfar/opencode-claude-max-proxy/commit/be88868a21da4239644af5c405de12f4f970ce5f)), closes [#111](https://github.com/rynfar/opencode-claude-max-proxy/issues/111)
* trigger npm publish with token ([c603363](https://github.com/rynfar/opencode-claude-max-proxy/commit/c60336316102e440c22164eb5656a8142cea4cf0))
* update runCli test mock to match ProxyInstance shape ([29429f2](https://github.com/rynfar/opencode-claude-max-proxy/commit/29429f25d9d4481a50c0de0934c95996d3a6343d))
* update SDK and fix streaming to filter tool_use blocks ([ae4d7ea](https://github.com/rynfar/opencode-claude-max-proxy/commit/ae4d7ea4614f5f0774d505385b6248dbcbc65bc5))

## [1.15.3](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.15.2...v1.15.3) (2026-03-24)


### Bug Fixes

* add workingDirectory to fingerprint hash for cross-project isolation ([69cfa1a](https://github.com/rynfar/opencode-claude-max-proxy/commit/69cfa1af4f22229494bcc1c3f1cd13dcbe54280a)), closes [#111](https://github.com/rynfar/opencode-claude-max-proxy/issues/111)

## [1.15.2](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.15.1...v1.15.2) (2026-03-24)


### Bug Fixes

* stabilize fingerprint resume by removing volatile systemContext and normalizing content format ([3256aac](https://github.com/rynfar/opencode-claude-max-proxy/commit/3256aacd32528f1d82e4298306e12d31296a9ef3))
* stabilize fingerprint resume by removing volatile systemContext and normalizing content format ([be88868](https://github.com/rynfar/opencode-claude-max-proxy/commit/be88868a21da4239644af5c405de12f4f970ce5f)), closes [#111](https://github.com/rynfar/opencode-claude-max-proxy/issues/111)

## [1.15.1](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.15.0...v1.15.1) (2026-03-23)


### Bug Fixes

* block CLAUDE_CODE_ONLY_TOOLS in normal (non-passthrough) mode ([54839b2](https://github.com/rynfar/opencode-claude-max-proxy/commit/54839b2b512e7172b0973de1596287505980fe74))
* block CLAUDE_CODE_ONLY_TOOLS in normal (non-passthrough) mode ([46be89a](https://github.com/rynfar/opencode-claude-max-proxy/commit/46be89aae0be674d94111b2b9bb597363ec25463))

## [1.15.0](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.14.0...v1.15.0) (2026-03-23)


### Features

* add proxyOverheadMs metric to telemetry ([5c573b1](https://github.com/rynfar/opencode-claude-max-proxy/commit/5c573b1b3c95a9a30e4cc77408ec08e47e4a2c24))
* add proxyOverheadMs metric to telemetry ([049063e](https://github.com/rynfar/opencode-claude-max-proxy/commit/049063ee9df27ca3a100e9eb9e3eeba367560eaa)), closes [#104](https://github.com/rynfar/opencode-claude-max-proxy/issues/104)


### Bug Fixes

* mock Date.now in pruning test to prevent CI failure ([5ca8653](https://github.com/rynfar/opencode-claude-max-proxy/commit/5ca8653a854960ef2998c3850d804e6a192ab10f))
* mock Date.now in pruning test to prevent flaky CI failure ([ea56c74](https://github.com/rynfar/opencode-claude-max-proxy/commit/ea56c74ebeaa6275daa43a5aba6892c5f78558f7))
* prevent env var loop and MCP server transport reuse with SDK &gt;=0.2.81 ([b20dfee](https://github.com/rynfar/opencode-claude-max-proxy/commit/b20dfee5658738716fa329279a1f4f712aff8d90))
* prevent env var loop and MCP server transport reuse with SDK &gt;=0.2.81 ([b3f3ad6](https://github.com/rynfar/opencode-claude-max-proxy/commit/b3f3ad6b3bb7ccd7fa76746987c2ef944c780690))

## [1.14.0](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.13.6...v1.14.0) (2026-03-23)


### Features

* export TypeScript declarations from dist ([cd06761](https://github.com/rynfar/opencode-claude-max-proxy/commit/cd06761b761b3196df2db47c12e32956c4f82e4c))


### Bug Fixes

* export TypeScript declaration files from distFix/types export ([3a50c93](https://github.com/rynfar/opencode-claude-max-proxy/commit/3a50c93ce55ccd40e9554f061ac0b852ec916df6))
* remove Hono type leak from public API and fix exports ([1764596](https://github.com/rynfar/opencode-claude-max-proxy/commit/17645967e0bfa993c118206b1cb672ac53cc77b0))

## [1.13.6](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.13.5...v1.13.6) (2026-03-23)


### Bug Fixes

* replace time-based session TTL with durable count-bounded storage ([121e82d](https://github.com/rynfar/opencode-claude-max-proxy/commit/121e82d95b6b84f3b6ad46d116cdc6ee8bdfe029))
* replace time-based session TTL with durable count-bounded storage ([71b2cc7](https://github.com/rynfar/opencode-claude-max-proxy/commit/71b2cc7661f407c827a43b5cc1f66885c7d25041)), closes [#99](https://github.com/rynfar/opencode-claude-max-proxy/issues/99)

## [1.13.5](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.13.4...v1.13.5) (2026-03-23)


### Bug Fixes

* remove duplicate cleanup timer and stop re-throwing in error event handler ([ae7404a](https://github.com/rynfar/opencode-claude-max-proxy/commit/ae7404af675599de2ce4159bf82ed148b6104bb8))

## [1.13.4](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.13.3...v1.13.4) (2026-03-23)


### Bug Fixes

* pass systemContext to storeSession for consistent fingerprinting ([055b025](https://github.com/rynfar/opencode-claude-max-proxy/commit/055b02571c985c979c90deb491894b863fa9832d))
* pass systemContext to storeSession for consistent fingerprinting ([617530d](https://github.com/rynfar/opencode-claude-max-proxy/commit/617530daa216daa916d72c5a612c8ee574ceff74))

## [1.13.3](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.13.2...v1.13.3) (2026-03-23)


### Bug Fixes

* prevent cross-project session contamination in fingerprint cache ([93ef050](https://github.com/rynfar/opencode-claude-max-proxy/commit/93ef05030825f2668e49063d5991e188af483f5f))

## [1.13.2](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.13.1...v1.13.2) (2026-03-23)


### Bug Fixes

* remove mock.module leak that breaks session store tests ([576bbe2](https://github.com/rynfar/opencode-claude-max-proxy/commit/576bbe2326aa6f6b7bc53764029940218e1d8b17))

## [1.13.1](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.13.0...v1.13.1) (2026-03-23)


### Bug Fixes

* detect conversation divergence (undo/edit) via lineage hashing ([ced5819](https://github.com/rynfar/opencode-claude-max-proxy/commit/ced58192a0af583db2e01311f80d7db6ed8908e6))
* detect conversation divergence (undo/edit) via lineage hashing ([a09558a](https://github.com/rynfar/opencode-claude-max-proxy/commit/a09558a789ce7b133021f43c3ec3ec85f71014b5)), closes [#86](https://github.com/rynfar/opencode-claude-max-proxy/issues/86)

## [1.13.0](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.12.2...v1.13.0) (2026-03-22)


### Features

* add telemetry dashboard with request performance tracking ([def290f](https://github.com/rynfar/opencode-claude-max-proxy/commit/def290f975ed8c1229ecde13d9c1742142ce2e78))
* add telemetry dashboard with request performance tracking ([79c04a2](https://github.com/rynfar/opencode-claude-max-proxy/commit/79c04a2179690e857c1e8998d4ea1b432d7a3082)), closes [#81](https://github.com/rynfar/opencode-claude-max-proxy/issues/81)

## [1.12.2](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.12.1...v1.12.2) (2026-03-22)


### Bug Fixes

* pass OpenCode system prompt via SDK appendSystemPrompt ([1375a7e](https://github.com/rynfar/opencode-claude-max-proxy/commit/1375a7ed32740cca5e7fc25397e7ac5f79d9e8e8))
* pass OpenCode system prompt via SDK appendSystemPrompt ([9ff630c](https://github.com/rynfar/opencode-claude-max-proxy/commit/9ff630c0dca72525cc157652a4c2409c2e9d1e84)), closes [#74](https://github.com/rynfar/opencode-claude-max-proxy/issues/74)
* **proxy:** add LRU eviction to bound session cache growth ([661f007](https://github.com/rynfar/opencode-claude-max-proxy/commit/661f007300fd5ea1893a1147f3761021efd9318f))
* **proxy:** add LRU eviction to bound session cache growth ([93d7959](https://github.com/rynfar/opencode-claude-max-proxy/commit/93d7959ffbfce0d44312f3d1cc4325fabfdf028a))
* **proxy:** convert blocking execSync calls to async ([fb79545](https://github.com/rynfar/opencode-claude-max-proxy/commit/fb795457649653375a5122d9e3deebb8d86251df))
* **proxy:** convert blocking execSync calls to async ([e59637f](https://github.com/rynfar/opencode-claude-max-proxy/commit/e59637f04728cafc5845a872c22bd7504723d9d5))
* **session-store:** add file locking and error logging ([b996a81](https://github.com/rynfar/opencode-claude-max-proxy/commit/b996a81a8b8e9cb4775b584358ae16baa6aae6e8))
* **session-store:** add file locking for concurrent access safety ([10c9a3c](https://github.com/rynfar/opencode-claude-max-proxy/commit/10c9a3c047978fe2e98d291254919bd992461218))

## [1.12.1](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.12.0...v1.12.1) (2026-03-21)


### Bug Fixes

* deduplicate tool_use blocks in streaming passthrough mode ([f8238b9](https://github.com/rynfar/opencode-claude-max-proxy/commit/f8238b9e45f47da9c6ca0eaa3b812199dde800f6))
* deduplicate tool_use blocks in streaming passthrough mode ([0007887](https://github.com/rynfar/opencode-claude-max-proxy/commit/000788786ed8a9d98a9ced2ad75ac36a8f6cc4d3)), closes [#69](https://github.com/rynfar/opencode-claude-max-proxy/issues/69)
* make tsconfig.json optional in Docker COPY to prevent build failure ([9526f54](https://github.com/rynfar/opencode-claude-max-proxy/commit/9526f54323ec6d8f2f603f9d9fd9d1e5dd227cee))
* make tsconfig.json optional in Docker COPY to prevent build failure ([fe61ebf](https://github.com/rynfar/opencode-claude-max-proxy/commit/fe61ebf3ec65eae8940a71b1d5bc2ca15fb3e860)), closes [#70](https://github.com/rynfar/opencode-claude-max-proxy/issues/70)

## [1.12.0](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.11.2...v1.12.0) (2026-03-21)


### Features

* add build pipeline for npm publishing, remove runtime Bun dependency ([4f62897](https://github.com/rynfar/opencode-claude-max-proxy/commit/4f6289729608dad3bcf9e89833bc59506fe89efa))


### Bug Fixes

* restore concurrency queue, idle timeout, and Docker crash recovery ([7270b47](https://github.com/rynfar/opencode-claude-max-proxy/commit/7270b47451c0a6859ab815df1df0b1def4583842))

## [1.11.2](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.11.1...v1.11.2) (2026-03-20)


### Bug Fixes

* optimize docker-compose with lightweight init and dedup config ([a737190](https://github.com/rynfar/opencode-claude-max-proxy/commit/a737190449d1e0feaa05c6b6d23c1affda05e08f))
* optimize Dockerfile with multi-stage build and node:22-slim runtime ([679ceef](https://github.com/rynfar/opencode-claude-max-proxy/commit/679ceefd2f7f74a596959d3b64a7d5cf4de06737))
* replace ubuntu base image with multi-stage node:22 build to fix Docker build failures ([1702a15](https://github.com/rynfar/opencode-claude-max-proxy/commit/1702a15ea5ff58149bc7cceb670cf37a6baae0c4))
* resolve UID mismatch between claude user and docker-compose init volume ([b8da7b4](https://github.com/rynfar/opencode-claude-max-proxy/commit/b8da7b4c1ad3b0fa2e38c30024aa44fbc87c761c))
* resolve UID mismatch between claude user and docker-compose init volume ([7e353ad](https://github.com/rynfar/opencode-claude-max-proxy/commit/7e353adf840f94fb27d9a59cd3659e5dbceb207d))

## [1.11.1](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.11.0...v1.11.1) (2026-03-20)


### Bug Fixes

* skip system context and assistant messages on resume ([1698713](https://github.com/rynfar/opencode-claude-max-proxy/commit/1698713c0206716647e51392f056cb1aabb05f74))

## [1.11.0](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.10.1...v1.11.0) (2026-03-20)


### Features

* multimodal content support (images, documents, files) ([0e6fc7a](https://github.com/rynfar/opencode-claude-max-proxy/commit/0e6fc7ac6ef894a86d05fcd665a992816ba86139))
* multimodal content support (images, documents, files) ([bc072cb](https://github.com/rynfar/opencode-claude-max-proxy/commit/bc072cbcbb18521328cc1e5309016f197d9d0040))


### Bug Fixes

* include mcpTools.ts in published package files ([10d8ee8](https://github.com/rynfar/opencode-claude-max-proxy/commit/10d8ee8441dada2fd454328161e4471de79e9776))
* include mcpTools.ts in published package files ([5039707](https://github.com/rynfar/opencode-claude-max-proxy/commit/50397077c86627a9a5103a0e69dd781cae5cd145))
* include src/plugin/ in published package files ([799e29e](https://github.com/rynfar/opencode-claude-max-proxy/commit/799e29e0c0ad9357518fecdb32f7a92715f2abac))

## [1.10.1](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.10.0...v1.10.1) (2026-03-20)


### Bug Fixes

* only send new messages on resume, not full history ([b1e101b](https://github.com/rynfar/opencode-claude-max-proxy/commit/b1e101b0dec5056fe1df18f23adebc4734c2230c))
* only send new messages on resume, not full history ([5dcbae3](https://github.com/rynfar/opencode-claude-max-proxy/commit/5dcbae3917070a4b5fe3db1fd480b96bfd6c883a)), closes [#49](https://github.com/rynfar/opencode-claude-max-proxy/issues/49)

## [1.10.0](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.9.0...v1.10.0) (2026-03-20)


### Features

* add request debug logging for tool loop visibility ([0051d60](https://github.com/rynfar/opencode-claude-max-proxy/commit/0051d601d923cd0775fcde88d488d399ba915e63))
* add session resume support for conversation continuity ([c40ff63](https://github.com/rynfar/opencode-claude-max-proxy/commit/c40ff63149db52c68ebde816aaf13546cfd2d27f))
* Claude Max proxy for OpenCode ([b9df612](https://github.com/rynfar/opencode-claude-max-proxy/commit/b9df6121564b90b3dbbf821f981d67851d7a4e1e))
* clear error messages for auth failures and SDK crashes ([4e21e9a](https://github.com/rynfar/opencode-claude-max-proxy/commit/4e21e9a735a90620806253e6db410b36895708b4))
* concurrency control, auto-restart supervisor, error handling ([318ca75](https://github.com/rynfar/opencode-claude-max-proxy/commit/318ca751e3d1c6af1d7c29a86744da959b47e386))
* Docker support and README install options ([cfb8396](https://github.com/rynfar/opencode-claude-max-proxy/commit/cfb8396878ab7194ab5c8039e6a0c7abb68368a0))
* Docker support and README install options ([d61670e](https://github.com/rynfar/opencode-claude-max-proxy/commit/d61670eaa7ec2004743cf505ceffd359dc11166b)), closes [#15](https://github.com/rynfar/opencode-claude-max-proxy/issues/15)
* enable concurrent requests for subagent support (Phase 3) ([34452a3](https://github.com/rynfar/opencode-claude-max-proxy/commit/34452a332c91c047812b0073b576807d1c106dfd))
* error classification, health endpoint, and startup auth check ([43a80f1](https://github.com/rynfar/opencode-claude-max-proxy/commit/43a80f1754499830e1e85adbd82eb65bb0212b42))
* forward tool_use blocks to clients (Phase 1) ([6042cd7](https://github.com/rynfar/opencode-claude-max-proxy/commit/6042cd70f79bb1a7c66ca0f5e091ee19dd28a256))
* fuzzy match agent names for reliable subagent delegation ([fec9516](https://github.com/rynfar/opencode-claude-max-proxy/commit/fec9516b55341461c19129e94d3cc7d316876d71))
* fuzzy match agent names to fix invalid subagent_type values ([5364124](https://github.com/rynfar/opencode-claude-max-proxy/commit/53641241bee09f7aa11ba0da7c235cd68c54d190))
* passthrough mode for multi-model agent delegation ([4836a48](https://github.com/rynfar/opencode-claude-max-proxy/commit/4836a48889a110050e5ffdbc6fabf4a547e30c95))
* passthrough mode for multi-model agent delegation ([a74ced9](https://github.com/rynfar/opencode-claude-max-proxy/commit/a74ced9350be19a9916c13a944540135d9c4eabb)), closes [#21](https://github.com/rynfar/opencode-claude-max-proxy/issues/21)
* per-terminal proxy launcher and shared session store ([836102c](https://github.com/rynfar/opencode-claude-max-proxy/commit/836102cb8d9b36acc88e3d4e19d753df0515020c))
* per-terminal proxy launcher and shared session store ([d2ace88](https://github.com/rynfar/opencode-claude-max-proxy/commit/d2ace88a927b225a148bc5e4239b779d3ddf6a78))
* PreToolUse hook for reliable subagent delegation ([01df852](https://github.com/rynfar/opencode-claude-max-proxy/commit/01df852ef0d1ffd0bb888f2d6c0e392933c52b5e))
* register OpenCode tools as MCP tools in passthrough mode ([e683539](https://github.com/rynfar/opencode-claude-max-proxy/commit/e6835398611374ca924d9e389d64c27ca5ce88c5))
* register SDK agent definitions from OpenCode's Task tool ([afa480f](https://github.com/rynfar/opencode-claude-max-proxy/commit/afa480f2c0d39c1c88fec721137615f93e1a9d13))
* remove internal MCP tools, use maxTurns: 1 (Phase 2) ([a740574](https://github.com/rynfar/opencode-claude-max-proxy/commit/a740574e1a91bb78fab8f7c717b3c16285ab0fb4))
* restore MCP tool federation for multi-turn agent sessions ([099a830](https://github.com/rynfar/opencode-claude-max-proxy/commit/099a830ca7f48d060db4acd923cebee68a3e7fd0))
* session resume support for conversation continuity ([1e98be0](https://github.com/rynfar/opencode-claude-max-proxy/commit/1e98be0f8ffb9ff1c4d0d2c244c84a34b2504f32))
* transparent API proxy with full tool execution and subagent support ([96be81c](https://github.com/rynfar/opencode-claude-max-proxy/commit/96be81cb0f2e0420ad84b0b762bd0acf9832191e))
* true concurrent SDK sessions (no serialization) ([6dd5aa0](https://github.com/rynfar/opencode-claude-max-proxy/commit/6dd5aa02132bd94257a1b400bd78047bd5fc851b))
* use PreToolUse hook for agent name correction (replaces stream hacks) ([7cb37b6](https://github.com/rynfar/opencode-claude-max-proxy/commit/7cb37b66051b26058baf500da035ac600f51b8b9))
* validate passthrough architecture concept ([deed3db](https://github.com/rynfar/opencode-claude-max-proxy/commit/deed3dbf1b3bfc42f80a0983e6ea5094e09ae2d6))


### Bug Fixes

* add NPM_TOKEN to publish workflow ([8339bb0](https://github.com/rynfar/opencode-claude-max-proxy/commit/8339bb09d258f54df6dbd96df96192ec25f20b37))
* add SSE heartbeat to prevent connection resets ([194fd51](https://github.com/rynfar/opencode-claude-max-proxy/commit/194fd51e2fdf375cbac06fbfcf634800adab5d72))
* add SSE heartbeat to prevent connection resets ([ec7120d](https://github.com/rynfar/opencode-claude-max-proxy/commit/ec7120d22eef490e146530e5d66c1d90b055d0b5)), closes [#1](https://github.com/rynfar/opencode-claude-max-proxy/issues/1)
* allow configuring MCP tool working directory via env var ([b4d7d74](https://github.com/rynfar/opencode-claude-max-proxy/commit/b4d7d740658fe70602b4db8d62c15af5ecb34b28))
* block all Claude Code-only tools in passthrough mode ([92fbe7b](https://github.com/rynfar/opencode-claude-max-proxy/commit/92fbe7bd6ade265d70726c672ff9f4c119d42d3d)), closes [#35](https://github.com/rynfar/opencode-claude-max-proxy/issues/35)
* block Claude Code-only tools in passthrough mode ([c06d1ea](https://github.com/rynfar/opencode-claude-max-proxy/commit/c06d1ea0ecbaaac984c129d3121185badcd1de7f)), closes [#35](https://github.com/rynfar/opencode-claude-max-proxy/issues/35)
* block SDK built-in tools, enforce MCP-only tool execution ([ca1f8e1](https://github.com/rynfar/opencode-claude-max-proxy/commit/ca1f8e163b6f00f047a709a2d9b4ea581be0d6a9))
* block SDK tools with schema-incompatible OpenCode equivalents ([5bfd10f](https://github.com/rynfar/opencode-claude-max-proxy/commit/5bfd10f9b4b0900954b17c153846cf9f2f79b292))
* concurrent requests with auto-restart supervisor ([1a8f695](https://github.com/rynfar/opencode-claude-max-proxy/commit/1a8f6951437aeea6ea70c75c382c2d4c0bd582e5))
* deduplicate message_start/stop events in multi-turn streaming ([23a0044](https://github.com/rynfar/opencode-claude-max-proxy/commit/23a0044bc4d06be97b002e83438b951c04d2251b)), closes [#20](https://github.com/rynfar/opencode-claude-max-proxy/issues/20)
* deduplicate streaming events for cleaner multi-turn responses ([b98b2dd](https://github.com/rynfar/opencode-claude-max-proxy/commit/b98b2dd130acc464845f718177217ce66ce53a2f))
* deny Task tool retries via canUseTool callback ([8b1a8b0](https://github.com/rynfar/opencode-claude-max-proxy/commit/8b1a8b0b4fb229b5e7743f8a839eba5ab6111f3b))
* deterministically normalize agent names in task tool_use blocks ([64133e1](https://github.com/rynfar/opencode-claude-max-proxy/commit/64133e1928836faf3d5347188183e540209ae8ca))
* disable all tools in Claude Code sessions ([7fab74c](https://github.com/rynfar/opencode-claude-max-proxy/commit/7fab74ca05e95124d6ea75bc95314cbcea51d118))
* Docker auth persistence and non-root user ([afa18f7](https://github.com/rynfar/opencode-claude-max-proxy/commit/afa18f7e9973d651e0f14f1e0623c51d9c8eb0ea))
* Docker auth persistence and non-root user ([c4f58a6](https://github.com/rynfar/opencode-claude-max-proxy/commit/c4f58a68d3630aed1af863df2bdc7fbf034d92eb)), closes [#15](https://github.com/rynfar/opencode-claude-max-proxy/issues/15)
* filter MCP tool events from stream, forward only client-facing tools ([18a0280](https://github.com/rynfar/opencode-claude-max-proxy/commit/18a02805680c29c96dd53788601577c78c709b33))
* include system prompt context in proxy requests ([948b8fb](https://github.com/rynfar/opencode-claude-max-proxy/commit/948b8fb64c6a3d6d8e7434d668334eaee78258fa))
* increase session TTL to 24 hours, verified end-to-end ([181a5fe](https://github.com/rynfar/opencode-claude-max-proxy/commit/181a5fe741507291fcad3bbb64b97076f45f2ba9))
* inject agent type hints to prevent capitalization errors ([172dca1](https://github.com/rynfar/opencode-claude-max-proxy/commit/172dca1b7180c25a484b53ab2d1b766dc2113c2f))
* move npm publish into release-please workflow ([82db07c](https://github.com/rynfar/opencode-claude-max-proxy/commit/82db07c07bf87bfc69ae08cc8f24c007408ad3ed))
* move npm publish into release-please workflow ([f7c4b2c](https://github.com/rynfar/opencode-claude-max-proxy/commit/f7c4b2c08a6993d20239e63b9fb668017577ab32))
* npm publish with automation token ([230b185](https://github.com/rynfar/opencode-claude-max-proxy/commit/230b185a4b75dff8826d1a63bffbc975502c7d4c))
* only block tools with no OpenCode equivalent ([cc73e9e](https://github.com/rynfar/opencode-claude-max-proxy/commit/cc73e9eac063ac22053e84c9244dc9c8de6a2a0e)), closes [#35](https://github.com/rynfar/opencode-claude-max-proxy/issues/35)
* pass system prompt via appendSystemPrompt instead of merging into prompt ([2b55399](https://github.com/rynfar/opencode-claude-max-proxy/commit/2b5539919de9d538e142b0d5b81f83ef9d513a90))
* pass working directory to SDK for correct system prompt ([c0a3120](https://github.com/rynfar/opencode-claude-max-proxy/commit/c0a3120d3f5db54a429ca759017f5838ff94c33f))
* pass working directory to SDK query for correct system prompt ([d7bfc42](https://github.com/rynfar/opencode-claude-max-proxy/commit/d7bfc4267dcc70809ee341ed7fed576c21297c13)), closes [#18](https://github.com/rynfar/opencode-claude-max-proxy/issues/18)
* prevent empty/failed streaming responses in OpenCode proxy ([da170e7](https://github.com/rynfar/opencode-claude-max-proxy/commit/da170e7f1931340d9587a68c1fc1c24b6a5a52e8))
* queue concurrent streaming requests to avoid ~60s delay ([fb30a48](https://github.com/rynfar/opencode-claude-max-proxy/commit/fb30a489abccb917a30c09d85c908f90a30143ee))
* queue concurrent streaming requests to avoid ~60s delay ([054dd2c](https://github.com/rynfar/opencode-claude-max-proxy/commit/054dd2cc6499b51c032ccbe7a08937dbe49e51ff))
* remove bun install from publish job ([966b2ea](https://github.com/rynfar/opencode-claude-max-proxy/commit/966b2ea8a06f4dc12dd4f0f19be94b3539b83dfd))
* remove bun install from publish job ([cd36411](https://github.com/rynfar/opencode-claude-max-proxy/commit/cd36411193af22e779638232427dd8c49f8926e0))
* resolve Claude executable path and enable true SSE streaming ([d95bacb](https://github.com/rynfar/opencode-claude-max-proxy/commit/d95bacbc0b2a60f78e11086d9979ff1374383b78))
* restore MCP tools with bypassPermissions for correct tool execution ([d25e45d](https://github.com/rynfar/opencode-claude-max-proxy/commit/d25e45d0ce05018840db76d13401eda9ef70cfa9))
* revert to Bun.serve, document known concurrent crash ([ecbaec2](https://github.com/rynfar/opencode-claude-max-proxy/commit/ecbaec2b779ea8a0fa6b92f9f684a638ef98b128))
* run MCP tools in the caller project directory ([25767ea](https://github.com/rynfar/opencode-claude-max-proxy/commit/25767ea8a6979dfed41e378caaac4e0dec04ac55))
* show friendly error message when port is already in use ([7b9d96a](https://github.com/rynfar/opencode-claude-max-proxy/commit/7b9d96a29cfc54ee7e9c288a4a0fa759bc51ed40)), closes [#16](https://github.com/rynfar/opencode-claude-max-proxy/issues/16)
* trigger npm publish with token ([c603363](https://github.com/rynfar/opencode-claude-max-proxy/commit/c60336316102e440c22164eb5656a8142cea4cf0))
* update SDK and fix streaming to filter tool_use blocks ([ae4d7ea](https://github.com/rynfar/opencode-claude-max-proxy/commit/ae4d7ea4614f5f0774d505385b6248dbcbc65bc5))

## [1.9.0](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.8.1...v1.9.0) (2026-03-20)


### Features

* per-terminal proxy launcher and shared session store ([836102c](https://github.com/rynfar/opencode-claude-max-proxy/commit/836102cb8d9b36acc88e3d4e19d753df0515020c))
* per-terminal proxy launcher and shared session store ([d2ace88](https://github.com/rynfar/opencode-claude-max-proxy/commit/d2ace88a927b225a148bc5e4239b779d3ddf6a78))

## [1.8.1](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.8.0...v1.8.1) (2026-03-20)


### Bug Fixes

* Docker auth persistence and non-root user ([afa18f7](https://github.com/rynfar/opencode-claude-max-proxy/commit/afa18f7e9973d651e0f14f1e0623c51d9c8eb0ea))
* Docker auth persistence and non-root user ([c4f58a6](https://github.com/rynfar/opencode-claude-max-proxy/commit/c4f58a68d3630aed1af863df2bdc7fbf034d92eb)), closes [#15](https://github.com/rynfar/opencode-claude-max-proxy/issues/15)

## [1.8.0](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.7.3...v1.8.0) (2026-03-20)


### Features

* Docker support and README install options ([cfb8396](https://github.com/rynfar/opencode-claude-max-proxy/commit/cfb8396878ab7194ab5c8039e6a0c7abb68368a0))
* Docker support and README install options ([d61670e](https://github.com/rynfar/opencode-claude-max-proxy/commit/d61670eaa7ec2004743cf505ceffd359dc11166b)), closes [#15](https://github.com/rynfar/opencode-claude-max-proxy/issues/15)


### Bug Fixes

* pass system prompt via appendSystemPrompt instead of merging into prompt ([2b55399](https://github.com/rynfar/opencode-claude-max-proxy/commit/2b5539919de9d538e142b0d5b81f83ef9d513a90))

## [1.7.3](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.7.2...v1.7.3) (2026-03-20)


### Bug Fixes

* npm publish with automation token ([230b185](https://github.com/rynfar/opencode-claude-max-proxy/commit/230b185a4b75dff8826d1a63bffbc975502c7d4c))

## [1.7.2](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.7.1...v1.7.2) (2026-03-20)


### Bug Fixes

* trigger npm publish with token ([c603363](https://github.com/rynfar/opencode-claude-max-proxy/commit/c60336316102e440c22164eb5656a8142cea4cf0))

## [1.7.1](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.7.0...v1.7.1) (2026-03-20)


### Bug Fixes

* add NPM_TOKEN to publish workflow ([8339bb0](https://github.com/rynfar/opencode-claude-max-proxy/commit/8339bb09d258f54df6dbd96df96192ec25f20b37))

## [1.7.0](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.6.1...v1.7.0) (2026-03-20)


### Features

* register OpenCode tools as MCP tools in passthrough mode ([e683539](https://github.com/rynfar/opencode-claude-max-proxy/commit/e6835398611374ca924d9e389d64c27ca5ce88c5))


### Bug Fixes

* block SDK tools with schema-incompatible OpenCode equivalents ([5bfd10f](https://github.com/rynfar/opencode-claude-max-proxy/commit/5bfd10f9b4b0900954b17c153846cf9f2f79b292))

## [1.6.1](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.6.0...v1.6.1) (2026-03-20)


### Bug Fixes

* block all Claude Code-only tools in passthrough mode ([92fbe7b](https://github.com/rynfar/opencode-claude-max-proxy/commit/92fbe7bd6ade265d70726c672ff9f4c119d42d3d)), closes [#35](https://github.com/rynfar/opencode-claude-max-proxy/issues/35)
* block Claude Code-only tools in passthrough mode ([c06d1ea](https://github.com/rynfar/opencode-claude-max-proxy/commit/c06d1ea0ecbaaac984c129d3121185badcd1de7f)), closes [#35](https://github.com/rynfar/opencode-claude-max-proxy/issues/35)
* only block tools with no OpenCode equivalent ([cc73e9e](https://github.com/rynfar/opencode-claude-max-proxy/commit/cc73e9eac063ac22053e84c9244dc9c8de6a2a0e)), closes [#35](https://github.com/rynfar/opencode-claude-max-proxy/issues/35)

## [1.6.0](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.5.0...v1.6.0) (2026-03-20)


### Features

* true concurrent SDK sessions (no serialization) ([6dd5aa0](https://github.com/rynfar/opencode-claude-max-proxy/commit/6dd5aa02132bd94257a1b400bd78047bd5fc851b))


### Bug Fixes

* concurrent requests with auto-restart supervisor ([1a8f695](https://github.com/rynfar/opencode-claude-max-proxy/commit/1a8f6951437aeea6ea70c75c382c2d4c0bd582e5))
* revert to Bun.serve, document known concurrent crash ([ecbaec2](https://github.com/rynfar/opencode-claude-max-proxy/commit/ecbaec2b779ea8a0fa6b92f9f684a638ef98b128))

## [1.5.0](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.4.0...v1.5.0) (2026-03-20)


### Features

* clear error messages for auth failures and SDK crashes ([4e21e9a](https://github.com/rynfar/opencode-claude-max-proxy/commit/4e21e9a735a90620806253e6db410b36895708b4))
* concurrency control, auto-restart supervisor, error handling ([318ca75](https://github.com/rynfar/opencode-claude-max-proxy/commit/318ca751e3d1c6af1d7c29a86744da959b47e386))
* error classification, health endpoint, and startup auth check ([43a80f1](https://github.com/rynfar/opencode-claude-max-proxy/commit/43a80f1754499830e1e85adbd82eb65bb0212b42))
* passthrough mode for multi-model agent delegation ([4836a48](https://github.com/rynfar/opencode-claude-max-proxy/commit/4836a48889a110050e5ffdbc6fabf4a547e30c95))
* passthrough mode for multi-model agent delegation ([a74ced9](https://github.com/rynfar/opencode-claude-max-proxy/commit/a74ced9350be19a9916c13a944540135d9c4eabb)), closes [#21](https://github.com/rynfar/opencode-claude-max-proxy/issues/21)
* validate passthrough architecture concept ([deed3db](https://github.com/rynfar/opencode-claude-max-proxy/commit/deed3dbf1b3bfc42f80a0983e6ea5094e09ae2d6))

## [1.4.0](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.3.0...v1.4.0) (2026-03-20)


### Features

* fuzzy match agent names for reliable subagent delegation ([fec9516](https://github.com/rynfar/opencode-claude-max-proxy/commit/fec9516b55341461c19129e94d3cc7d316876d71))
* fuzzy match agent names to fix invalid subagent_type values ([5364124](https://github.com/rynfar/opencode-claude-max-proxy/commit/53641241bee09f7aa11ba0da7c235cd68c54d190))
* PreToolUse hook for reliable subagent delegation ([01df852](https://github.com/rynfar/opencode-claude-max-proxy/commit/01df852ef0d1ffd0bb888f2d6c0e392933c52b5e))
* register SDK agent definitions from OpenCode's Task tool ([afa480f](https://github.com/rynfar/opencode-claude-max-proxy/commit/afa480f2c0d39c1c88fec721137615f93e1a9d13))
* use PreToolUse hook for agent name correction (replaces stream hacks) ([7cb37b6](https://github.com/rynfar/opencode-claude-max-proxy/commit/7cb37b66051b26058baf500da035ac600f51b8b9))

## [1.3.0](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.2.0...v1.3.0) (2026-03-20)


### Features

* add session resume support for conversation continuity ([c40ff63](https://github.com/rynfar/opencode-claude-max-proxy/commit/c40ff63149db52c68ebde816aaf13546cfd2d27f))
* session resume support for conversation continuity ([1e98be0](https://github.com/rynfar/opencode-claude-max-proxy/commit/1e98be0f8ffb9ff1c4d0d2c244c84a34b2504f32))


### Bug Fixes

* deduplicate message_start/stop events in multi-turn streaming ([23a0044](https://github.com/rynfar/opencode-claude-max-proxy/commit/23a0044bc4d06be97b002e83438b951c04d2251b)), closes [#20](https://github.com/rynfar/opencode-claude-max-proxy/issues/20)
* deduplicate streaming events for cleaner multi-turn responses ([b98b2dd](https://github.com/rynfar/opencode-claude-max-proxy/commit/b98b2dd130acc464845f718177217ce66ce53a2f))
* increase session TTL to 24 hours, verified end-to-end ([181a5fe](https://github.com/rynfar/opencode-claude-max-proxy/commit/181a5fe741507291fcad3bbb64b97076f45f2ba9))
* pass working directory to SDK for correct system prompt ([c0a3120](https://github.com/rynfar/opencode-claude-max-proxy/commit/c0a3120d3f5db54a429ca759017f5838ff94c33f))
* pass working directory to SDK query for correct system prompt ([d7bfc42](https://github.com/rynfar/opencode-claude-max-proxy/commit/d7bfc4267dcc70809ee341ed7fed576c21297c13)), closes [#18](https://github.com/rynfar/opencode-claude-max-proxy/issues/18)

## [1.2.0](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.1.1...v1.2.0) (2026-03-20)


### Features

* add request debug logging for tool loop visibility ([0051d60](https://github.com/rynfar/opencode-claude-max-proxy/commit/0051d601d923cd0775fcde88d488d399ba915e63))
* enable concurrent requests for subagent support (Phase 3) ([34452a3](https://github.com/rynfar/opencode-claude-max-proxy/commit/34452a332c91c047812b0073b576807d1c106dfd))
* forward tool_use blocks to clients (Phase 1) ([6042cd7](https://github.com/rynfar/opencode-claude-max-proxy/commit/6042cd70f79bb1a7c66ca0f5e091ee19dd28a256))
* remove internal MCP tools, use maxTurns: 1 (Phase 2) ([a740574](https://github.com/rynfar/opencode-claude-max-proxy/commit/a740574e1a91bb78fab8f7c717b3c16285ab0fb4))
* transparent API proxy with full tool execution and subagent support ([96be81c](https://github.com/rynfar/opencode-claude-max-proxy/commit/96be81cb0f2e0420ad84b0b762bd0acf9832191e))


### Bug Fixes

* block SDK built-in tools, enforce MCP-only tool execution ([ca1f8e1](https://github.com/rynfar/opencode-claude-max-proxy/commit/ca1f8e163b6f00f047a709a2d9b4ea581be0d6a9))
* deny Task tool retries via canUseTool callback ([8b1a8b0](https://github.com/rynfar/opencode-claude-max-proxy/commit/8b1a8b0b4fb229b5e7743f8a839eba5ab6111f3b))
* deterministically normalize agent names in task tool_use blocks ([64133e1](https://github.com/rynfar/opencode-claude-max-proxy/commit/64133e1928836faf3d5347188183e540209ae8ca))
* filter MCP tool events from stream, forward only client-facing tools ([18a0280](https://github.com/rynfar/opencode-claude-max-proxy/commit/18a02805680c29c96dd53788601577c78c709b33))
* inject agent type hints to prevent capitalization errors ([172dca1](https://github.com/rynfar/opencode-claude-max-proxy/commit/172dca1b7180c25a484b53ab2d1b766dc2113c2f))
* restore MCP tools with bypassPermissions for correct tool execution ([d25e45d](https://github.com/rynfar/opencode-claude-max-proxy/commit/d25e45d0ce05018840db76d13401eda9ef70cfa9))

## [1.1.1](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.1.0...v1.1.1) (2026-03-20)


### Bug Fixes

* show friendly error message when port is already in use ([7b9d96a](https://github.com/rynfar/opencode-claude-max-proxy/commit/7b9d96a29cfc54ee7e9c288a4a0fa759bc51ed40)), closes [#16](https://github.com/rynfar/opencode-claude-max-proxy/issues/16)

## [1.1.0](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.0.2...v1.1.0) (2026-03-19)


### Features

* restore MCP tool federation for multi-turn agent sessions ([099a830](https://github.com/rynfar/opencode-claude-max-proxy/commit/099a830ca7f48d060db4acd923cebee68a3e7fd0))


### Bug Fixes

* allow configuring MCP tool working directory via env var ([b4d7d74](https://github.com/rynfar/opencode-claude-max-proxy/commit/b4d7d740658fe70602b4db8d62c15af5ecb34b28))
* disable all tools in Claude Code sessions ([7fab74c](https://github.com/rynfar/opencode-claude-max-proxy/commit/7fab74ca05e95124d6ea75bc95314cbcea51d118))
* include system prompt context in proxy requests ([948b8fb](https://github.com/rynfar/opencode-claude-max-proxy/commit/948b8fb64c6a3d6d8e7434d668334eaee78258fa))
* prevent empty/failed streaming responses in OpenCode proxy ([da170e7](https://github.com/rynfar/opencode-claude-max-proxy/commit/da170e7f1931340d9587a68c1fc1c24b6a5a52e8))
* queue concurrent streaming requests to avoid ~60s delay ([fb30a48](https://github.com/rynfar/opencode-claude-max-proxy/commit/fb30a489abccb917a30c09d85c908f90a30143ee))
* queue concurrent streaming requests to avoid ~60s delay ([054dd2c](https://github.com/rynfar/opencode-claude-max-proxy/commit/054dd2cc6499b51c032ccbe7a08937dbe49e51ff))
* resolve Claude executable path and enable true SSE streaming ([d95bacb](https://github.com/rynfar/opencode-claude-max-proxy/commit/d95bacbc0b2a60f78e11086d9979ff1374383b78))
* run MCP tools in the caller project directory ([25767ea](https://github.com/rynfar/opencode-claude-max-proxy/commit/25767ea8a6979dfed41e378caaac4e0dec04ac55))
* update SDK and fix streaming to filter tool_use blocks ([ae4d7ea](https://github.com/rynfar/opencode-claude-max-proxy/commit/ae4d7ea4614f5f0774d505385b6248dbcbc65bc5))

## [1.0.2](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.0.1...v1.0.2) (2026-01-26)


### Bug Fixes

* remove bun install from publish job ([966b2ea](https://github.com/rynfar/opencode-claude-max-proxy/commit/966b2ea8a06f4dc12dd4f0f19be94b3539b83dfd))
* remove bun install from publish job ([cd36411](https://github.com/rynfar/opencode-claude-max-proxy/commit/cd36411193af22e779638232427dd8c49f8926e0))

## [1.0.1](https://github.com/rynfar/opencode-claude-max-proxy/compare/v1.0.0...v1.0.1) (2026-01-26)


### Bug Fixes

* move npm publish into release-please workflow ([82db07c](https://github.com/rynfar/opencode-claude-max-proxy/commit/82db07c07bf87bfc69ae08cc8f24c007408ad3ed))
* move npm publish into release-please workflow ([f7c4b2c](https://github.com/rynfar/opencode-claude-max-proxy/commit/f7c4b2c08a6993d20239e63b9fb668017577ab32))

## 1.0.0 (2026-01-26)


### Features

* Claude Max proxy for OpenCode ([b9df612](https://github.com/rynfar/opencode-claude-max-proxy/commit/b9df6121564b90b3dbbf821f981d67851d7a4e1e))


### Bug Fixes

* add SSE heartbeat to prevent connection resets ([194fd51](https://github.com/rynfar/opencode-claude-max-proxy/commit/194fd51e2fdf375cbac06fbfcf634800adab5d72))
* add SSE heartbeat to prevent connection resets ([ec7120d](https://github.com/rynfar/opencode-claude-max-proxy/commit/ec7120d22eef490e146530e5d66c1d90b055d0b5)), closes [#1](https://github.com/rynfar/opencode-claude-max-proxy/issues/1)
