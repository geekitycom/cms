# Changelog

## [0.79.2](https://github.com/geekitycom/cms/compare/v0.79.1...v0.79.2) (2026-12-28)


### Bug Fixes

* **deps:** update nodemailer to 11, hono to 5.0.5 and markdown-it to 15.2 ([22c6ef8](https://github.com/geekitycom/cms/commit/22c6ef807aba42a72b74cbe7b8250a118de1b617))
* **deps:** update nodemailer to 11, hono to 5.0.5 and markdown-it to 15.2 ([c5a8b86](https://github.com/geekitycom/cms/commit/c5a8b86d959fd4dd32cd2fd586a6c039be9c5a13))

## [0.79.1](https://github.com/geekitycom/cms/compare/v0.79.0...v0.79.1) (2026-12-28)

This version was tagged but never published to npm or as a Docker image. Its changes are in 0.79.2.


### Bug Fixes

* **deps:** patch the packages behind the open security alerts ([979e9cb](https://github.com/geekitycom/cms/commit/979e9cbcfd43f206c2b8b15467e979580d3ed8ba))

## [0.79.0](https://github.com/geekitycom/cms/compare/v0.78.1...v0.79.0) (2026-12-27)


### Features

* **cms:** delete trashed documents permanently ([694b763](https://github.com/geekitycom/cms/commit/694b763b164675bfb1ddee695f59a3717461118f))
* **cms:** delete trashed documents permanently ([9ea6384](https://github.com/geekitycom/cms/commit/9ea6384812975ddbe22e99c461628c64468ce6c3))
* **cms:** link the Markdown version from the page head ([588ba5d](https://github.com/geekitycom/cms/commit/588ba5da8bc41c5cc5d5a4181b5d4dc403ea2958))
* **cms:** link the Markdown version from the page head ([9551815](https://github.com/geekitycom/cms/commit/9551815f9d6852ab273fce620a90fcae31c85c77))


### Bug Fixes

* **cms:** change a listing's etag when the drawn page changes ([f98da1e](https://github.com/geekitycom/cms/commit/f98da1e3efac3a14d774926d3d1027d680278409))
* **cms:** change a listing's etag when the drawn page changes ([923c719](https://github.com/geekitycom/cms/commit/923c7192adb740f2b0fbd678fd4bd16a6f1d4759))
* **cms:** keep the base path in Link headers and redirects ([b4b58f8](https://github.com/geekitycom/cms/commit/b4b58f810d80fbc6a34da200d29d8b6d6a557c8c))
* **cms:** serve a posts page whose permalink needs encoding ([5a13767](https://github.com/geekitycom/cms/commit/5a13767d582de2347121af534e1182c2f00f7c6a))
* **cms:** sign personal inbox reads with the published key id ([0af67b9](https://github.com/geekitycom/cms/commit/0af67b9854fd7fba16596d56e7204d1d79706410))
* **cms:** sign personal inbox reads with the published key id ([3271cbf](https://github.com/geekitycom/cms/commit/3271cbf2dfa119240a90534b08745c116792f03c))

## [0.78.1](https://github.com/geekitycom/cms/compare/v0.78.0...v0.78.1) (2026-12-27)


### Bug Fixes

* **cms:** accept a create only when its note belongs to its sender ([f5e82e5](https://github.com/geekitycom/cms/commit/f5e82e54dd99092e8322f7dafdc7c9f829380262))
* **cms:** accept a create only when its note belongs to its sender ([f8772ef](https://github.com/geekitycom/cms/commit/f8772ef54320fb5e6292d6d644354fa6d406e671))
* **cms:** approve a comment only for the words the moderator saw ([d64121f](https://github.com/geekitycom/cms/commit/d64121f911d949f4574186be44b31b6373975e28))
* **cms:** bound the fediverse inbox log and append to it ([dac639e](https://github.com/geekitycom/cms/commit/dac639ea4eaac14eb51bbd821c8788cff2522528))
* **cms:** bound the fediverse inbox log and write it durably ([e19196d](https://github.com/geekitycom/cms/commit/e19196de5e6e9ce558222ae80e17fe3e35fbb255))
* **cms:** check quotes, read notes named by id and keep every inbox month ([2280bb6](https://github.com/geekitycom/cms/commit/2280bb6ddec39b02cd64504330abd8e183471578))
* **cms:** honour a fediverse undo or delete in any order ([ae98eed](https://github.com/geekitycom/cms/commit/ae98eed5fca93441a25c21c4d90be373e56e6efb))
* **cms:** honour fediverse withdrawals and edits in any order ([9571c7d](https://github.com/geekitycom/cms/commit/9571c7d078031cb006f0636064170445bda86683))
* **cms:** keep a federation message until its handler finishes ([3af4db8](https://github.com/geekitycom/cms/commit/3af4db8810bcd4f2779480f0134e66582e16d23a))
* **cms:** keep a federation message until its handler finishes ([468f1b0](https://github.com/geekitycom/cms/commit/468f1b0179e3875f3991c1d8d61f4e0e47da60a6))
* **cms:** keep a newer follow and the order of replies' edits ([7d8e60d](https://github.com/geekitycom/cms/commit/7d8e60dd1aa711046aeee78a6cf5688e34b6b3aa))
* **cms:** keep each inbox refusal to one short log line ([340ecea](https://github.com/geekitycom/cms/commit/340ecead76463b2cc1fb949225bc9d2b2fabd0dc))
* **cms:** keep fediverse replies at their newest words and limit the backfill ([f362f97](https://github.com/geekitycom/cms/commit/f362f9720558d4de60841676124ace68ac4ca42e))
* **cms:** keep hand edits and leave strangers' account deletes out of the inbox log ([ec7d7a0](https://github.com/geekitycom/cms/commit/ec7d7a08557c59d907ff996c6311ad9e839d9955))
* **cms:** keep other quotes, later likes and unwritten inbox months ([80c25b9](https://github.com/geekitycom/cms/commit/80c25b9b8a93b15c0811040be75d57cf07318f7e))
* **cms:** keep replies through short faults and take every later edit and undo ([1b4ac38](https://github.com/geekitycom/cms/commit/1b4ac389dcd0c83f797d27ba797f2c644bac78a9))
* **cms:** keep the activities of two accounts with one id apart ([1fa45fb](https://github.com/geekitycom/cms/commit/1fa45fbdcb0c8d5d67ef471234abd78bf72572e2))
* **cms:** limit an inbox delivery to 1 MiB and hold its contexts ([7708695](https://github.com/geekitycom/cms/commit/77086956357a71cb37ca466a59ae5a9a92a5ffc5))
* **cms:** limit what one inbox delivery can cost ([fdadb0d](https://github.com/geekitycom/cms/commit/fdadb0dde8de6a4790a8735fffeb615b17ed33a3))
* **cms:** list an activity about an address that does not decode ([6b48839](https://github.com/geekitycom/cms/commit/6b48839ebf65623830b61bcc543bcedffb62891f))
* **cms:** log and show only fediverse notes addressed to the public ([2fd4e40](https://github.com/geekitycom/cms/commit/2fd4e402f6f3062b306b3feab28347b83dcadbbc))
* **cms:** record a decision for every fediverse reply ([5d7945a](https://github.com/geekitycom/cms/commit/5d7945a5d0a2b9b0cbc2e159a9df0de9f9ebe9d3))
* **cms:** refresh followers and tidy what remote accounts send ([be104bc](https://github.com/geekitycom/cms/commit/be104bc71f9e299b804aba01efa0d859ea6e23b4))
* **cms:** refresh followers, check quotes and read replies named by id ([50c6e7f](https://github.com/geekitycom/cms/commit/50c6e7f707430b8ad10c811c8b676888f9ee57b2))
* **cms:** refuse inbox as a username ([3e0cf9c](https://github.com/geekitycom/cms/commit/3e0cf9cae39e712e51df9410d96757616022a4c4))
* **cms:** review fediverse quotes and edits by the rule for replies ([1e50baf](https://github.com/geekitycom/cms/commit/1e50baf99ba2f7a82431587c3dd7898e078ba944))
* **cms:** review quotes and later edits by the fediverse reply rule ([75228ac](https://github.com/geekitycom/cms/commit/75228acdcd55edaada7ff3b6848616e004571d46))
* **cms:** serve a post with more than 16,000 reactions ([617b289](https://github.com/geekitycom/cms/commit/617b289fe5c9518e332c2d70e24c72b9a01d48db))
* **cms:** serve posts and unfollow while a quotes.json is damaged ([52b63e7](https://github.com/geekitycom/cms/commit/52b63e7b34d5fc9eac482ffad4750e9b14c95aa4))
* **cms:** settle waiting replies once, whatever order they come in ([8ce25d9](https://github.com/geekitycom/cms/commit/8ce25d901173f7dbc719af603a62f6cabcc9483d))
* **cms:** start an excerpt at the first real paragraph ([beb4587](https://github.com/geekitycom/cms/commit/beb45877de33a03ae5872b53125dc8dd597d2baf))
* **cms:** take a follow again under an id that was undone ([9a6cd73](https://github.com/geekitycom/cms/commit/9a6cd73cefb618e9db6c5644419db06983ec7c9e))
* **cms:** use an actor document only when it is the sender's own ([fa6688a](https://github.com/geekitycom/cms/commit/fa6688aba38aeb9df0ead1a68702583746343082))
* **cms:** write federation files durably and under the shared lock ([346c814](https://github.com/geekitycom/cms/commit/346c814b0b8693ece4aad3402dbbe2dba036d029))

## [0.78.0](https://github.com/geekitycom/cms/compare/v0.77.1...v0.78.0) (2026-12-26)


### ⚠ BREAKING CHANGES

* **cms:** addressHash is no longer in content/_data/comments. It is stored beside the commenter's email in data/comments.
* **cms:** a comment sent to a closed post is answered with closedComment in the template context instead of commentForm. A theme with its own post, page or wiki layout includes partials/comment-closed.njk to show the message and the typed words.
* **cms:** comment files are named {readable}-{key}.json after the post's permalink instead of {slug}.json, and PostComment has no slug. An Eleventy config copied from the example needs its conversation filter and geekity-slug preprocessor copied again.

### Bug Fixes

* **cms:** apply the comment form's approval, rate and challenge rules consistently ([45f57c4](https://github.com/geekitycom/cms/commit/45f57c4f1f8bb88acfc1d1032773d7f5c9046e72))
* **cms:** correct what the comment form and moderation do at the edges ([e5dc77b](https://github.com/geekitycom/cms/commit/e5dc77b17757760b0e87b955bed21fcccf335a09))
* **cms:** count comments in a fixed window and leave signed-in replies out ([fcc932a](https://github.com/geekitycom/cms/commit/fcc932a5baaaa091b0a90f669c3a0588e523b710))
* **cms:** count form submissions on arrival and ipv6 clients by their /64 ([b8251c1](https://github.com/geekitycom/cms/commit/b8251c11b7b30121b7df39a466fcfc40f108fcbd))
* **cms:** file a form as spam when hcaptcha refuses its token or names another host ([cfb423c](https://github.com/geekitycom/cms/commit/cfb423c22c32a58459ba186302253e7a3fec3333))
* **cms:** keep a comment on its own post when two posts share a slug ([bdef642](https://github.com/geekitycom/cms/commit/bdef6420586bd6d054eceb56bb56cf6eb1c1ce32))
* **cms:** keep admin list pages in range and request limits bounded ([109863d](https://github.com/geekitycom/cms/commit/109863d86bd96ae82cb5baeec9dbfa03eb87cfbd))
* **cms:** keep comments with their post when a boot or a move cannot place them ([b4c113d](https://github.com/geekitycom/cms/commit/b4c113d40868fc68ce11eb684361f2df0e6b9446))
* **cms:** keep the address hash out of the published comment file ([66c9478](https://github.com/geekitycom/cms/commit/66c947874d08b65c6fc9f5a35a2043f620612ee2))
* **cms:** make a plugin command and a running server take turns on a comment file ([67db463](https://github.com/geekitycom/cms/commit/67db4630b222a5f1b283bcd5c75a382302f58225))
* **cms:** match approved commenters by name and email from form comments only ([f785a8c](https://github.com/geekitycom/cms/commit/f785a8c57aa428d7fb36d2fea62239693d2c857b))

## [0.77.1](https://github.com/geekitycom/cms/compare/v0.77.0...v0.77.1) (2026-12-26)


### Bug Fixes

* **cms:** link syndication targets after the post's copies ([2f801a8](https://github.com/geekitycom/cms/commit/2f801a8e70b33e7e1b1cf2a437e9601ec2bc59a4))
* **cms:** link syndication targets after the post's copies ([6c25ca6](https://github.com/geekitycom/cms/commit/6c25ca6345bd833caeb1efc4bb248aa427f415bc))
* **cms:** record why an endpoint refused a webmention ([dfeb177](https://github.com/geekitycom/cms/commit/dfeb177b5282d2a26ee63832dafc28cd93515aa6))

## [0.77.0](https://github.com/geekitycom/cms/compare/v0.76.0...v0.77.0) (2026-12-21)


### Features

* **cms:** serve a chosen page as the site's about.md ([80e068b](https://github.com/geekitycom/cms/commit/80e068b83de9a00acab4d1028cf16080fb34638c))
* **cms:** serve a chosen page as the site's about.md ([eb6ddd5](https://github.com/geekitycom/cms/commit/eb6ddd5c1c35971d7623bc631ed81dcb749d2f2e))


### Bug Fixes

* **cms:** list newest posts as plain links on a Gemini front page ([b44de7f](https://github.com/geekitycom/cms/commit/b44de7f18f4b75d799dd9bce1796551bb2a781a9))
* **cms:** list newest posts as plain links on a Gemini front page ([efe3d0c](https://github.com/geekitycom/cms/commit/efe3d0cdd7fcd1498398a5dbed53f1ef06e88045))
* **cms:** quote the cited excerpt in feeds, Markdown and Gemini ([a84e489](https://github.com/geekitycom/cms/commit/a84e48957db7303cafcda722e106d5dd455be649))
* **cms:** quote the cited excerpt in feeds, Markdown and Gemini ([ae90680](https://github.com/geekitycom/cms/commit/ae906804dafb653442af746f912076d2e26dbe7b))

## [0.76.0](https://github.com/geekitycom/cms/compare/v0.75.0...v0.76.0) (2026-12-21)


### Features

* **cms:** subscribe to a followed OPML list's rssCloud server ([b8e8bea](https://github.com/geekitycom/cms/commit/b8e8bea04286264c126c1dce66fa7153fe639d4e))
* **cms:** subscribe to followed OPML lists' rssCloud servers and serve SocialSpec files to every reader ([26161c6](https://github.com/geekitycom/cms/commit/26161c6f78f6ac3e08c63f0d57539864517fc122))


### Bug Fixes

* **cms:** let browser readers revalidate SocialSpec files and serve HyperTexting's paths ([98493c9](https://github.com/geekitycom/cms/commit/98493c9f274011086b6d519c67ff92057050e07e))
* **cms:** quote the cited page's excerpt under a repost ([25b244f](https://github.com/geekitycom/cms/commit/25b244f13dc53e60c1e12bc6a51b6bbd2ed50af0))

## [0.75.0](https://github.com/geekitycom/cms/compare/v0.74.0...v0.75.0) (2026-12-20)


### Features

* **cms:** set the letter spacing of headings ([f149b2f](https://github.com/geekitycom/cms/commit/f149b2fd09da69d2aa7bdd3a0c4ee8f39d1dfcf4))
* **cms:** set the letter spacing of headings ([ec3461c](https://github.com/geekitycom/cms/commit/ec3461cfbeb9c43092b6f378b6d0b0db916d518a))


### Bug Fixes

* **cms:** keep following the theme when only the font changes ([f6a2037](https://github.com/geekitycom/cms/commit/f6a2037f7d4533e20ad634d05f41d4ba20da958e))

## [0.74.0](https://github.com/geekitycom/cms/compare/v0.73.0...v0.74.0) (2026-12-20)


### Features

* **cms:** choose the font and style of headings, body text and labels ([14351ca](https://github.com/geekitycom/cms/commit/14351ca819cb411990e637f6c8ba14eb1038f0ca))
* **cms:** drop the breadcrumbs, and the wrong ET Book angle quotes ([6084bff](https://github.com/geekitycom/cms/commit/6084bffe73765ca9f9209df626ad64bd107bb195))
* **cms:** ET Book as a typeface under any look, with fonts and styles per role ([4008102](https://github.com/geekitycom/cms/commit/4008102ce57438ab1563edae10ac11830f4cb838))
* **cms:** keep the heading style apart from the font ([72f0e8b](https://github.com/geekitycom/cms/commit/72f0e8bf33312b73c37bb849cc5f577ea6bccf41))
* **cms:** keep the text strength apart from the font ([46f854f](https://github.com/geekitycom/cms/commit/46f854fa6f363ed882fdf978a79c7af1d06e92b1))
* **cms:** let a font choice change only the font ([f8cca40](https://github.com/geekitycom/cms/commit/f8cca40359893e956ad6e88c9240fb3d70d03932))
* **cms:** offer bold italic, and keep the typeface form one height ([ecf39c1](https://github.com/geekitycom/cms/commit/ecf39c12b2693379845b27978517f3341748a70d))
* **cms:** offer ET Book as a typeface under any look ([bebb196](https://github.com/geekitycom/cms/commit/bebb196e892c2073420c75c014fe8030261d61bd))
* **cms:** say what else the label font sets ([b77061f](https://github.com/geekitycom/cms/commit/b77061fabd145a60d436b7db41145c714493db50))
* **cms:** set the Tufte look in ET Book ([c07f258](https://github.com/geekitycom/cms/commit/c07f25804e1ee763b3c9fbe20a3209e590d64020))


### Bug Fixes

* **cms:** apply the text strength in Firefox and report a refused one ([859fb5a](https://github.com/geekitycom/cms/commit/859fb5ae626fd87d9ee4328baa8242e06f0ed53e))
* **cms:** keep each typeface setting to itself ([5d37d14](https://github.com/geekitycom/cms/commit/5d37d14dded89777ecb429043c90a88f6b5f10e7))

## [0.73.0](https://github.com/geekitycom/cms/compare/v0.72.0...v0.73.0) (2026-12-20)


### Features

* **cms:** add a Tufte look and draw footnotes as sidenotes ([ff1d0d9](https://github.com/geekitycom/cms/commit/ff1d0d9c398c238d834ed4a98e52b2b34dfcbf40))
* **cms:** add a Tufte look and draw footnotes as sidenotes ([47d2d02](https://github.com/geekitycom/cms/commit/47d2d02e787ebdaa2ba88a2b2eef7eb2a3a46b0c))

## [0.72.0](https://github.com/geekitycom/cms/compare/v0.71.0...v0.72.0) (2026-12-20)


### Features

* **plugin-riverwomp:** show the blogroll live ([96c3ed0](https://github.com/geekitycom/cms/commit/96c3ed04cbb26460e19875eaecb597d01b766a37))

## [0.71.0](https://github.com/geekitycom/cms/compare/v0.70.0...v0.71.0) (2026-12-19)


### Features

* **cms:** let a mention excerpt run past one paragraph ([a3dc799](https://github.com/geekitycom/cms/commit/a3dc799ec32a655ff82fff8029eeea5ef6c2a30f))
* **cms:** let a mention excerpt run past one paragraph ([a9696d5](https://github.com/geekitycom/cms/commit/a9696d5f5ff83a893ff043968f2775ffec23a81a))


### Bug Fixes

* **cms:** put a page's date after everything it shows ([1b6b4f8](https://github.com/geekitycom/cms/commit/1b6b4f8daa73f1d8dbd1f408247433678e10b6df))
* **cms:** put a page's date after everything it shows ([5272eb6](https://github.com/geekitycom/cms/commit/5272eb66e3cd329f0c715b1b125199a4de5c2fa3))

## [0.70.0](https://github.com/geekitycom/cms/compare/v0.69.1...v0.70.0) (2026-12-19)


### Features

* **cms:** link a blogroll and refresh the opml lists on demand ([be5dcdd](https://github.com/geekitycom/cms/commit/be5dcdd48a868f0dad08409aa1c90236fc6d9813))
* **cms:** link a blogroll and refresh the opml lists on demand ([eb8ca72](https://github.com/geekitycom/cms/commit/eb8ca72c8ba10c74fd28277c6681ec906f827e18))
* **cms:** send the daily digest at a set time, in one email ([74393d7](https://github.com/geekitycom/cms/commit/74393d7b891314418a41a52763dff5140a157f63))
* **cms:** send the daily digest at a set time, in one email ([a1de7c7](https://github.com/geekitycom/cms/commit/a1de7c7ebabc1ade93057f9b2e1e0b523bd42b03))
* **cms:** show the blogroll on a page and let a plugin enhance it ([c116f4f](https://github.com/geekitycom/cms/commit/c116f4fd35e2e346c713899b05bdf7af358dbcbd))
* **cms:** show the blogroll on a page and let a plugin enhance it ([d63d95c](https://github.com/geekitycom/cms/commit/d63d95cf29b366fe33560dcc26199444e8195a2d))
* **cms:** show what a mention says about the post ([b2bc9dc](https://github.com/geekitycom/cms/commit/b2bc9dcbf01a7fc4e6b02d89fe83763bbb056eec))
* **cms:** show what a mention says about the post ([5739d8d](https://github.com/geekitycom/cms/commit/5739d8dcf06cbc9e9ec4cd803b20df7df23a156f))
* **cms:** warn on the dashboard about settings that make a feature fail silently ([9209595](https://github.com/geekitycom/cms/commit/92095954dfe6fb56799c367c37dd33a59d0429bf))

## [0.69.1](https://github.com/geekitycom/cms/compare/v0.69.0...v0.69.1) (2026-12-18)


### Bug Fixes

* **cms:** file what the honeypot catches as spam instead of dropping it ([248a62e](https://github.com/geekitycom/cms/commit/248a62e510ae377cdbd10784f51268b4272f2395))
* **cms:** give a post's fediverse address as a link without JavaScript ([58b2d4a](https://github.com/geekitycom/cms/commit/58b2d4a05026a261d3e891c9928f2a6459e6c02b))
* **cms:** keep the forms, fediverse section and head links usable in a text browser ([4b26880](https://github.com/geekitycom/cms/commit/4b26880c79841470b702da04d158254d689934e7))
* **cms:** say what each feed and embed link is in its title ([f2e22d5](https://github.com/geekitycom/cms/commit/f2e22d518d23c17bd8b78a7b7c0ab7bf5d438109))

## [0.69.0](https://github.com/geekitycom/cms/compare/v0.68.2...v0.69.0) (2026-12-11)


### Features

* **cms:** name archives for what they hold and let posts drop the site title ([1f6d408](https://github.com/geekitycom/cms/commit/1f6d408c00325ca967aa9058c1a020e840b2a83c))
* **cms:** name archives for what they hold and let posts drop the site title ([baeee94](https://github.com/geekitycom/cms/commit/baeee94ac61c36c64318e34a1d612ca471fd332d))

## [0.68.2](https://github.com/geekitycom/cms/compare/v0.68.1...v0.68.2) (2026-12-08)


### Bug Fixes

* **cms:** show the author's photo or the site icon on a share card ([13d3148](https://github.com/geekitycom/cms/commit/13d31484b1329312fcc743036626d40278c5e8a0))
* **cms:** show the author's photo or the site icon on a share card ([5ca5be0](https://github.com/geekitycom/cms/commit/5ca5be085f486dd2936fe8ba3ede975dc827abfe))

## [0.68.1](https://github.com/geekitycom/cms/compare/v0.68.0...v0.68.1) (2026-12-08)


### Bug Fixes

* **cms:** leave a picture too small for the share card off the card ([88da414](https://github.com/geekitycom/cms/commit/88da41459a1143ed5d2bda1b7c8aac6a46bc300f))
* **cms:** leave a picture too small for the share card off the card ([91f2fce](https://github.com/geekitycom/cms/commit/91f2fce1cdff56d9b59d12e5cc0879342b05169a))

## [0.68.0](https://github.com/geekitycom/cms/compare/v0.67.0...v0.68.0) (2026-12-08)


### Features

* **cms:** choose what a post's share card says and which picture it shows ([7e14b19](https://github.com/geekitycom/cms/commit/7e14b195bea98454f032dfcb9b212015eb0a2c5b))
* **cms:** draw share cards from a post's words, picture and site colours ([50fbbf5](https://github.com/geekitycom/cms/commit/50fbbf5320eb413e9d6bbc61b04496c505efc353))
* **cms:** keep YouTube's large still for a cited video ([d528b0e](https://github.com/geekitycom/cms/commit/d528b0e45edc6d530d56b68f04f7b8c7ca71205e))
* **cms:** share each post with a card drawn from its words and picture ([5e356e5](https://github.com/geekitycom/cms/commit/5e356e5562bba98c5e37ea770fa0c8c1750bdec6))
* **cms:** share each post with its drawn card ([d09c9eb](https://github.com/geekitycom/cms/commit/d09c9eb2c1154ce7268129723de93d473b0543bf))


### Bug Fixes

* **cms:** describe archives, reposts and image-first posts by more than the tagline ([aaabbed](https://github.com/geekitycom/cms/commit/aaabbed146a586d67db7797c7ef9799e56244bea))
* **cms:** describe archives, reposts and image-first posts by more than the tagline ([22d7929](https://github.com/geekitycom/cms/commit/22d79295da1786e909343a5dbcec91a5c2110d7d))

## [0.67.0](https://github.com/geekitycom/cms/compare/v0.66.0...v0.67.0) (2026-12-05)


### Features

* **cms:** fix reading and navigation in the default theme ([1db234c](https://github.com/geekitycom/cms/commit/1db234c84c0677017dfb30bf175308ebba0930ac))
* **cms:** fix reading and navigation in the default theme ([970c40b](https://github.com/geekitycom/cms/commit/970c40b2632183200694327c30e0042f68eeb2d3))
* **cms:** like, boost or reply from your own fediverse server ([66f0097](https://github.com/geekitycom/cms/commit/66f0097ed6ae90d85aa8c94f2248a436656af0e5))
* **cms:** like, boost or reply from your own fediverse server ([7d6baf6](https://github.com/geekitycom/cms/commit/7d6baf6608deadd5c11415a531c9c18c4ec3c2f7))


### Bug Fixes

* **cms:** index files already on disk at boot as scan results, and keep a renamed post ([6b230fd](https://github.com/geekitycom/cms/commit/6b230fd74e27a06119907a9ae1b32dc753fda4be))
* **cms:** index files already on disk at boot as scan results, and keep a renamed post ([182fafb](https://github.com/geekitycom/cms/commit/182fafba2e274e41af027aa824c9eabd66fe6ea3))

## [0.66.0](https://github.com/geekitycom/cms/compare/v0.65.0...v0.66.0) (2026-12-04)


### Features

* **cms:** advertise llms.txt from every public page ([a94bd98](https://github.com/geekitycom/cms/commit/a94bd98ae1797c95380619213926addd59819965))
* **cms:** advertise llms.txt from every public page ([8fcd7b8](https://github.com/geekitycom/cms/commit/8fcd7b825cbe28de29575df067c8938082bd63ce))

## [0.65.0](https://github.com/geekitycom/cms/compare/v0.64.0...v0.65.0) (2026-12-03)


### Features

* **cms:** list posts by year and month and group the table of contents ([fde9495](https://github.com/geekitycom/cms/commit/fde94954a121d5a8f2649ebb1c3a82587c865b87))
* **cms:** list posts by year and month and group the table of contents ([8daaef5](https://github.com/geekitycom/cms/commit/8daaef594710082468e1c1aa45b564bb984de3bb))

## [0.64.0](https://github.com/geekitycom/cms/compare/v0.63.0...v0.64.0) (2026-12-03)


### Features

* **cms:** send Content-Location with Markdown representations ([76227ab](https://github.com/geekitycom/cms/commit/76227ab3386b6200a8072605f5fcaaec1565536f))
* **cms:** serve a table of contents at /.well-known/toc.opml ([4fc4afc](https://github.com/geekitycom/cms/commit/4fc4afc437e32ec2e3195c9f794a637653534194))
* **cms:** support BonBon navigation with a table of contents ([642081a](https://github.com/geekitycom/cms/commit/642081a26f31111f6948b9baf9035e1831bcc81e))
* **cms:** write BonBon names urlPrev and urlNext in Markdown front matter ([7fe5a5f](https://github.com/geekitycom/cms/commit/7fe5a5fa2b45166838ed8649d3503f7dcfd44aa8))

## [0.63.0](https://github.com/geekitycom/cms/compare/v0.62.0...v0.63.0) (2026-12-01)


### Features

* **cms:** count Gemini requests for the admin dashboard ([59b3c08](https://github.com/geekitycom/cms/commit/59b3c086d8cf494029acbea0793a6f6a8a25a71e))
* **cms:** count Gemini requests for the admin dashboard ([c1b4d10](https://github.com/geekitycom/cms/commit/c1b4d10f86b240733f731026caedbd09c7bc04d5))

## [0.62.0](https://github.com/geekitycom/cms/compare/v0.61.0...v0.62.0) (2026-12-01)


### Features

* **cms:** edit a cited page's details in the post editor ([e5fe0e2](https://github.com/geekitycom/cms/commit/e5fe0e259f5acf1e0b87d99bae83e7ab444251e4))
* **cms:** edit a cited page's details in the post editor ([d80cca2](https://github.com/geekitycom/cms/commit/d80cca2c0103afbd96cf3fbd1e727940d6ece540))

## [0.61.0](https://github.com/geekitycom/cms/compare/v0.60.1...v0.61.0) (2026-11-28)


### Features

* **cms:** document self-contained posts and render citations in the eleventy example ([72d339d](https://github.com/geekitycom/cms/commit/72d339d24756fdec0a55e67a82eb5c30baf897e3))
* **cms:** keep a cited page's context in the citing post ([c9cd1fa](https://github.com/geekitycom/cms/commit/c9cd1fa331c1f34f86513db7749617dc1109162a))
* **cms:** keep syndication copies in the post's syndication list ([e5a091a](https://github.com/geekitycom/cms/commit/e5a091a1add50033043744e3e6b885875f4c8850))
* **cms:** let citing keys take a map of the cited page ([619809c](https://github.com/geekitycom/cms/commit/619809c3fd95af6d9c811f04e086ce45ebdf1ce4))
* **cms:** move cited contexts, syndication copies and alt text into existing posts ([aaacd0c](https://github.com/geekitycom/cms/commit/aaacd0c616fe08d277c20b4169af1b459c6c55ad))
* **cms:** read and write cited pages as h-cite over micropub and mcp ([d4b8a1f](https://github.com/geekitycom/cms/commit/d4b8a1f67942c1ba686e2835b963be37afa77bfb))
* **cms:** write the media library's alt text into a post's photos on save ([03585e2](https://github.com/geekitycom/cms/commit/03585e265128a399657297cb3ceea2b5710c49fa))

## [0.60.1](https://github.com/geekitycom/cms/compare/v0.60.0...v0.60.1) (2026-11-27)


### Bug Fixes

* **cms:** serve the page to a client that names text/html beside activity+json ([36c91c3](https://github.com/geekitycom/cms/commit/36c91c30fffaf5a3e5f30161eb65ef75e32c456d))

## [0.60.0](https://github.com/geekitycom/cms/compare/v0.59.0...v0.60.0) (2026-11-22)


### Features

* **cms:** set the feed size on the Reading settings page ([98dc405](https://github.com/geekitycom/cms/commit/98dc405bf5a0a447a8068775a1ffb699f799fd49))


### Bug Fixes

* **deps:** update fedify to 2.4.6 and patch vulnerable transitive deps ([d41318e](https://github.com/geekitycom/cms/commit/d41318e67d4b37bef33a5afea509c51e9f0709bb))

## [0.59.0](https://github.com/geekitycom/cms/compare/v0.58.0...v0.59.0) (2026-11-21)


### Features

* **cms:** carry source:markdown in the comments feeds and drop their item titles ([4b68601](https://github.com/geekitycom/cms/commit/4b6860129876ee4e8210a549528f2d3a08e981ef))


### Bug Fixes

* **cms:** lead feed markdown with the citation, review and photos ([b417990](https://github.com/geekitycom/cms/commit/b41799038f0d0931bd4e64bf782fd84d0c45a4de))

## [0.58.0](https://github.com/geekitycom/cms/compare/v0.57.0...v0.58.0) (2026-11-21)


### Features

* **cms:** choose notices on a settings notifications page ([a1bbf58](https://github.com/geekitycom/cms/commit/a1bbf58b435659e4dc32f31ad56bc2947690c21c))
* **cms:** hold fediverse replies from strangers for review ([8a29dee](https://github.com/geekitycom/cms/commit/8a29dee91c83c79f303405286c4626fe6b20fd60))
* **cms:** list a page's feeds in its Markdown front matter ([19e0903](https://github.com/geekitycom/cms/commit/19e09031e5bc67cc6323a1baf37a9ff4275942d4))
* **cms:** list every batched notice in the hourly and daily digest ([fed1131](https://github.com/geekitycom/cms/commit/fed1131e8ee49fb716c639bad8eb7a085a2caeb9))
* **cms:** tell admins about likes, boosts, quotes and new followers ([d54f0b8](https://github.com/geekitycom/cms/commit/d54f0b839b6aba535d4a1db635d9af1a9b277db7))
* **cms:** tell admins when a comment or reply goes public without review ([1a614da](https://github.com/geekitycom/cms/commit/1a614da10439d2a2a8dd7406378ff1335313bf23))


### Bug Fixes

* **cms:** advertise a page's comments feed only when it takes or has comments ([49d764f](https://github.com/geekitycom/cms/commit/49d764f9d500a9bf3178b7e3615dfa95315ce7f4))
* **cms:** log an undo whose object the site cannot fetch ([f2c5c42](https://github.com/geekitycom/cms/commit/f2c5c42ccdbf8f96809367c30f68e4fd689ccbea))

## [0.57.0](https://github.com/geekitycom/cms/compare/v0.56.1...v0.57.0) (2026-11-21)


### Features

* **cms:** read and edit your own profile over MCP ([41ae819](https://github.com/geekitycom/cms/commit/41ae8190d882cf57e6ed61a78e35abe745782876))
* **cms:** refuse more special-purpose and operator-listed addresses before fetching ([f469630](https://github.com/geekitycom/cms/commit/f4696303896e488fa62722c05012a0f9e5fa7c48))


### Bug Fixes

* **cms:** answer a pingback that is kept unread with a generic fault ([0e3767e](https://github.com/geekitycom/cms/commit/0e3767e994eda8c906335d788281f3dbffd804ab))
* **cms:** answer pingbacks with fault 0x0032 when the source cannot be read ([1dc2907](https://github.com/geekitycom/cms/commit/1dc2907c6d338fd32e71d9487727555de330ff58))
* **cms:** answer pingbacks with fixed fault text and read sources only on default ports ([b429a22](https://github.com/geekitycom/cms/commit/b429a22bdfa3d0f557d11699e29c8fe2bf8fc29c))
* **cms:** bound webmention checks, run them per host and answer pingbacks by a deadline ([f460f3e](https://github.com/geekitycom/cms/commit/f460f3e95de02b68758c8b2c62303c6a3f832075))
* **cms:** check remote document hosts against the denied-address list ([1e2b5e5](https://github.com/geekitycom/cms/commit/1e2b5e5c59992f18a0d9fc28c1f805b6e833a3e1))
* **cms:** collect microformat items in one pass and cap how many one page yields ([4c1bc95](https://github.com/geekitycom/cms/commit/4c1bc958017657dffcdf345bc52ca187c0286be6))
* **cms:** count waiting webmention checks with the service's own reader ([4b1631f](https://github.com/geekitycom/cms/commit/4b1631f026c0e22541bb0edf2c6a620658ccafcf))
* **cms:** credit an entry with no author only to a top-level h-card ([98c96f7](https://github.com/geekitycom/cms/commit/98c96f77b8eacdaf670d16739747843cb3014fe7))
* **cms:** decode a webmention target's path before looking up the post ([ff5639a](https://github.com/geekitycom/cms/commit/ff5639a2226c32c31a9774aa12420475c47e9649))
* **cms:** decode every fetched remote page by its declared character set ([1a3330c](https://github.com/geekitycom/cms/commit/1a3330ca721f0480923299f0938bcc4f67428e61))
* **cms:** decode every named character reference in search text ([118ae07](https://github.com/geekitycom/cms/commit/118ae07992305a4ccb3f258350e81890437bdbdf))
* **cms:** decode the full table of HTML named character references ([25707d5](https://github.com/geekitycom/cms/commit/25707d579c734f6d3f6ae662ad01ce41f7f67023))
* **cms:** delete a held webmention only when its source answers 404 or 410 ([182585b](https://github.com/geekitycom/cms/commit/182585be5a78145b3270df908ce2fa14aa1612be))
* **cms:** file pingbacks to a syndicated copy on the original post ([ffce9b8](https://github.com/geekitycom/cms/commit/ffce9b8ab732081574ddebaf505224dba4243ebb))
* **cms:** follow redirects and own-site spellings and track every carrier of a reply ([cb03601](https://github.com/geekitycom/cms/commit/cb03601d69abae309b71f6ed8894e93b09936e65))
* **cms:** hold a changed webmention for moderation when it is sent again ([486a383](https://github.com/geekitycom/cms/commit/486a3836fc1f0ac19494578ee6808cf91d8577eb))
* **cms:** imply an item's url from an inner link only when it has no u- property ([dece390](https://github.com/geekitycom/cms/commit/dece390ca10ebbb6a7bf6509ad1189eba8fd92b3))
* **cms:** keep a carried reply unless its own page sends the webmention ([bf58ef0](https://github.com/geekitycom/cms/commit/bf58ef03ea90837582008420be0fc64faa0202e8))
* **cms:** keep a stored webmention when a re-send names another url of the same post ([47f15b7](https://github.com/geekitycom/cms/commit/47f15b7d37adaadafdfcb8e87397adb4c3af3844))
* **cms:** keep a webmention when its source is cut off and decode the source by its charset ([5c9a9ae](https://github.com/geekitycom/cms/commit/5c9a9ae67683b142a84e17dd58a635b457fc0860))
* **cms:** keep moderator decisions and unread entries, count waiting checks, fix mail headers ([7d7589a](https://github.com/geekitycom/cms/commit/7d7589aee7b819e46eae9c34842c58ddc0f9e6d7))
* **cms:** keep only http and https author links on stored comments ([581257a](https://github.com/geekitycom/cms/commit/581257a838e0431286ad438fc4fe25049d5dc76c))
* **cms:** keep only http and https links from remote actors and notes ([9f2cc99](https://github.com/geekitycom/cms/commit/9f2cc99abf70bab25eba7607b3a8fc4a26f5b663))
* **cms:** keep sweeping past a damaged comment file and keep entries it cannot read ([9fcbbf0](https://github.com/geekitycom/cms/commit/9fcbbf0d5cb71b2422b22fb41ce53870d0e147eb))
* **cms:** keep the comment sanitizer linear on closing tags and cap its nesting depth ([bfa3bb5](https://github.com/geekitycom/cms/commit/bfa3bb5acd357db24b586cb3e023a81b18379d9e))
* **cms:** keep the html tree parser linear on closing tags and cap its nesting depth ([891ccd7](https://github.com/geekitycom/cms/commit/891ccd76b75f812998f36cd376a7d551874386fe))
* **cms:** limit webmentions per address and send one moderator notice per source ([ba58523](https://github.com/geekitycom/cms/commit/ba5852396dff2e248eae3ede6b9aeadb32eced77))
* **cms:** look up a syndicated copy from one read of the copies file ([bebfa28](https://github.com/geekitycom/cms/commit/bebfa28b17d82b3269483d194a6fc6ec7755cc06))
* **cms:** look up entity, tag and microformat property names as own entries only ([042cb8e](https://github.com/geekitycom/cms/commit/042cb8e82aa5b099e61af70225d7c4de64d5ed4d))
* **cms:** look up every earlier webmention when placing a carried reply ([094057d](https://github.com/geekitycom/cms/commit/094057d01283fbe7d8ed4cddfb4188cdda3f3b46))
* **cms:** match non-HTML webmention sources on the whole target URL ([f8c2515](https://github.com/geekitycom/cms/commit/f8c2515045be038924dcca0e6cf357014a6684d2))
* **cms:** read a few distinct in-reply-to values from a webmention source ([2fbbf6f](https://github.com/geekitycom/cms/commit/2fbbf6ff372da5301c2a6d824c9bbc3edea22b8a))
* **cms:** read a json webmention source of any length without overflowing the stack ([97a805d](https://github.com/geekitycom/cms/commit/97a805d2e5a489dd8eab88e044cdf71f0eb747b7))
* **cms:** read a u-author link as the author's url, not the name ([217f423](https://github.com/geekitycom/cms/commit/217f4231afd6493412d94d5b78089b4f2af54c79))
* **cms:** read a webmention's kind against every url of the post ([583b7ed](https://github.com/geekitycom/cms/commit/583b7ed6f6938ffe29bf9fc89d473d35fb97e49f))
* **cms:** read at most 16 KiB of a urlencoded webmention body ([e80f6c5](https://github.com/geekitycom/cms/commit/e80f6c512cc0cee5709961728a15f779cffb2fe4))
* **cms:** read dt-published as a UTC instant between 1990 and a day from now ([f8b0b00](https://github.com/geekitycom/cms/commit/f8b0b0007785efdaf29fc83c3b89091de5f880b8))
* **cms:** read each property class once and share element text across values ([9925949](https://github.com/geekitycom/cms/commit/9925949abfcf7d4d0d641022b427a2c35f982996))
* **cms:** read the comment and contact forms through a bounded body reader ([a6b1eb8](https://github.com/geekitycom/cms/commit/a6b1eb89a9d5c53b497c1e81b05cc45de066248f))
* **cms:** read well-formed pingback calls and parse each webmention source once ([96ed13e](https://github.com/geekitycom/cms/commit/96ed13e8613a8ee4609a1b77336d353f1eb7dcd3))
* **cms:** record accepted webmentions before answering and check them from the record ([62c6f3b](https://github.com/geekitycom/cms/commit/62c6f3b029f9a5a1ec044c0822db4f846b4ced74))
* **cms:** refuse a webmention source on the site's own origin ([012a5da](https://github.com/geekitycom/cms/commit/012a5da6496b5f132ae533dcc1e6fce38c92b2e0))
* **cms:** refuse to write over a comment or email file that does not parse ([37778d3](https://github.com/geekitycom/cms/commit/37778d35e3a3a350479725bc8a4ac5bac5ef6968))
* **cms:** refuse to write over a syndication copies file that does not parse ([ec38c3c](https://github.com/geekitycom/cms/commit/ec38c3cafa69e1e364db2243feac49aee1e8cc6e))
* **cms:** resolve relative links in webmention e-content against the source ([dbac3a0](https://github.com/geekitycom/cms/commit/dbac3a013dec4881163e3305d2feeb281df126a6))
* **cms:** take a webmention source without its fragment ([5c14132](https://github.com/geekitycom/cms/commit/5c141320a9087e56ac9fef2b8692bd32979eef80))
* **cms:** tell a reply's author once when a re-sent webmention stays approved ([e0264e2](https://github.com/geekitycom/cms/commit/e0264e2b0bad899b445ae923b210ba2796609349))
* **cms:** verify a source link to the target that carries a fragment ([fd19e26](https://github.com/geekitycom/cms/commit/fd19e26157f01a12bb9fc87cf38c055a59babb87))
* **cms:** verify only links a reader can see ([1bcb7fc](https://github.com/geekitycom/cms/commit/1bcb7fce8e46082b5bbf4a8beef377ec3446c431))
* **cms:** walk html trees iteratively and imply microformat properties from direct children ([c64a349](https://github.com/geekitycom/cms/commit/c64a349784f830c3720774eb3280f01806f2d661))

## [0.56.1](https://github.com/geekitycom/cms/compare/v0.56.0...v0.56.1) (2026-11-18)


### Bug Fixes

* **cms:** leave NICKNAME out of contact.vcf ([5f08d51](https://github.com/geekitycom/cms/commit/5f08d51e0a108c61b1da8adca0ddbd9461b17322))

## [0.56.0](https://github.com/geekitycom/cms/compare/v0.55.2...v0.56.0) (2026-11-17)


### Features

* **cms:** add given and family names to a user profile for the vCard N ([e0de330](https://github.com/geekitycom/cms/commit/e0de330f02ab567bea3b89de31c2f93e5970fd9f))

## [0.55.2](https://github.com/geekitycom/cms/compare/v0.55.1...v0.55.2) (2026-11-17)


### Bug Fixes

* **cms:** card a static front page as a website and name its author ([f08d837](https://github.com/geekitycom/cms/commit/f08d837691ef17df121d345d48b407cf4626d345))
* **cms:** shape contact.vcf as a vCard 3.0 that Apple Contacts imports whole ([3f13ef9](https://github.com/geekitycom/cms/commit/3f13ef9a4e4512b7998b6865ac18fbfb3545b620))

## [0.55.1](https://github.com/geekitycom/cms/compare/v0.55.0...v0.55.1) (2026-11-17)


### Bug Fixes

* **cms:** let any origin read the feeds and the feed redirects ([8ba4cd3](https://github.com/geekitycom/cms/commit/8ba4cd317d7944d4ef83ffba1c878d87634b5950))

## [0.55.0](https://github.com/geekitycom/cms/compare/v0.54.0...v0.55.0) (2026-11-17)


### Features

* **cms:** serve FollowSpec following.opml from a subscription list ([1302fb8](https://github.com/geekitycom/cms/commit/1302fb8ff66ec179d7466f925ff66a150c5a1e02))
* **cms:** serve SocialSpec about.md and contact.vcf ([60acc97](https://github.com/geekitycom/cms/commit/60acc976447ff3e68f5f2fbcb2da801a5310c32b))

## [0.54.0](https://github.com/geekitycom/cms/compare/v0.53.0...v0.54.0) (2026-11-16)


### Features

* **cms:** replace a media file in place and send the change to followers ([9a1dd2e](https://github.com/geekitycom/cms/commit/9a1dd2e5478e4bb9378d902c510c7f3f61a54971))
* **cms:** set a document's updated without rewriting its front matter ([368abbb](https://github.com/geekitycom/cms/commit/368abbbfb2352b291dd5b198caf6d9aa92e58ba4))
* **cms:** version federated image attachment URLs by their bytes ([0ca85ef](https://github.com/geekitycom/cms/commit/0ca85efdbd7f07e902d602a0674fa743e3fb51a0))


### Bug Fixes

* **cms:** give a dashboard card loaded by the browser up to 20 seconds ([5973095](https://github.com/geekitycom/cms/commit/5973095af7249d9053acfaf8edce8de6f51bdad0))

## [0.53.0](https://github.com/geekitycom/cms/compare/v0.52.1...v0.53.0) (2026-11-16)


### Features

* **cms:** draw the dashboard at once and load its widgets in the browser ([3b6bce7](https://github.com/geekitycom/cms/commit/3b6bce755eea363554f08cd061b8b8b0816af42e))
* **cms:** forget stored reply contexts no post cites ([6fd9924](https://github.com/geekitycom/cms/commit/6fd99243fb4a79463b3d52f7ff8604963f9e8e07))
* **cms:** read a cited page when its address is entered in the editor ([1dbfbb8](https://github.com/geekitycom/cms/commit/1dbfbb8e18e3ea736596178886f2ebd5b5e39c04))


### Bug Fixes

* **cms:** hold a citing post's Create until its cited page is read ([94626e8](https://github.com/geekitycom/cms/commit/94626e8bd3362b0fde707fab56d9a23972fef8c8))
* **cms:** keep the cited card templates with the components ([a433c94](https://github.com/geekitycom/cms/commit/a433c948a97526fd24fc3d0441de6b66d1c967a8))
* **cms:** send a repeated sign-in on instead of refusing it as stale ([8064188](https://github.com/geekitycom/cms/commit/80641888d27b9e7d33e68774280af8381b997433))

## [0.52.1](https://github.com/geekitycom/cms/compare/v0.52.0...v0.52.1) (2026-11-11)


### Bug Fixes

* **cms:** add the announced stamp as one line and leave the rest of the file as written ([5673fb8](https://github.com/geekitycom/cms/commit/5673fb88bdc3feeb2b9dc820743620095160bf9f))
* **cms:** address a cited object's author only when it is on the object's own origin ([8050d15](https://github.com/geekitycom/cms/commit/8050d15482a581cb6ee792d221022527afc4e87c))
* **cms:** address resend and retry by post path instead of slug ([27ac37c](https://github.com/geekitycom/cms/commit/27ac37c9b5cd9d26399c67d5f890db8de559aa41))
* **cms:** announce a post saved live once, not again when the scheduler releases it ([bb18c87](https://github.com/geekitycom/cms/commit/bb18c87b04594daa496281c4920471cb3c596ff7))
* **cms:** bound delivery waits, prune superseded delivery rows and date edits so peers apply them ([8f94a38](https://github.com/geekitycom/cms/commit/8f94a382680871940094a25f1924efa44d53e28b))
* **cms:** count each shared inbox once in the resend and retry reports ([36ab3a5](https://github.com/geekitycom/cms/commit/36ab3a51089755f95444ce40a73a9c4026fe1dd9))
* **cms:** decide relay subscription changes inside the subscription queue ([a474981](https://github.com/geekitycom/cms/commit/a4749815c1490339bc2234fb23c5e3e50b1f77f0))
* **cms:** index delivery rows by actor and post for failure and retry lookups ([05a0d13](https://github.com/geekitycom/cms/commit/05a0d1303af000ee670577628e03761e9593db7c))
* **cms:** keep a moved post's row until unindexed files on disk have been read ([596f937](https://github.com/geekitycom/cms/commit/596f9373ccbf3c3d222d6b5548d7da9b3a56b143))
* **cms:** keep a relay removed in dev mode until its undo can be sent ([a49fe0f](https://github.com/geekitycom/cms/commit/a49fe0f677a77f500ebdf12a9d128ffd771bfc51))
* **cms:** keep a retried delivery ahead of the same post's later activities to that inbox ([11ae8bb](https://github.com/geekitycom/cms/commit/11ae8bbc06f109f31e5d4151e24119424b498d07))
* **cms:** keep an unreachable cited object from changing which activity is sent ([4d4cf7f](https://github.com/geekitycom/cms/commit/4d4cf7f9bc1f23988a18c71b0b6a3f756419e1ae))
* **cms:** keep offering a failed create after a later update reached the follower ([83759bd](https://github.com/geekitycom/cms/commit/83759bdaad7d81deb7bb6763a34fc87af1cd22c1))
* **cms:** log remote error text on one line with control characters escaped ([fb7ed26](https://github.com/geekitycom/cms/commit/fb7ed26af123f19919aa64358ce1aa2c5379e8da))
* **cms:** mark forgotten deliveries with one lookup of the waiting messages ([fa5d2e9](https://github.com/geekitycom/cms/commit/fa5d2e930259f767d9436850c5eef8ba1ce2718e))
* **cms:** name a trashed post's own object id when resending its delete ([c932edf](https://github.com/geekitycom/cms/commit/c932edf81ed452875ac11e4624a14df5cf403c27))
* **cms:** release ordering locks a stopped worker left before the queue starts ([2937d93](https://github.com/geekitycom/cms/commit/2937d9374c6b5224445f5af016e1be904183ab0b))
* **cms:** resend the smoke test's post by its path ([94a1132](https://github.com/geekitycom/cms/commit/94a1132c6470bcf85a21e6462703c021cbec4ebf))
* **cms:** retry a failed pin change by sending the pin change ([4e82d6f](https://github.com/geekitycom/cms/commit/4e82d6fd2ac8db8aabd9979ee33ff42d26729385))
* **cms:** send a create for the first edit of a post no follower was told about ([73be155](https://github.com/geekitycom/cms/commit/73be1557f9537d95cc9094a06a8ed348eff4180c))
* **cms:** send a post as a new object when its author changes ([86cce2e](https://github.com/geekitycom/cms/commit/86cce2e915a759c21fb7092b8a84679d467f8d36))
* **cms:** send a post's update and delete to everyone who received it ([e0445b9](https://github.com/geekitycom/cms/commit/e0445b919f542262c75ea869f713eae1e0bdc9c6))
* **cms:** settle delivery rows the queue drops or can no longer deliver ([4c6c4e7](https://github.com/geekitycom/cms/commit/4c6c4e767bfe391bb74210e4f53d9ccc891f419f))
* **cms:** settle ownership, account deletion, queued keys and cross-process writes in delivery ([f33e445](https://github.com/geekitycom/cms/commit/f33e44574ce1604608fb5771a0d1d17473f8c080))
* **cms:** stamp a post as announced only once its create is queued ([9c5eaf6](https://github.com/geekitycom/cms/commit/9c5eaf63f2e0a39d3a9c4aa23a18164cc7170360))
* **cms:** stamp a post only while its file still holds the indexed version ([a01a311](https://github.com/geekitycom/cms/commit/a01a31125b1e3f82cb6837fa0ca8615ca12807fb))
* **cms:** tighten relay answers, handle lookups and relay subscription start ([0ff2691](https://github.com/geekitycom/cms/commit/0ff269100a92ee1cc179ef3aa433a1169753e759))
* **cms:** treat a post file moved on disk with its permalink unchanged as an edit ([7f37d5a](https://github.com/geekitycom/cms/commit/7f37d5adac99e4e51b45b5b9e92bc5a9c8ea4aa5))
* **cms:** word the bad follower record error plainly ([68fff13](https://github.com/geekitycom/cms/commit/68fff1324b17013f470adee467c7c4bf3ea7be58))

## [0.52.0](https://github.com/geekitycom/cms/compare/v0.51.0...v0.52.0) (2026-11-11)


### Features

* **cms:** add geekity user password and make account writes durable ([7b7add0](https://github.com/geekitycom/cms/commit/7b7add01206adafa5be361f3e11e27f052bbb09d))


### Bug Fixes

* **cms:** add the first admin only while the users file is empty ([790f1dd](https://github.com/geekitycom/cms/commit/790f1dde980dcf0fe3012f8ac683ee3c50bf83e1))
* **cms:** ask for the current password to change an email address and notify the old one ([fb4fbd8](https://github.com/geekitycom/cms/commit/fb4fbd8090cbcd46545fc78bc731518244a36ec9))
* **cms:** ask for the current password when adding a user ([f0b0e49](https://github.com/geekitycom/cms/commit/f0b0e49773ea2d7779c10db5ef7717e3e31eb25c))
* **cms:** bind sessions, reset links and tokens to a per-user uid ([1c11b37](https://github.com/geekitycom/cms/commit/1c11b376838cd757dbf1ca1250816e805c1f3cec))
* **cms:** bound the length and number of keys the sign-in throttle keeps ([5a97324](https://github.com/geekitycom/cms/commit/5a97324155ecf5841452427a4c9c5663a37afeaa))
* **cms:** cap the session lifetime and keep session expiry within year 9999 ([db9174a](https://github.com/geekitycom/cms/commit/db9174abb69caee4498ef9f591334f55d8b77ca0))
* **cms:** check admin return addresses with one helper that redirects to the parsed path ([154cd05](https://github.com/geekitycom/cms/commit/154cd05ec608dc43673a0a2193735b5ccdec2b6e))
* **cms:** check avatars on save and leave a bad one out of the actor ([0a3df74](https://github.com/geekitycom/cms/commit/0a3df745cca89d4fce565ef39fa09fdc376e0fe3))
* **cms:** check user deletion rules against the users file as it is written ([5585c29](https://github.com/geekitycom/cms/commit/5585c290ff4139bd85b1db96f3ef4fb88a885c8f))
* **cms:** clear only the cache at logout and warn about a localhost base url ([73965c0](https://github.com/geekitycom/cms/commit/73965c0c4e65a8066ae5e3df1dc2702a22b676f6))
* **cms:** compare csrf tokens by byte length ([2cad4b2](https://github.com/geekitycom/cms/commit/2cad4b2aea8d10480e6e29cdc2741e70797c62f4))
* **cms:** count wrong current passwords on the sign-in throttle ([fcc1361](https://github.com/geekitycom/cms/commit/fcc1361d7cb419f91d0e015f47f5bb735c4ea211))
* **cms:** disconnect connected apps when a password is reset or changed ([c92051f](https://github.com/geekitycom/cms/commit/c92051f24a2e940a440f1e931927a51cf2511e36))
* **cms:** end outstanding reset links on a new request or a password or email change ([98d63d1](https://github.com/geekitycom/cms/commit/98d63d1e42f1443a2329b0b660e557fcea99579f))
* **cms:** end sessions and reset links issued before a password change ([d074e5c](https://github.com/geekitycom/cms/commit/d074e5ca8f8a5000f34af723909b205e128fc8c1))
* **cms:** give anonymous sessions a short lifetime and sweep expired ones ([25bb75a](https://github.com/geekitycom/cms/commit/25bb75a270c955be4aca11b056846f365a29d93a))
* **cms:** harden password hashing and the sign-in address key ([0ddf5df](https://github.com/geekitycom/cms/commit/0ddf5df8d1bfe067b8ed829996f7456b9f995b82))
* **cms:** hold profile links and avatars to the link rule wherever a profile is read or written ([b9afab5](https://github.com/geekitycom/cms/commit/b9afab5d6ab2171a7ee6fca8c616eebcb74a527a))
* **cms:** keep stored users file fields a save does not change ([a51d66a](https://github.com/geekitycom/cms/commit/a51d66a5cd5a8a50527bb82ea14d2ff53eaeb059))
* **cms:** limit the size of admin request bodies before the form is parsed ([3193ea8](https://github.com/geekitycom/cms/commit/3193ea858cc9a57802aba0277aba5b651a06b78a))
* **cms:** lock sign-in attempts by name and address and clear counts after a reset ([24e4353](https://github.com/geekitycom/cms/commit/24e4353edb2cab40c783fb4d83f14f35824974e9))
* **cms:** make admin path decisions on the decoded routing path ([681d755](https://github.com/geekitycom/cms/commit/681d7552a020380337eb8d6ddc2df9e0e4a5271e))
* **cms:** mark admin responses cache-control no-store ([f2fd66e](https://github.com/geekitycom/cms/commit/f2fd66e62be5459b53abd2ddaca252a521afa6c2))
* **cms:** read kept data files strictly so only a missing file reads as empty ([4b18a7e](https://github.com/geekitycom/cms/commit/4b18a7e135c6d569212ccc5db98e76265bba350f))
* **cms:** refuse a new username that matches an existing one apart from case or dots ([b7d2982](https://github.com/geekitycom/cms/commit/b7d298284e7d00d0afb3223432e5eb17d8536fa8))
* **cms:** refuse a profile or email save from a form older than the stored value ([350f415](https://github.com/geekitycom/cms/commit/350f415feba7df6ef33849aa6420750ab6287f48))
* **cms:** refuse a users file whose entries repeat an id or username ([f1a20d1](https://github.com/geekitycom/cms/commit/f1a20d111502f2e7a0967e16c9983e6119b0ef03))
* **cms:** serialise file updates across processes with a lock file beside the file ([dc57625](https://github.com/geekitycom/cms/commit/dc57625cc12918828bd6d57f9c18c95f24319529))
* **cms:** show a generated password in the add-user response instead of a session flash ([c656db6](https://github.com/geekitycom/cms/commit/c656db615d16e26986b34cd4f6c96128dbc5ffe6))
* **cms:** spend a password reset link once, before the new password is written ([2dd2ba7](https://github.com/geekitycom/cms/commit/2dd2ba797a5379226d11ce0cdbb6ec4595a61d08))
* **cms:** store a hash of the session id ([f55a2ec](https://github.com/geekitycom/cms/commit/f55a2ec67e283b2c6b0b3acf9501f0e446af7bfd))
* **cms:** tidy profile links, the admin bar, stored actor ids and profile updates ([2322355](https://github.com/geekitycom/cms/commit/2322355d463c4b6a7f941f1eab2b8bd10efe883e))

## [0.51.0](https://github.com/geekitycom/cms/compare/v0.50.1...v0.51.0) (2026-11-01)


### Features

* **cms:** let wiki pages take aliases that redirect to them ([ff049b2](https://github.com/geekitycom/cms/commit/ff049b2a9ae51ced1cfa6e7db3a0dbdbff9380ba))
* **cms:** link unlinked wiki mentions from the wiki editor ([90953c3](https://github.com/geekitycom/cms/commit/90953c3329917c31fde32ce1855809e0621f928a))
* **cms:** name the answered item's feed on source:inReplyTo ([636f07a](https://github.com/geekitycom/cms/commit/636f07ad8e30bbbc4b64eab5caac6b51bf613956))

## [0.50.1](https://github.com/geekitycom/cms/compare/v0.50.0...v0.50.1) (2026-10-31)


### Bug Fixes

* **cms:** answer asset ranges and conditionals as RFC 9110 describes ([8fee789](https://github.com/geekitycom/cms/commit/8fee789f355c824b8cf96c68f8f1eb1f7ef6d4b3))
* **cms:** answer every unrecorded avatar key with the placeholder ([3aa98c3](https://github.com/geekitycom/cms/commit/3aa98c375772205f90dd13f3b19f7afb823afac6))
* **cms:** cap avatar fetches and skip sweep ticks while one runs ([0cddde0](https://github.com/geekitycom/cms/commit/0cddde063f809f60479ed77d822ee7e639417570))
* **cms:** cap the pixels a derived image is decoded from ([63aff93](https://github.com/geekitycom/cms/commit/63aff93db2e78d8fd2be2090960906c676e7b80a))
* **cms:** clamp variant widths to the encoder and remember sources that cannot be derived ([4bc53b5](https://github.com/geekitycom/cms/commit/4bc53b5f2063a13ff35d0eacb34e1ffa7156ef23))
* **cms:** compress no body over 2 MiB and none for a HEAD request ([0696bd3](https://github.com/geekitycom/cms/commit/0696bd34aa1641541f7ca2dfd3ecfafbfef178a8))
* **cms:** connect public fetches to the address the check resolved ([19f2737](https://github.com/geekitycom/cms/commit/19f2737a960758d44bc5324e59d5765fb8a0a431))
* **cms:** derive icons only from the site icon, as one shared set ([13f7109](https://github.com/geekitycom/cms/commit/13f71098725970b15735263ea35245c69597b3ec))
* **cms:** hold the widest jpeg variant to the encoder's 65500 pixels ([468c294](https://github.com/geekitycom/cms/commit/468c294a6e8037ee8d5fae5f7b4ddaeaf1dcf778))
* **cms:** keep avatars written while the sweep runs ([bff7ba4](https://github.com/geekitycom/cms/commit/bff7ba42ed07ce0353e65d6e8e05be5b412d076e))
* **cms:** link site icons only once they have been drawn ([c77a3c7](https://github.com/geekitycom/cms/commit/c77a3c7458bf136cca90eff6549a33169f7a70e7))
* **cms:** mark a derived file immutable only for the bytes it came from ([d86ef43](https://github.com/geekitycom/cms/commit/d86ef43ae91410e971704515a810a4606af90041))
* **cms:** notice a deleted font file behind a memoised stylesheet ([60fe3ad](https://github.com/geekitycom/cms/commit/60fe3ad9875400a9c132a1a4797f3017c8968445))
* **cms:** open asset files when the response body is first read ([4b7876a](https://github.com/geekitycom/cms/commit/4b7876a155aa06ad1537c139c93eff6b9ac3e290))
* **cms:** percent-encode each segment of a variant url ([fd8dd16](https://github.com/geekitycom/cms/commit/fd8dd167b5ddfbd61f3025b31d55d01880e36c3c))
* **cms:** plan the variant set before deriving for an unknown name ([4cf2956](https://github.com/geekitycom/cms/commit/4cf29564d5d9eba968563425b7e2619d7c8294c1))
* **cms:** queue a font fetch again after a failed job ([c2866a9](https://github.com/geekitycom/cms/commit/c2866a993487406606383f9917767ee0df60d721))
* **cms:** read a quoted &gt; inside an img tag as part of the attribute ([ce9ccaa](https://github.com/geekitycom/cms/commit/ce9ccaa04b2ac5a17ca5ef25a1b8d38ce373971f))
* **cms:** read asset request paths once and refuse dot and empty segments ([0fa2ad6](https://github.com/geekitycom/cms/commit/0fa2ad6b5e9e1087bdb72ceaa2b43c43ed63e45e))
* **cms:** serve a static file only when its real path is inside its root ([bf4949b](https://github.com/geekitycom/cms/commit/bf4949b1a0423698e714ff76906944796b98635b))
* **cms:** serve only recorded variant and icon names from the derived route ([7f88eb8](https://github.com/geekitycom/cms/commit/7f88eb8586d922ad0b6bf52cdecac28c025826d2))
* **cms:** serve uploads outside the upload media types as inert files ([33853aa](https://github.com/geekitycom/cms/commit/33853aabf979e2fd2e8ce5c6a152ef4219bf967c))
* **cms:** stop serving derived files once their upload is gone ([2dacbae](https://github.com/geekitycom/cms/commit/2dacbaec49d70e7b2ed9634f2be04fa0a77c9059))
* **cms:** treat ipv6 prefixes that embed an ipv4 address as private ([1d9d792](https://github.com/geekitycom/cms/commit/1d9d79205bc141a774402e4fb497c6cdcb493a33))

## [0.50.0](https://github.com/geekitycom/cms/compare/v0.49.0...v0.50.0) (2026-10-31)


### Features

* **cms:** move resend to its own page, Federation &gt; Resend ([6645d1c](https://github.com/geekitycom/cms/commit/6645d1cb6de54aa85274e3391d93131537749365))
* **cms:** open a review's cover, poster or album art full size in a popover ([8aaccab](https://github.com/geekitycom/cms/commit/8aaccabce010e1ff421f0ce2053aa37236bef1d3))


### Bug Fixes

* **cms:** preview an untitled post without an Untitled heading ([09f1875](https://github.com/geekitycom/cms/commit/09f18753d0efde1bc6dcd09a00bc54cb5c19318a))
* **cms:** show failed deliveries where the dashboard links, with a retry ([a69ec20](https://github.com/geekitycom/cms/commit/a69ec20b881a592dc88a3f0177348855dad18efe))

## [0.49.0](https://github.com/geekitycom/cms/compare/v0.48.1...v0.49.0) (2026-10-31)


### Features

* **cms:** accept the Delete of an account whose key is gone ([9e0b2d1](https://github.com/geekitycom/cms/commit/9e0b2d14d17f196805ccfc4b3a546f4f4005f224))


### Bug Fixes

* **cms:** count a duplicate-delivery answer as delivered ([f68272b](https://github.com/geekitycom/cms/commit/f68272b401d0c8eef017dc909ee91c1e28b2d0f1))
* **cms:** preview each post kind the way a save would write it ([c70a0ba](https://github.com/geekitycom/cms/commit/c70a0baa0d91d810691bbc5282208bf0499ae7bf))
* **cms:** send no inReplyTo for a reply to a page off the fediverse ([db42875](https://github.com/geekitycom/cms/commit/db42875f32aab1dd62fa9155d7e187c3a0a53d6c))
* **cms:** sign the shared inbox's key fetches ([d2180a6](https://github.com/geekitycom/cms/commit/d2180a6f05acb7c7b4026ab933cd4f2812162431))

## [0.48.1](https://github.com/geekitycom/cms/compare/v0.48.0...v0.48.1) (2026-10-30)


### Bug Fixes

* **cms:** federate post content with absolute link and image URLs ([d822452](https://github.com/geekitycom/cms/commit/d822452dbb201ec31e1ad6e4647bc7c2d6ceff0e))

## [0.48.0](https://github.com/geekitycom/cms/compare/v0.47.0...v0.48.0) (2026-10-30)


### ⚠ BREAKING CHANGES

* @geekity/cms, @geekity/md2gemini and the plugin packages now require Node 26 or newer.

### Features

* **cms:** add the admin Wiki screens and MCP wiki tools ([027538e](https://github.com/geekitycom/cms/commit/027538ef880be3ecd79c9e25a47c8261cafab29e))
* **cms:** add the wiki base permalink setting ([d468060](https://github.com/geekitycom/cms/commit/d468060fc86a88db51f9e1e0423472467cc3cfee))
* **cms:** highlight wiki links in the editor and flag missing targets ([7b10c0b](https://github.com/geekitycom/cms/commit/7b10c0b3061b1a71a14b9d3d945d3e26944702c5))
* **cms:** let pluginSettle set how long the plugins folder must stand still ([e2b789d](https://github.com/geekitycom/cms/commit/e2b789deb869a5e9a2b835ccca1e61e1f6cc7cbe))
* **cms:** offer signed-in writers a create button on a missing wiki page ([2ba253d](https://github.com/geekitycom/cms/commit/2ba253d43ba0917f499aec4ec98bbbfa50aaff96))
* **cms:** render [[wiki links]] in posts, pages and wiki pages ([18f4895](https://github.com/geekitycom/cms/commit/18f489513e9e704905e4189c0628ad23eb83d81e))
* **cms:** report the port Gemini is listening on now ([183320e](https://github.com/geekitycom/cms/commit/183320ee3a5b853c3a0dbd7931579bb91716c873))
* **cms:** serve the wiki index at the wiki base ([e1aa0aa](https://github.com/geekitycom/cms/commit/e1aa0aa0d2dff1fd264555ff2d0255819c622684))
* **cms:** serve wiki pages under the wiki base ([0516637](https://github.com/geekitycom/cms/commit/0516637574b230245dafb7f8ab5dddefc8df0694))


### Bug Fixes

* **cms:** call a wiki page a wiki page in the editor's restore offer ([a656a94](https://github.com/geekitycom/cms/commit/a656a940de98e3deeec9d983490edfd67fb275a3))
* **cms:** depend on whatever md2gemini the workspace holds ([0718ffc](https://github.com/geekitycom/cms/commit/0718ffc013e9663644031dafc216c5c4a86fe96b))
* **cms:** print the serving line once the supervisor takes the worker on ([a050868](https://github.com/geekitycom/cms/commit/a0508687efd93f49b7270dc2a777e0aa7889cecf))


### Performance Improvements

* **cms:** apply every pending migration in one transaction ([87b16b0](https://github.com/geekitycom/cms/commit/87b16b0f6bd18a566c086f5b52cd283e269f3dc0))
* **cms:** hash the unknown-user dummy password on first use, not at import ([cfeafa4](https://github.com/geekitycom/cms/commit/cfeafa4b2495ec35dfcf1512bec46b7bd0b151c5))
* **cms:** sign the test admin in with a minimum-cost argon2 hash ([266f67a](https://github.com/geekitycom/cms/commit/266f67ae64ae0b5a0d38a4122469b615df074100))


### Build System

* require Node 26, the active LTS, and drop Node 24 ([7a7f2d8](https://github.com/geekitycom/cms/commit/7a7f2d8b8d88b2071033418218c4982224d6cc58))

## [0.47.0](https://github.com/geekitycom/cms/compare/v0.46.0...v0.47.0) (2026-10-29)


### Features

* **cms:** let a theme write a Markdown and Gemini template per layout ([c2375a2](https://github.com/geekitycom/cms/commit/c2375a2050c55ce621a9f69be1bcd7078593563c))
* **cms:** render a user's bio as Markdown in every format ([67c9c97](https://github.com/geekitycom/cms/commit/67c9c97f613d10ecba68b1b70da252315765ef10))


### Bug Fixes

* **cms:** say the starter privacy page's scripts include hCaptcha when it is on ([f586245](https://github.com/geekitycom/cms/commit/f586245e1073395af9fd0298864a682a5abbc988))

## [0.46.0](https://github.com/geekitycom/cms/compare/v0.45.0...v0.46.0) (2026-10-28)


### Features

* **cms:** draw the hCaptcha widget on the contact and comment forms in the default theme ([a962eae](https://github.com/geekitycom/cms/commit/a962eaea03c753f6ca248115332d9743d65e4005))
* **cms:** store and check an hCaptcha site key and secret on Settings &gt; Discussion ([6cdd6d3](https://github.com/geekitycom/cms/commit/6cdd6d3b05e88d3801e27959ad094a0746f63606))
* **cms:** tell visitors and site owners what hCaptcha sees and which origins it needs ([85764a8](https://github.com/geekitycom/cms/commit/85764a80c8142f2b1721a56b9a2697100bd60127))
* **cms:** verify an hCaptcha token on the contact and comment forms behind a form challenge seam ([379feeb](https://github.com/geekitycom/cms/commit/379feeb0108ca4869c436314af4c48e5dca7264f))


### Bug Fixes

* **cms:** keep only the title of an HTML page in a delivery error ([df26ebb](https://github.com/geekitycom/cms/commit/df26ebb6cc3c271615d031fb42e1d2f9239bb3dd))
* **cms:** read deliveries the queue no longer holds as unknown ([8964d5d](https://github.com/geekitycom/cms/commit/8964d5d5f78ed3b5d72c441d562facb3913b0810))

## [0.45.0](https://github.com/geekitycom/cms/compare/v0.44.0...v0.45.0) (2026-10-26)


### Features

* **cms:** register oauth clients dynamically for claude.ai connectors ([da74ea3](https://github.com/geekitycom/cms/commit/da74ea35addce7cd9e4ba5e6f28541a2be6ef259))


### Bug Fixes

* **cms:** stop background sweeps when a reload drains, and cap each service's wait ([cbafee6](https://github.com/geekitycom/cms/commit/cbafee6e136a6aab54ce4526ce27dd64fc8869a8))

## [0.44.0](https://github.com/geekitycom/cms/compare/v0.43.0...v0.44.0) (2026-10-25)


### Features

* **cms:** add a remote lookup MCP tool that fetches fediverse objects as the site ([8f9cffd](https://github.com/geekitycom/cms/commit/8f9cffd28af5485eaf381e79f6b4e8553b30d7f6))
* **cms:** add MCP authoring tools to draft, read, update and publish posts and upload media ([13d395c](https://github.com/geekitycom/cms/commit/13d395c1d6b8e91490ef9078daa64d5b50a2b5f2))
* **cms:** add MCP repair tools to resend posts, retry failed deliveries and refresh remote actors ([780a4c6](https://github.com/geekitycom/cms/commit/780a4c60939d879c8d4c13dce9ed629104293f0b))
* **cms:** add read-only MCP tools for debugging federation ([884153e](https://github.com/geekitycom/cms/commit/884153ee64a37e7ab7cc0817f3c7f48d44cda9e2))
* **cms:** choose Micropub or MCP for a token created on the connected apps screen ([8ccf55a](https://github.com/geekitycom/cms/commit/8ccf55a08ccf1e8a764b1f157c90f2cd7810dcf7))
* **cms:** let plugins offer MCP tools through host.tool ([5f354d7](https://github.com/geekitycom/cms/commit/5f354d73a320e4b962c60d05fe376686783367d0))
* **cms:** record every MCP tool call and limit calls per token ([14760cf](https://github.com/geekitycom/cms/commit/14760cf169594225c2fe9c7ec31c8c8dd9e54c32))
* **cms:** serve an MCP endpoint behind IndieAuth tokens, with discovery ([2d1d1a5](https://github.com/geekitycom/cms/commit/2d1d1a5b6097c269c27bc20e2866d589970a6eb5))


### Bug Fixes

* **cms:** cap the mcp request body before parsing it ([0a75a63](https://github.com/geekitycom/cms/commit/0a75a63f95c80bfeba75b6e25090ab790577a00f))
* **cms:** retry a failed create as a create, not an update ([cbdd65e](https://github.com/geekitycom/cms/commit/cbdd65e9d3bc9141007bd2baada865665432d4d8))

## [0.43.0](https://github.com/geekitycom/cms/compare/v0.42.2...v0.43.0) (2026-10-24)


### Features

* **cms:** nest list items with tab and shift-tab in the editor ([d538425](https://github.com/geekitycom/cms/commit/d53842528a546900d448957aaa0947c8378cc473))


### Bug Fixes

* **cms:** keep a failed outcome write from re-sending a delivery ([c967aee](https://github.com/geekitycom/cms/commit/c967aee76952478844596b7d4aa91077af023cb5))
* **cms:** name a delivery the queue will try again as retrying ([11fab44](https://github.com/geekitycom/cms/commit/11fab444886d45e1cb6c125d9c2be838f1412ea3))
* **cms:** record relay follow and undo as deliveries ([6b642e8](https://github.com/geekitycom/cms/commit/6b642e873800c73abf6bb233ec3900a34505ba8a))
* **cms:** settle queued deliveries from the outbox worker ([2b70769](https://github.com/geekitycom/cms/commit/2b707692b16aab120dd5ca8f58b8cedd65cbe6d9))

## [0.42.2](https://github.com/geekitycom/cms/compare/v0.42.1...v0.42.2) (2026-10-24)


### Bug Fixes

* **cms:** require md2gemini 0.1.2 so nested bullets render as list items ([0d7444c](https://github.com/geekitycom/cms/commit/0d7444cb3880cab9e3cc684c50a9d473109e30c8))

## [0.42.1](https://github.com/geekitycom/cms/compare/v0.42.0...v0.42.1) (2026-10-24)


### Bug Fixes

* **cms:** serve the actor when accept lists application/json beside activity+json ([891e74f](https://github.com/geekitycom/cms/commit/891e74f80bb26dda57ae6f4d5180ccddc478a07f))

## [0.42.0](https://github.com/geekitycom/cms/compare/v0.41.0...v0.42.0) (2026-10-23)


### Features

* **cms:** credit the words each user writes to a per-user daily ledger ([4bcfcba](https://github.com/geekitycom/cms/commit/4bcfcbaff11aea0a515473a5d94bbd3d55892d55))
* **cms:** keep a long-lived self-signed certificate for gemini ([623f3af](https://github.com/geekitycom/cms/commit/623f3af88e7ddbd04d3de9245b39b7daa2b11631))
* **cms:** let each user set a writing goal and streak rule ([e22d48d](https://github.com/geekitycom/cms/commit/e22d48d3874150fec0e810b753065cc514e82b7a))
* **cms:** let themes write gemini templates ([a16e1d6](https://github.com/geekitycom/cms/commit/a16e1d6f42caf88e5b53ca0a78a226b50e63b22b))
* **cms:** read proxy headers on the gemini listener and advertise the capsule ([8c56ebf](https://github.com/geekitycom/cms/commit/8c56ebf945efff18c5b37ae904b7b98253d5ce45))
* **cms:** serve every page as gemtext at its .gmi url ([c790179](https://github.com/geekitycom/cms/commit/c79017922a05650a9da20baf5e147c66d7f9ce2b))
* **cms:** serve the site over gemini:// ([4043b4c](https://github.com/geekitycom/cms/commit/4043b4c9f007efa0619488d09358da9743f8cfa6))
* **cms:** share word counting and added-word diff for markdown bodies ([1f4f316](https://github.com/geekitycom/cms/commit/1f4f316091f11dab702281928f3fd751e864dd41))
* **cms:** show the word count and words written today in the editor ([3f71460](https://github.com/geekitycom/cms/commit/3f7146005e5de32893cec1fc027d9720792b009d))
* **cms:** show writing goal progress on the dashboard ([2434703](https://github.com/geekitycom/cms/commit/24347038a7b3949d388a343c8e83a328be43488d))
* **md2gemini:** convert markdown to gemtext ([c81460b](https://github.com/geekitycom/cms/commit/c81460b02e6df4bd2f6b1d1c2d359a2508c343bb))


### Bug Fixes

* **cms:** accept a gemini proxy header only from a loopback or private peer ([d0c969f](https://github.com/geekitycom/cms/commit/d0c969fbc56edb8e36a6a419b0c4f137bb6fb4f6))

## [0.41.0](https://github.com/geekitycom/cms/compare/v0.40.0...v0.41.0) (2026-10-23)


### Features

* **cms:** add a distraction-free writing mode to the editor ([88d7fdf](https://github.com/geekitycom/cms/commit/88d7fdf02e47aa1b525e2f8c37c705a8b962fed3))
* **cms:** add an Appearance &gt; Look page to choose the colour scheme and mode ([23990c3](https://github.com/geekitycom/cms/commit/23990c37ffd5591cb0850d3d27a8a07f3faa5e5c))
* **cms:** autosave the editor as the writer types, keeping a browser copy while offline ([5fb4cdb](https://github.com/geekitycom/cms/commit/5fb4cdb246929df1610a192ccd691db6321464bb))
* **cms:** download a chosen Google Fonts family into data/fonts and serve it from the site ([a0a09bd](https://github.com/geekitycom/cms/commit/a0a09bd592bef1c82656316901f6004a1307c33d))
* **cms:** keep a per-user autosave copy of an editor form under data/autosave ([d387538](https://github.com/geekitycom/cms/commit/d3875384abdadd9f55c499472e9d1142c9fc2877))
* **cms:** lay the dashboard out in two columns that stack independently ([34cfbc3](https://github.com/geekitycom/cms/commit/34cfbc3afa1685c3d11eb03c30a84c9d24370b51))
* **cms:** let a theme declare colour schemes and ship six in the default theme ([47e7be3](https://github.com/geekitycom/cms/commit/47e7be3fdd5d17f543543c4a5280adc8ded59d14))
* **cms:** let a theme declare font roles and read headings and body through them ([336d8b3](https://github.com/geekitycom/cms/commit/336d8b3915c5d235f7453d304235a3f24c1c08c9))
* **cms:** let the site choose a colour scheme and mode for every page ([f306391](https://github.com/geekitycom/cms/commit/f306391ff8c5c6854f31054f6443bff195a429e2))
* **cms:** let the site choose heading and body Google Fonts on Appearance &gt; Look ([ef8833d](https://github.com/geekitycom/cms/commit/ef8833d788141c8c8c52cae8b745ce5432c96142))
* **cms:** offer unsaved changes back when the editor opens and list them under Unsaved ([bfdb222](https://github.com/geekitycom/cms/commit/bfdb22249a0f50612416a906c3749b89f0e0737c))
* **cms:** show the site icon before the title in the header ([5759a3c](https://github.com/geekitycom/cms/commit/5759a3cef68a158c7f854cf7975c98d144e17913))


### Bug Fixes

* **cms:** decide a restored copy's conflict from the file on disk, as a save does ([562d17d](https://github.com/geekitycom/cms/commit/562d17dfb91d63a560796c5a1adb914b617f1b36))
* **cms:** drop the article before the job title in the bio ([6a4e719](https://github.com/geekitycom/cms/commit/6a4e719bbee6b7cc19f23f166a19925bc5beef0d))
* **cms:** name the CMS Geekity CMS in the footer, feeds and CLI ([abf736c](https://github.com/geekitycom/cms/commit/abf736c9d643cc31d6f29cd5f3d451aa1bf9cfd8))
* **cms:** put the contact form above the bio on a page ([1355e83](https://github.com/geekitycom/cms/commit/1355e831490da5593ee97bf26d375c4ee79fcd9f))
* **cms:** take the web manifest colours from the chosen colour scheme ([988a822](https://github.com/geekitycom/cms/commit/988a822c289da3c83926ffa0329c04c401497b65))

## [0.40.0](https://github.com/geekitycom/cms/compare/v0.39.0...v0.40.0) (2026-10-22)


### Features

* **cms:** answer a markdown request for a 404, 410, 500 or 503 page in markdown ([889cf19](https://github.com/geekitycom/cms/commit/889cf1964c75e66e7e66af3fda22ac92c7dc00ab))
* **cms:** draw the built-in dashboard cards half width ([12b9c95](https://github.com/geekitycom/cms/commit/12b9c9529413c36ff0c159e61002d5aee35b1e1e))
* **cms:** drop the posts-per-month chart from posting activity ([2805775](https://github.com/geekitycom/cms/commit/2805775c2482a4544042df7d0dc5b2a8e148e04c))
* **cms:** give search results and comment pages a markdown representation ([c9d94c9](https://github.com/geekitycom/cms/commit/c9d94c9a452b68a1d8e0d41af82d61c74b804607))
* **cms:** link a page's tags, categories, neighbours, backlinks and feeds in its markdown ([159d9e7](https://github.com/geekitycom/cms/commit/159d9e78c90cc85098910520a135f59704d082c9))
* **cms:** say what kind of post a post is in its markdown ([7169f75](https://github.com/geekitycom/cms/commit/7169f754b628fdd8c12a4988748826c55d29c079))
* **cms:** write a post's conversation and its forms in its markdown ([a8791f0](https://github.com/geekitycom/cms/commit/a8791f0c669185d48cca6f548ede12d9147c0e5d))
* **cms:** write a post's photos and recording in its markdown ([3c339f6](https://github.com/geekitycom/cms/commit/3c339f68cfc515a26b9690b526e561a4d5870f9d))


### Bug Fixes

* **cms:** print the posts page's own words in its markdown ([3d807fa](https://github.com/geekitycom/cms/commit/3d807fa70780159dcecf13002b1fdcebf39db5d2))

## [0.39.0](https://github.com/geekitycom/cms/compare/v0.38.0...v0.39.0) (2026-10-21)


### Features

* **cms:** let each user arrange their dashboard cards ([6172377](https://github.com/geekitycom/cms/commit/6172377089366b6b21d87484f3ba46a91c523d2e))
* **cms:** list an archive page's posts in its markdown ([adc86a6](https://github.com/geekitycom/cms/commit/adc86a6b9ee568ac3d0777f8f7be83151473f627))

## [0.38.0](https://github.com/geekitycom/cms/compare/v0.37.0...v0.38.0) (2026-10-21)


### Features

* **cms:** give add plugin its own page under plugins ([8b20900](https://github.com/geekitycom/cms/commit/8b209000c50e31293521f01f291897cd0ee8b359))


### Bug Fixes

* **cms:** space admin card actions from the last field ([b04313f](https://github.com/geekitycom/cms/commit/b04313f8fc7e3cfa2d4ff841a08da03019b35c13))
* **cms:** version admin asset URLs so an upgrade loads fresh CSS and JS ([8247ea1](https://github.com/geekitycom/cms/commit/8247ea1aabf609ddda8ba896bfa4133a2a31f853))

## [0.37.0](https://github.com/geekitycom/cms/compare/v0.36.1...v0.37.0) (2026-10-21)


### Features

* **cms:** chart fediverse likes, boosts and replies per day on the dashboard ([022e966](https://github.com/geekitycom/cms/commit/022e9667cf692b11eafbd58997ac3379c86f96b2))
* **cms:** chart posting activity over the year on the dashboard ([2235dde](https://github.com/geekitycom/cms/commit/2235ddec9e22e7a085a0f1fe0a3c0a9523ce732b))
* **cms:** draw stats, time series, ranked lists and calendars as server-rendered blocks ([68e40cb](https://github.com/geekitycom/cms/commit/68e40cb2dfd2792bc94cd8c8d8b579725761cb6b))
* **cms:** drop the recent posts card from the dashboard ([f1a970e](https://github.com/geekitycom/cms/commit/f1a970e616df6a7896b068042feaa22ab4647dd8))
* **cms:** fill the media library with alt text a post gives an upload ([ddf1966](https://github.com/geekitycom/cms/commit/ddf19669c1768c6d4b77f1f4e51fae4f1042e976))
* **cms:** format a dashboard stat as a percent or a duration ([89b9ead](https://github.com/geekitycom/cms/commit/89b9eadc3c5b8fa499a581e5699936a42fdcbbf4))
* **cms:** format the values of a ranked list ([919e09d](https://github.com/geekitycom/cms/commit/919e09d5188b1f214f5906d75c4814fd5986ca65))
* **cms:** hand dashboard widgets a signal that aborts at the time limit ([e52df21](https://github.com/geekitycom/cms/commit/e52df21dab28a19ec488c24f9853306f3b6060fa))
* **cms:** let host.fetch post a JSON body ([c6ace8e](https://github.com/geekitycom/cms/commit/c6ace8e3c092f25a02846bf6ad00c9f0f880d078))
* **cms:** let plugins add script, link and meta tags to every public page ([c908d13](https://github.com/geekitycom/cms/commit/c908d13328d60b46841f09af4d5776ebb1bab0ba))
* **cms:** let plugins and the core add widgets to the dashboard ([d3947f5](https://github.com/geekitycom/cms/commit/d3947f56de508adb2c52f6486eae4ddb5d10258e))
* **cms:** let plugins list the posts published since a time ([07f987f](https://github.com/geekitycom/cms/commit/07f987f601b0e6556c25c8a1f8695bda5ffafaa8))
* **cms:** let plugins look up the post at a path ([7d626f9](https://github.com/geekitycom/cms/commit/7d626f9e0ba918c5ed4726c0f1e25f5c6ed49e5f))
* **cms:** list recent interactions on the dashboard ([6fdc560](https://github.com/geekitycom/cms/commit/6fdc560685e538f24519c8eaaf26b337d250b85d))
* **cms:** list scheduled posts on the dashboard ([5571731](https://github.com/geekitycom/cms/commit/5571731938870cc6cd0db1ad6c82908d8ce993c0))
* **cms:** rank posts by engagement on the dashboard and offer per-post totals to plugins ([3b37422](https://github.com/geekitycom/cms/commit/3b374221a180841965b00cbb6b988849d58fb211))
* **cms:** record follower changes and chart followers on the dashboard ([c707988](https://github.com/geekitycom/cms/commit/c7079886806383db1616ef18354d1d8ab4398fcb))
* **cms:** tell plugin page tags whether the reader is signed in and the site is in dev mode ([729c265](https://github.com/geekitycom/cms/commit/729c2653fd2fe1c1a4113c297815b95df26cac02))
* **cms:** warn on the dashboard when jobs, deliveries or webmentions fail ([a3c9e04](https://github.com/geekitycom/cms/commit/a3c9e041fad8c57274d51cdacd18ed9899aa4bcc))
* **plugin-umami:** add the umami tracker to every public page ([1ce8dd6](https://github.com/geekitycom/cms/commit/1ce8dd677f4db5410d4633c177f17ae893745a1b))


### Bug Fixes

* **cms:** fit the calendar block to its card and open it on the newest weeks ([abf4cf2](https://github.com/geekitycom/cms/commit/abf4cf2f803e5d9058a33c0dc9930be393060cff))
* **cms:** keep a plugin's credentials off a cross-origin redirect ([3e62d4c](https://github.com/geekitycom/cms/commit/3e62d4c7d4006c7a26853e3437b73270a39894b1))
* **cms:** let stats blocks wrap on narrow cards instead of scrolling sideways ([3166264](https://github.com/geekitycom/cms/commit/316626443bdc435c760e7e3bf32017a83526ae09))
* **cms:** summarise a photo-only post by its alt text in the feeds ([6d7856e](https://github.com/geekitycom/cms/commit/6d7856e781c40a97fb317966575bb7bae5b51a7f))

## [0.36.1](https://github.com/geekitycom/cms/compare/v0.36.0...v0.36.1) (2026-10-20)


### Bug Fixes

* **cms:** name the repository so npm can verify provenance ([7a2eedc](https://github.com/geekitycom/cms/commit/7a2eedcc0fe56fd187fa9a95b0cf2e496e39aaed))

## [0.36.0](https://github.com/geekitycom/cms/compare/v0.35.0...v0.36.0) (2026-10-20)


### Features

* **cms:** let an upload ask to be refused unless it is an image ([3c480aa](https://github.com/geekitycom/cms/commit/3c480aa0edaf9a9d2aa742b1105b7806b9eb583a))
* **cms:** upload by button or drop wherever the admin asks for a file ([1c110ce](https://github.com/geekitycom/cms/commit/1c110ce9a8bc8491cb4cf33c3af585e504ca813c))


### Bug Fixes

* **cms:** count front matter, settings and profiles as uses of an upload ([5d31369](https://github.com/geekitycom/cms/commit/5d31369b999ba2d1fc042220ba0b257a0085dda9))
* **cms:** refresh a running job's status box until the job ends ([5c363b2](https://github.com/geekitycom/cms/commit/5c363b29765e4cb3448a65400c0bb8addd3cf407))

## [0.35.0](https://github.com/geekitycom/cms/compare/v0.34.0...v0.35.0) (2026-10-20)


### ⚠ BREAKING CHANGES

* **cms:** read-of and read-status are no longer understood. There is no read post type, editor section, read line or q=config entry, and the template context loses read and excerpt (listings use summary).
* **plugin-post-summary:** offersDescription is no longer exported.

### Features

* **cms:** add review posts with an item and a rating ([89a7606](https://github.com/geekitycom/cms/commit/89a76063a130efdfea66a088c1e6896795303d4a))
* **cms:** find a review item by searching its title ([f612a98](https://github.com/geekitycom/cms/commit/f612a98eee03ed1063bacd233d54fb90d244099c))
* **cms:** log inbox deliveries refused for their signature ([21b2ce9](https://github.com/geekitycom/cms/commit/21b2ce99e1a0cb7c5a0b11fbc13d5b0149a4f839))
* **cms:** look up a review item from its ISBN, DOI or link ([29652f4](https://github.com/geekitycom/cms/commit/29652f4e07aedb75a34b9705c26fdffae413095a))
* **cms:** remove read posts ([e4de744](https://github.com/geekitycom/cms/commit/e4de74401ec3459f3a58246b70dde692921c7a50))
* **cms:** show the media library as a grid with a details screen per file ([cef1eba](https://github.com/geekitycom/cms/commit/cef1ebaba946203271a1419ce1723467367ce150))
* **cms:** start a post by choosing its kind and show only that kind's fields ([eae19d6](https://github.com/geekitycom/cms/commit/eae19d6266199b2f29afa682af3d0d50f2ede9d7))
* **plugin-post-summary:** offer suggest description on every post type ([8ebf586](https://github.com/geekitycom/cms/commit/8ebf5863983940e8d35a2c8d34894ea87eadd7fe))


### Bug Fixes

* **cms:** show follower avatars in the admin through the avatar cache ([6ff9dcd](https://github.com/geekitycom/cms/commit/6ff9dcdfa9217fc5d950184ce9f73f885707ea3b))

## [0.34.0](https://github.com/geekitycom/cms/compare/v0.33.0...v0.34.0) (2026-10-19)


### Features

* **cms:** let a plugin remove a comment by id ([2ec5f76](https://github.com/geekitycom/cms/commit/2ec5f76594668800f6d0e6740b4a85e82edfb778))

## [0.33.0](https://github.com/geekitycom/cms/compare/v0.32.1...v0.33.0) (2026-10-18)


### Features

* **cms:** add @geekity/cms/config so a site config loads without the whole CMS ([b61a063](https://github.com/geekitycom/cms/commit/b61a063a29a80dd51be7c5230c3df49f73aa582c))
* **cms:** attach a read post's uploaded cover when it federates ([9aafc74](https://github.com/geekitycom/cms/commit/9aafc7445156e9db7a965dc763e4b5c7f6dcf8ca))


### Bug Fixes

* **cms:** even the gaps around a short breadcrumb link ([bcc2dca](https://github.com/geekitycom/cms/commit/bcc2dcad43e9c19232800903e38da4b337ab86d7))
* **cms:** keep watching a content file the CMS has replaced on Linux ([29e32c2](https://github.com/geekitycom/cms/commit/29e32c2fe85cd32f50d52f2fe08e6cd47087ae8f))
* **cms:** report a config whose imports fail instead of ignoring it ([503e483](https://github.com/geekitycom/cms/commit/503e483c650bfb7827371eef653f8d28a4ce78c8))
* **cms:** report files in a new directory and watch existing ones before start ([c157715](https://github.com/geekitycom/cms/commit/c1577154e3a1480e2da9163969f930151b1f8648))


### Performance Improvements

* **cms:** start the geekity command without loading the whole CMS ([ccfe4ad](https://github.com/geekitycom/cms/commit/ccfe4adea1f628f97cc0fe3dcb7eb8ff5d0db16c))

## [0.32.1](https://github.com/geekitycom/cms/compare/v0.32.0...v0.32.1) (2026-10-15)


### Bug Fixes

* **cms:** federate a returning post under an object id it never deleted ([2302840](https://github.com/geekitycom/cms/commit/2302840921a3676f4261cb3fe600f82d5656e4bf))
* **cms:** list a titled read post's read line under its headline, as its page does ([ae223ce](https://github.com/geekitycom/cms/commit/ae223cea6cb7e513518d74d7ed95ba33f51c672b))
* **cms:** open a titled read post's Note with its title, as its page does ([bc9cd78](https://github.com/geekitycom/cms/commit/bc9cd78375152633a7f7d046906c03e141786d72))
* **cms:** use a post's current object id everywhere and backfill earlier deletes ([f1856c3](https://github.com/geekitycom/cms/commit/f1856c30adc708a62a169a96b2622c067bd23a3d))

## [0.32.0](https://github.com/geekitycom/cms/compare/v0.31.0...v0.32.0) (2026-10-15)


### ⚠ BREAKING CHANGES

* **cms:** a plugin names every file it keeps through host.data in a `data` field on its definition (kept, rebuildable or credential). host.data.read and update throw on an undeclared file, and PluginDataFolder.path is removed. The testing helper pluginDataFolder takes the plugin instead of its name.
* **cms:** PluginFederationContext.outbox(username) and .followers(username) return Promise<PluginCollection<…> | undefined>; await them before reading totalItems, firstCursor, lastCursor or a page.
* **cms:** settings.current() returns a Promise and HOST_API_VERSION is 2. Plugin settings move from site.json to data/plugins/<name>/ at boot.
* **cms:** host.siteInfo() returns a Promise. SiteSettings keys are snake_case and the three license fields are one license value; readSiteSettings is removed, read cms.settings.values(SITE) instead. ConversationReader methods take the site settings. RelayService.sync, FeedNotifier.feedsFor, IndexNowNotifier.urlsFor and MailService.from return promises. A site that builds its own CMS passes await settleConfig(config) to createCms.
* **cms:** MailService.configured() and providerName() return promises, and CommentNotifier gains settled().

### Features

* **cms:** a census test fails on any data file a site writes without a declaration ([1d853c2](https://github.com/geekitycom/cms/commit/1d853c21ab315b7a39f7c6264524e8e113d48dfd))
* **cms:** choose on Settings &gt; Discussion which document types take comments by default ([e84e774](https://github.com/geekitycom/cms/commit/e84e7742ca83ea736d829b06cb08ff12f063404d))
* **cms:** geekity export writes a tar.gz of the kept files with a manifest ([e992983](https://github.com/geekitycom/cms/commit/e992983afd73b6016871e957ff31755735c0acea))
* **cms:** geekity import restores an export and installs its plugins from npm ([3f158c3](https://github.com/geekitycom/cms/commit/3f158c3b018744282d8642423f58124bd6efea39))
* **cms:** give a read citation an optional book cover ([df8f1f1](https://github.com/geekitycom/cms/commit/df8f1f1a5d5fff8ebbcc0466844cb1156b3a2bdc))
* **cms:** keep federation messages in a SQLite queue under data/ ([2872231](https://github.com/geekitycom/cms/commit/2872231d69a353eda935eccf58c50a20df5debcf))
* **cms:** keep plugin settings in data/plugins/&lt;name&gt; on the settings registry ([f046118](https://github.com/geekitycom/cms/commit/f046118bf30e929e65e1da4a6d0e8f42c60dbcc0))
* **cms:** list, get and set plugin settings from geekity settings ([4a7cb23](https://github.com/geekitycom/cms/commit/4a7cb231fd4fbd309204c7642b890dfee465783f))
* **cms:** mail and Akismet credentials move onto the settings registry ([e2341f0](https://github.com/geekitycom/cms/commit/e2341f0178eca017920ee35ac77ba763ecadf1ce))
* **cms:** plugins declare their data files, and an undeclared file is refused ([91319f1](https://github.com/geekitycom/cms/commit/91319f1c3a44487f93fceff23e057918dc9a942b))
* **cms:** return promises from the plugin federation outbox and followers ([02eeafc](https://github.com/geekitycom/cms/commit/02eeafcba58e588854375d244c1c6827342f417f))
* **cms:** run admin jobs on an in-process queue with records in data/ ([9c26bab](https://github.com/geekitycom/cms/commit/9c26bab115362bd079cf42f254b54c188e704bd6))
* **cms:** run resends as a queued job from the federation screen ([88abd04](https://github.com/geekitycom/cms/commit/88abd04cc190edca2cc07d5db30f853c35f17655))
* **cms:** run strip-metadata as a queued job from the media screen ([68a1246](https://github.com/geekitycom/cms/commit/68a12465b6e71849683d02dc777d40c2b1d8ae68))
* **cms:** settings registry with maintenance and dev mode switches ([7a16fce](https://github.com/geekitycom/cms/commit/7a16fce05475e636b24f286adfcca494e5a99a59))
* **cms:** the site settings move onto the settings registry ([5e8ac71](https://github.com/geekitycom/cms/commit/5e8ac7176280735303d542b6edc329d60d4ad927))
* **cms:** tools &gt; export runs a site export as a job and offers the download ([cfc37b7](https://github.com/geekitycom/cms/commit/cfc37b7bc1e92ed0e3846e1cb3818033fef01260))


### Bug Fixes

* **cms:** answer 404 for a variant of an upload that is not an image ([2e67287](https://github.com/geekitycom/cms/commit/2e67287105a23c284b16b083a7be5f9206e4eb3b))
* **cms:** close the gaps the review found in site export and import ([b20c83b](https://github.com/geekitycom/cms/commit/b20c83b83717c2f7967d5055174e985b8224a175))
* **cms:** escape admin field labels and hints unless the caller marks them safe ([caa8be3](https://github.com/geekitycom/cms/commit/caa8be37bd34cbfdfb5cd4bb79c9805ae49acc8e))
* **cms:** give newestPosts entries an excerpt in the Eleventy example config ([1c53e16](https://github.com/geekitycom/cms/commit/1c53e16359fa48b9eac941d595a494cb0b713c8c))
* **cms:** leave a job a live process is running alone at start-up recovery ([41230d1](https://github.com/geekitycom/cms/commit/41230d1bccdb5ef7c161dcbd4724177fdd3b94de))
* **cms:** leave the export's own job and lost+found out of a site move ([7033ff0](https://github.com/geekitycom/cms/commit/7033ff071fd0722aa880b3cbc498c1b9370c05e1))
* **cms:** let a missing upload fall through to declared redirects ([8e7480a](https://github.com/geekitycom/cms/commit/8e7480aae3fe74c23314fb549169877e3cc8c26d))
* **cms:** list a titled read post by its headline and words, with the read line after them ([312c524](https://github.com/geekitycom/cms/commit/312c52424aaf1f9d00114c9306a8e6076973ba36))
* **cms:** migrate plugin settings before a plugin command and keep env secrets untrimmed ([8691bdd](https://github.com/geekitycom/cms/commit/8691bdd27292b62154c23c2bcbdf1c3cf4af464a))
* **cms:** mint the indexnow key at boot and warn when a term redirect is not saved ([57d46c3](https://github.com/geekitycom/cms/commit/57d46c34b07ae3f2d06caf52815a726e5e648aac))
* **cms:** name every file under content/ an export could not carry ([e716415](https://github.com/geekitycom/cms/commit/e7164157f0fae92ea5064e6ddf081870405bf2bf))
* **cms:** refuse a job command while the same job is active ([960167c](https://github.com/geekitycom/cms/commit/960167cb8ebc91c1c960884bcfbc93282c8deed5))
* **cms:** remove temp files a cut-off metadata sweep left in uploads ([d51d9ca](https://github.com/geekitycom/cms/commit/d51d9ca25358769af17cc8f90e7d9b415e8f805a))
* **cms:** run a job a dead or discarded worker left behind without a restart ([0148218](https://github.com/geekitycom/cms/commit/0148218b4d6b3cbdf442e0fcbeceab054dd23282))
* **cms:** say a web address where the editor accepts http and https ([d0b4482](https://github.com/geekitycom/cms/commit/d0b448298313c15ae70e345d100190efbf0539a5))
* **cms:** serve uploads with the type of their kind, so a PDF is application/pdf ([6b01f82](https://github.com/geekitycom/cms/commit/6b01f82c7e63d5c39ba1ccdddfcc20acfd1ba2ba))
* **cms:** stage an import inside content/ and data/ so it works on mount points ([0f50930](https://github.com/geekitycom/cms/commit/0f5093001e91bfcf859cd010338230348f8dd514))
* **cms:** wait for and stop a federation queue passed through config ([ca575fc](https://github.com/geekitycom/cms/commit/ca575fc705bf0bcfc49de199623d92fb625a644c))

## [0.31.0](https://github.com/geekitycom/cms/compare/v0.30.0...v0.31.0) (2026-10-12)


### ⚠ BREAKING CHANGES

* **cms:** openAdminStore, intakeComment, addComment, updateComment, deleteComment, pluginSite, pluginDataFolder and documentContent, and the types OpenAdminStoreOptions, IntakeCommentOptions, CommentIntakeOutcome, CommentOrigin, ProposedComment and NewComment, are no longer exported from @geekity/cms. Tests that build a host import them from the new test-only entry @geekity/cms/testing.
* **cms:** @geekity/cms now exports only the names listed in docs/public-api.md; 1,002 internal exports are gone. A site that imported a removed name should use the documented API (for example the services on the Cms object, or @geekity/cms/plugin for definePlugin and HOST_API_VERSION), or copy the helper into its own code.
* **cms:** AdminStore drops legacySettings, legacyActorKeys, legacyUsers and dropLegacyTable, and the migrate*ToFile(s) functions take (db, dir).
* **cms:** formFor takes the document kind as its first argument.
* **cms:** POST_KIND and PAGE_KIND no longer carry section, basePath or plural; those moved to POST_SCREENS and PAGE_SCREENS.
* **cms:** readCapped is no longer exported and discoverEndpoint takes a HostLookup argument.
* **cms:** Markdown representations add navigation front matter, a theme header and footer, and root-relative .md links in listings, and their front matter author is the display name with author_username beside it.

### Features

* **cms:** add a test-only @geekity/cms/testing entry for building a host ([7e4ff28](https://github.com/geekitycom/cms/commit/7e4ff283e12c43feb4a4c0233c2091675c44c089))
* **cms:** add cms.onSettled for when the content index settles ([646a0ec](https://github.com/geekitycom/cms/commit/646a0ec1f983032c2f615147388fcb14269f17e3))
* **cms:** export a deliberate public API from the package root ([b18d1f4](https://github.com/geekitycom/cms/commit/b18d1f45b8da883049b620bfae20e007ef770f93))
* **cms:** export content helpers from the plugin entry point ([9079ece](https://github.com/geekitycom/cms/commit/9079ece8b5570d6771e8a29a176f0ba8e0f30e5f))
* **cms:** give a page's Markdown its place in the site ([a391eab](https://github.com/geekitycom/cms/commit/a391eabd83d1ff5c1f192300a63331ebc9f20eb6))
* **cms:** let a page have no title ([d80c1bf](https://github.com/geekitycom/cms/commit/d80c1bf9587e1eddbeeaee78f28702f57a61421d))
* **cms:** list every published post and page in llms.txt ([a597c9b](https://github.com/geekitycom/cms/commit/a597c9b7314cb863fcb8423ec7e3dcc68aa5e9e4))
* **cms:** signals for the watcher debounce, the drain and the plugin supervisor ([cf477e3](https://github.com/geekitycom/cms/commit/cf477e3bced3a8f394950d22610213e876ae995a))
* **cms:** tell templates about dev mode and a signed-in reader ([296c2a9](https://github.com/geekitycom/cms/commit/296c2a919c9754e6b906559f1a1b49812bd6e60b))


### Bug Fixes

* **cms:** keep the site base path in email and reset links ([c27443c](https://github.com/geekitycom/cms/commit/c27443cdc2343537ba6c93ea57255ecc3b8059d1))
* **cms:** let the theme decide the bio on a static homepage's Markdown ([b6daf43](https://github.com/geekitycom/cms/commit/b6daf43e1ca8b292b2346f8ec9f1ed5d849f468c))
* **cms:** name GEEKITY_BASE_URL when its value is not a URL ([5692a4b](https://github.com/geekitycom/cms/commit/5692a4bba098048e65ed7e6146a477de4870ee1c))
* **cms:** read the public URL grammar once ([ab8ab58](https://github.com/geekitycom/cms/commit/ab8ab58a14bdc9d8bb65ddce17192a0117085298))
* **cms:** send webmention fetches through the public-address guard ([c32f012](https://github.com/geekitycom/cms/commit/c32f012dac9673f8266b4a600a49acc577b26706))
* **cms:** serve the homepage at / in its Markdown and JSON too ([3bbce98](https://github.com/geekitycom/cms/commit/3bbce98b30c9c3e2c74e2f03881b21fc12c041bc))
* **cms:** write each small helper once ([a54e074](https://github.com/geekitycom/cms/commit/a54e074f274371568a69a54af4ba030cf8e565e7))


### Code Refactoring

* **cms:** describe each post field once ([27bc5a2](https://github.com/geekitycom/cms/commit/27bc5a21c4b2e47857c3e0dc74fc585397a0fdad))
* **cms:** move the document write path from admin to content ([9c6a907](https://github.com/geekitycom/cms/commit/9c6a9072754b5d04072fcbcf470459448e9e8d2f))
* **cms:** split the admin store by domain ([8c6694c](https://github.com/geekitycom/cms/commit/8c6694c6bb98bf5f2aa93d3cf82d0d29334d4944))

## [0.30.0](https://github.com/geekitycom/cms/compare/v0.29.0...v0.30.0) (2026-10-11)


### ⚠ BREAKING CHANGES

* **cms:** comment ids, anchors, /comment/ and /replies/ URLs are 16-hex keys, re-keyed at boot; openAdminStore no longer takes baseUrl, and ConversationReader.replyNamed returns the entry rather than its id.

### Features

* **cms:** fold an imported like or boost with the same actor's later one by actor id ([c539ce1](https://github.com/geekitycom/cms/commit/c539ce18861870f9e812d67fd12f3d50265d0feb))
* **cms:** give every comment and repliable item one 16-hex key ([047b78f](https://github.com/geekitycom/cms/commit/047b78f6dab1e9dcb020164f73ac8a5d94d31a61))
* **cms:** keep migrated comments out of every feed and reply count ([784792a](https://github.com/geekitycom/cms/commit/784792a493065c6c116dbb756e27b50fdf179a43))
* **cms:** let plugins rename comments and key them by the site's rule ([9b979f6](https://github.com/geekitycom/cms/commit/9b979f6c0c95e0c54e5496ca03b517351f2a212e))
* **cms:** name the site user who wrote a comment and show it as theirs ([28e006e](https://github.com/geekitycom/cms/commit/28e006ea931e214fa706e7eb26a9e305529ff7af))
* **cms:** show a redelivered or backfilled copy of an imported fediverse comment once ([7d58df2](https://github.com/geekitycom/cms/commit/7d58df2d225adbac5020dca4eba3e55f78e51d1a))


### Bug Fixes

* **cms:** keep likes, boosts and reposts out of the comments and replies feeds ([223abe7](https://github.com/geekitycom/cms/commit/223abe745051fa107cfc455771869df923928e4f))
* **cms:** match term archive paths case-insensitively and fall through for unused terms ([50e23c4](https://github.com/geekitycom/cms/commit/50e23c43169eaba2e28db9e9db5adbba6c2fd83a))
* **cms:** name an imported fediverse comment by the handle its actor id implies ([1eb5f94](https://github.com/geekitycom/cms/commit/1eb5f94cbaafc51417d30fba96d7d763102654b1))

## [0.29.0](https://github.com/geekitycom/cms/compare/v0.28.0...v0.29.0) (2026-10-10)


### ⚠ BREAKING CHANGES

* **cms:** SubmitCommentOptions.author, the SignedInAuthor type and the intake's 'moderator' CommentOrigin are removed. A signed-in reply is written with writeReplyPost or submitReplyPost as a reply post.
* **cms:** FeedItemComments.count moved to FeedItemComments.replies.count, and the post feeds' source:comments now counts direct replies and points at /replies/{key}/, omitted when zero.
* **cms:** the front page context no longer carries recentPosts, and recentPosts, RECENT_POSTS, startOfMonth and RecentPostsSource are no longer exported. A site theme's front-page.njk calls newestPosts(count) instead, for example {% set posts = newestPosts(5) %}.

### Features

* **cms:** backfill fediverse replies to replies from their replies collections ([b109215](https://github.com/geekitycom/cms/commit/b109215b5a2672845dbe75b379c7219f2f14aeb0))
* **cms:** count a backlink through the homepage and the site's redirects ([2c27148](https://github.com/geekitycom/cms/commit/2c271487e254ad64b73042342a7e9400c49a3a48))
* **cms:** give a page that takes comments a comments feed and advertise it ([98a47a0](https://github.com/geekitycom/cms/commit/98a47a01a21dfb1463bcbac9ffcc078049332822))
* **cms:** give each native comment a page of its own at /comment/{id}/ ([37c1408](https://github.com/geekitycom/cms/commit/37c14080cc7d629ecc1aaa5f0017b89cb0f6b4bd))
* **cms:** label fetched and delivered replies on the federation screen ([68e2fac](https://github.com/geekitycom/cms/commit/68e2faca2b5ec297f3123677c47cc8fdc564d59d))
* **cms:** list the site's own posts that link to a post or page as backlinks ([57bf892](https://github.com/geekitycom/cms/commit/57bf8926ea78b805ca4dc034a428d7b69d9b27de))
* **cms:** look up /replies/ keys in an index and 404 them where the conversation is hidden ([5e87217](https://github.com/geekitycom/cms/commit/5e87217e7522d8e67f574b36031a3627243a94e2))
* **cms:** make a signed-in reply in a comment thread a reply post shown in the thread ([5998a53](https://github.com/geekitycom/cms/commit/5998a539d5e483400826ce78271ded893c4c3414))
* **cms:** make every signed-in reply a reply post and send its notice once ([adfc27c](https://github.com/geekitycom/cms/commit/adfc27c1d1c8b0243077059ac93a18957afb670e))
* **cms:** make the comments feeds a walkable tree in the source namespace ([cae63ca](https://github.com/geekitycom/cms/commit/cae63cabb85cc8213dcbb9336978a455248a2dc7))
* **cms:** name the publication a post was first published on ([46f3658](https://github.com/geekitycom/cms/commit/46f3658b8b82f5acca6f5aff6d3512920fa9176f))
* **cms:** send and receive salmentions so replies to replies reach the thread ([f8c8963](https://github.com/geekitycom/cms/commit/f8c8963eca9084c933ba5ab358a6d9513bd3ccd5))
* **cms:** show only the page on a static front page and offer newestPosts(count) ([7fc0d10](https://github.com/geekitycom/cms/commit/7fc0d103d1cc080e55262f6d97f0ddde9c5ea83b))
* **cms:** thread a received webmention under the reply it answers ([0f9307e](https://github.com/geekitycom/cms/commit/0f9307e5715651c785cd4cf9424c04a641d6bc3b))


### Bug Fixes

* **cms:** keep a moved page's replies feed and a moved draft's comments and sends ([68d69f2](https://github.com/geekitycom/cms/commit/68d69f239d6c658c45cdf234494913c3e7ebb404))
* **cms:** let the Eleventy example build the default theme and its overrides ([432f76c](https://github.com/geekitycom/cms/commit/432f76c6deca0c3fed4fb08c7ff3000738d772d9))
* **cms:** show a reply under a hidden comment in its thread under a placeholder ([6f437f2](https://github.com/geekitycom/cms/commit/6f437f2325ac71dd0b71b4391ce32481b302d0e8))
* **cms:** take a moved post's comments along when its slug changes ([14624dd](https://github.com/geekitycom/cms/commit/14624dd0af9714a0b90ba7ee685e8f647f4f6fa4))
* **cms:** tell a reply post's commenter when their pending comment is approved ([64f5d9c](https://github.com/geekitycom/cms/commit/64f5d9ceca7d725c1957b38f508ce51347abb055))
* **cms:** watch the content tree with one recursive watch so no new file is missed ([a97641b](https://github.com/geekitycom/cms/commit/a97641bc326ab0a7aa0bf7eef64efc6b225b69e4))


### Code Refactoring

* **cms:** remove the signed-in native comment path and restating comments ([8ed8897](https://github.com/geekitycom/cms/commit/8ed889760a68c8d3bd78131c96ed4300c26e9b4c))

## [0.28.0](https://github.com/geekitycom/cms/compare/v0.27.0...v0.28.0) (2026-10-09)


### Features

* **cms:** give plugins the content directory on PluginSite ([10eb2c5](https://github.com/geekitycom/cms/commit/10eb2c5c9dc3e437376774aef9a52f371a2af0b2))
* **cms:** hold every outbound side effect in dev mode until the site goes live ([3b973e5](https://github.com/geekitycom/cms/commit/3b973e504f8d4cd801ef2c677f4e5044d27d6161))
* **cms:** let a plugin check a file against the site's upload rules ([3eb3456](https://github.com/geekitycom/cms/commit/3eb345651c0477e6dfdd778d21fdf9eda615bf7d))
* **cms:** let a plugin read and write a post's comments ([b7e0d42](https://github.com/geekitycom/cms/commit/b7e0d42645b20e2eef850cb3d77bdaf5f6262ec6))
* **cms:** let a post name the canonical url it was first published at ([a50e2ab](https://github.com/geekitycom/cms/commit/a50e2abe0c5305cc9d0c45778ef6f7bec39bcbe2))
* **cms:** let a post set the guid its feeds publish apart from its activitypub id ([a9ddfc5](https://github.com/geekitycom/cms/commit/a9ddfc59d6257e0fc03c75946bfc973d91f95f83))
* **cms:** let a site theme add markup to every page through head-end and body-end partials ([e172ff7](https://github.com/geekitycom/cms/commit/e172ff75a645353e67900367d1218891e41c8d5a))
* **cms:** let an editor action offer title choices and a note with nothing to accept ([cc16b8c](https://github.com/geekitycom/cms/commit/cc16b8c2ed83fc35cfd3aa8c14136a90e7231e1e))
* **cms:** never announce a post that was public before it reached the site ([0d9fe2d](https://github.com/geekitycom/cms/commit/0d9fe2db726edaff0bc7239f819086f3a7b623f7))
* **cms:** play a youtube or vimeo url on a line of its own as the video ([b3d9854](https://github.com/geekitycom/cms/commit/b3d98542ec727c242c3364321b228b94123871ae))
* **cms:** read redirects from every file in _data/redirects/, as a list or a from-to map ([b8bb60c](https://github.com/geekitycom/cms/commit/b8bb60c4de034afc1d8a94a43fcb72c50eeeafa3))
* **cms:** reload the site by itself when the plugins folder changes ([e4ee555](https://github.com/geekitycom/cms/commit/e4ee5550f34b827052eb81040dba018e716e74e0))
* **plugin-wordpress:** import a wordpress export into the content directory ([811425d](https://github.com/geekitycom/cms/commit/811425dbb01a1738ca82424f84d6a3249ec588fc))
* **plugin-wordpress:** import wordpress media to /uploads/ and redirect old media urls ([1e8b033](https://github.com/geekitycom/cms/commit/1e8b0338c2de377699111ea1cd18ed5706b6a43f))


### Bug Fixes

* **cms:** index a document written into a directory created under a running watch ([398e7b3](https://github.com/geekitycom/cms/commit/398e7b34e19aa3a41c4b51fccf87c9019899a028))
* **cms:** let a post whose slug is not ascii hold comments, and encode the reply link's id ([9e29772](https://github.com/geekitycom/cms/commit/9e297728e7db8850d721969a786556569de64778))
* **cms:** skip cited-page revisions for posts with no account to send them ([4eef52f](https://github.com/geekitycom/cms/commit/4eef52f496d4dbd8e35876ab6396a52fd894490a))
* **cms:** stop serving a draft, scheduled or non-public post at its stored activitypub id ([9249f0b](https://github.com/geekitycom/cms/commit/9249f0b3fefa69f15dc7c7099437610fb62d1545))
* **cms:** stop stamping posts as announced on a site with no accounts ([3e1ea2e](https://github.com/geekitycom/cms/commit/3e1ea2e02d18057f8fd943d44d6d6e8b2a5116d8))

## [0.27.0](https://github.com/geekitycom/cms/compare/v0.26.0...v0.27.0) (2026-10-09)


### Features

* **cms:** add, update and remove plugins from the Plugins screen ([e655ce6](https://github.com/geekitycom/cms/commit/e655ce664a9838b2c37c67b1e0a9b3cbb4519427))
* **cms:** match tags without regard to case ([40782b3](https://github.com/geekitycom/cms/commit/40782b3c3ace206015a0602302249790ba4e6943))
* **cms:** require a plugin to be disabled before it is removed ([0e06a3b](https://github.com/geekitycom/cms/commit/0e06a3bf2df8b02f40524c602365927cf6af7cac))
* **cms:** upgrade every folder plugin to its newest compatible version ([f190a8f](https://github.com/geekitycom/cms/commit/f190a8f0e0d5ff0e58b5269489fc2271464e1c75))


### Bug Fixes

* **cms:** refuse a plugin that targets an older host API ([358ba67](https://github.com/geekitycom/cms/commit/358ba67cf4eb4b741ecde16ab999edecfffd781d))
* **release:** publish plugin peer ranges as &gt;=built-against &lt;1.0.0 ([d2f7c65](https://github.com/geekitycom/cms/commit/d2f7c653401f68b67607b54c8bfe6a2d15af26fc))

## [0.26.0](https://github.com/geekitycom/cms/compare/v0.25.0...v0.26.0) (2026-10-09)


### Features

* **cms:** give editor actions the site's recent titles and grouped choices ([cd01ac7](https://github.com/geekitycom/cms/commit/cd01ac7e41ad35a671ec6347390b221f6b4af988))

## [0.25.0](https://github.com/geekitycom/cms/compare/v0.24.0...v0.25.0) (2026-10-08)


### ⚠ BREAKING CHANGES

* **cms:** the wordpressActivityPub setting, User.wordpressActorId, `geekity import wordpress-actor`, setUserWordPressActor and the WordPress federation exports are removed from @geekity/cms. Install and enable @geekity/plugin-wordpress instead; setUserActorId replaces setUserWordPressActor.

### Features

* **cms:** head a document's markdown with its title ([0e923bf](https://github.com/geekitycom/cms/commit/0e923bf2b699a1d5eba22df63da999b764884573))
* **cms:** install plugin packages into the plugins folder with geekity plugin add ([696399c](https://github.com/geekitycom/cms/commit/696399c1e659780c0cc331fa122631fe4a6a0fd3))
* **cms:** let plugins add editor actions beside the title, description and tags fields ([f2d7b82](https://github.com/geekitycom/cms/commit/f2d7b8270af7f1d2b64ed9e6449c4cddaa84ce62))
* **cms:** let plugins declare settings and secrets, drawn as a form on their screen ([4df98a5](https://github.com/geekitycom/cms/commit/4df98a573a744454619dcf9c3e857564d626d748))
* **cms:** let plugins fetch public URLs and offer tag choices in the editor ([2e71602](https://github.com/geekitycom/cms/commit/2e71602c2547d6fc8c2e867e80d799578fbb89cf))
* **cms:** let plugins provide and use services, typed by a map the provider extends ([d2cfc8a](https://github.com/geekitycom/cms/commit/d2cfc8ac90bf19ed7be14ae55fd65876144527b2))
* **cms:** move the WordPress ActivityPub compatibility out of core ([7dad017](https://github.com/geekitycom/cms/commit/7dad017741033c3ed261964fac7666d820eb2de0))
* **cms:** register plugins with dependencies and enable them from a plugins screen ([8a5dfd0](https://github.com/geekitycom/cms/commit/8a5dfd0cfc3f7aa27401b1f923b8b3b60fd7adb2))
* **cms:** supervise geekity serve and reload it without dropping requests ([a2176cd](https://github.com/geekitycom/cms/commit/a2176cd65a49a998b9ea0ce891025b34a62e58b1))


### Bug Fixes

* **cms:** keep a flash queued on a draining worker and make plugin route order irrelevant ([459aa01](https://github.com/geekitycom/cms/commit/459aa01693c43b93c840be86dd99d1bd4f6cdded))
* **cms:** redirect the short .md and .json spelling to index ([43c2261](https://github.com/geekitycom/cms/commit/43c2261f08ecf1ad0e5ae526c4527e63819b35da))

## [0.24.0](https://github.com/geekitycom/cms/compare/v0.23.0...v0.24.0) (2026-10-07)


### Features

* **cms:** render the home listing as markdown instead of serving llms.txt ([ea6f2d4](https://github.com/geekitycom/cms/commit/ea6f2d449c0008ecc29973f35ebf902866ba25e3))
* **cms:** serve markdown and text/plain for listings and the front page ([ad47e99](https://github.com/geekitycom/cms/commit/ad47e9914a69daacb94eb1deebf3f537be4e6c6e))

## [0.23.0](https://github.com/geekitycom/cms/compare/v0.22.0...v0.23.0) (2026-10-06)


### Features

* **cms:** answer 410 gone at deleted posts' urls ([6f3de6c](https://github.com/geekitycom/cms/commit/6f3de6c4e593a37f970926a14af40366f88ed670))
* **cms:** autolink bare URLs and fediverse handles in posts ([47e0631](https://github.com/geekitycom/cms/commit/47e0631391a23d947ee3990740edffa3044d160a))
* **cms:** create events over micropub ([286bfbd](https://github.com/geekitycom/cms/commit/286bfbdcbe409963e989b587397c7bf22d59d4e1))
* **cms:** describe cited pages from activitypub, json-ld and their authors' photos ([1ef7d26](https://github.com/geekitycom/cms/commit/1ef7d2696a7da6d538c78bc7a97d9b9e5182d49e))
* **cms:** publish and receive RSVP posts ([e3a43e4](https://github.com/geekitycom/cms/commit/e3a43e40d23a1a8a8d1134d4b6cc89ad72ba8f65))
* **cms:** publish events and group the RSVPs they receive ([baf8c73](https://github.com/geekitycom/cms/commit/baf8c730c5584c7a74dc6bb2b45c6109d6e60952))
* **cms:** reach a trashed post from the trash list when a live post shares its slug ([3a32e43](https://github.com/geekitycom/cms/commit/3a32e4373d2a06effdc54eaa97de037874665e9c))
* **cms:** receive pingbacks as mentions ([1d6e583](https://github.com/geekitycom/cms/commit/1d6e583ef0573a500ca8737ef1ec1487009e0c37))
* **cms:** reply to the original of a silo copy and take responses to syndicated copies ([2b41d28](https://github.com/geekitycom/cms/commit/2b41d2817b1c2ff49b3f8df6153f24cc1c9d22d0))
* **cms:** show the conversation and comment form on pages that take comments ([5a4b2c2](https://github.com/geekitycom/cms/commit/5a4b2c2bfee8eef657bbde7c16a0687a870f5e5e))


### Bug Fixes

* **cms:** end a cited page's fetch on one deadline signal ([586a9f9](https://github.com/geekitycom/cms/commit/586a9f9a531bdf01b857445b8034d3eb716d2d3c))

## [0.22.0](https://github.com/geekitycom/cms/compare/v0.21.0...v0.22.0) (2026-10-05)


### Features

* **cms:** add the DaisyUI admin's component macros and class checks ([881c9c5](https://github.com/geekitycom/cms/commit/881c9c5542716e2f53daa6f4fa7720a668c1e56c))
* **cms:** draw list tables on a card and put the row actions under the title ([a11366b](https://github.com/geekitycom/cms/commit/a11366bd245fedf049762433d77bcb030dcfc4e5))
* **cms:** draw the admin bar from one shadow-rooted template, light or dark ([537de26](https://github.com/geekitycom/cms/commit/537de26656b36534a0559d894116c67a583f793c))
* **cms:** draw the admin shell, flash and account screens with DaisyUI ([ec5389b](https://github.com/geekitycom/cms/commit/ec5389b818edec3a9ba864811037d3ae53064efb))
* **cms:** draw the admin's form fields with DaisyUI ([230d2ca](https://github.com/geekitycom/cms/commit/230d2ca7a2bf617d9e12d27f63c74054c909ee7a))
* **cms:** draw the admin's list screens on the DaisyUI table, tabs and badges ([5f92a4f](https://github.com/geekitycom/cms/commit/5f92a4f3b452a2ff914315b706c404cb67660b42))
* **cms:** draw the dashboard's counts as DaisyUI stats and recent posts as a card ([6812498](https://github.com/geekitycom/cms/commit/6812498a79c3c3b11600cb9f0cffb67386f53d62))
* **cms:** draw the editor and the conflict screen with DaisyUI ([aae0373](https://github.com/geekitycom/cms/commit/aae03730e578e21850d0a023a7a7cce78613a480))
* **cms:** draw the remaining admin screens with DaisyUI ([712e145](https://github.com/geekitycom/cms/commit/712e14509cfc09f1950dcbbb5cb208977e0d4206))
* **cms:** flip the admin to DaisyUI ([65057cc](https://github.com/geekitycom/cms/commit/65057cc57e3da44ae5315573d05e3f7d1fdc03d8))
* **cms:** let each user pick the admin's theme or follow the system ([0784667](https://github.com/geekitycom/cms/commit/0784667ae5cfc8097831b0659cb5ae8e0c9ccab0))
* **cms:** name an untitled photo post by its first photo's alt text ([d9d8e6c](https://github.com/geekitycom/cms/commit/d9d8e6c1b5cfc6cd48df3257c4dd94a4321e035d))
* **cms:** stack list rows below lg with a toggle that opens the other columns ([fd609a0](https://github.com/geekitycom/cms/commit/fd609a0d282b94d2f1e882929fcd08e2a58ff5c2))


### Bug Fixes

* **cms:** mint one CSP nonce for the dashboard ([027f687](https://github.com/geekitycom/cms/commit/027f687d42f6762cecb3f9457a4258a46d0871f5))
* **cms:** outline a plain badge so Published reads on a card ([a485e3f](https://github.com/geekitycom/cms/commit/a485e3f102a55943c09ddc65fd24a5991ac562ae))

## [0.21.0](https://github.com/geekitycom/cms/compare/v0.20.0...v0.21.0) (2026-10-04)


### Features

* **cms:** name the cited page in a like, repost or bookmark's federated note ([4b5e163](https://github.com/geekitycom/cms/commit/4b5e1637f77dd64ae4ebbfcab96e7881e90dc51b))
* **cms:** send an update when a cited page's context arrives after the create ([f24d243](https://github.com/geekitycom/cms/commit/f24d2433b283a2e7d959a53094d123e7e22aa098))


### Bug Fixes

* **cms:** label an untitled like, repost, bookmark, reply or photo by what it is ([32c6a72](https://github.com/geekitycom/cms/commit/32c6a7241ff05f90cc2672e0ae61576d24f01501))

## [0.20.0](https://github.com/geekitycom/cms/compare/v0.19.0...v0.20.0) (2026-10-04)


### Features

* **cms:** fill a post's location from the browser in the editor ([a2c664c](https://github.com/geekitycom/cms/commit/a2c664c0e4d00bc5642735bd81fa533a16ff3cc0))
* **cms:** lead the public admin bar's title home, with a view admin link ([19df2c1](https://github.com/geekitycom/cms/commit/19df2c13466045e6129f853a5ff7add05e766235))
* **cms:** name an untitled like, repost, bookmark or reply after the page it cites ([c3f8580](https://github.com/geekitycom/cms/commit/c3f8580fa3484da6b0975749d7698041f0edd51d))
* **cms:** show a cited image url as the image, credited to its host ([c48c91c](https://github.com/geekitycom/cms/commit/c48c91ca4d565505470badedbef2727baa6189a3))
* **cms:** show a cited page's picture in its citation, with a per-post remove control ([c65c4fe](https://github.com/geekitycom/cms/commit/c65c4feb61858acc9f689efabe568a7d5aa1a7a7))


### Bug Fixes

* **cms:** ask a known oembed provider before reading its page, and add giphy ([fe479ae](https://github.com/geekitycom/cms/commit/fe479ae5e7441f10d5f6de01f05319b47ffacced))
* **cms:** ask a known provider's oembed endpoint when its page names none ([0e2ecd5](https://github.com/geekitycom/cms/commit/0e2ecd557b7168efd879ff646c2430f53ca760d9))
* **cms:** clean the micropub body as it is stored ([cf9027d](https://github.com/geekitycom/cms/commit/cf9027d61bf7529c000be07087b53af75d020040))
* **cms:** convert micropub html content to clean markdown ([d63a0a1](https://github.com/geekitycom/cms/commit/d63a0a11bf0e192e93f45095686ede2b1b36f7ad))
* **cms:** escape feed excerpts and keep feeds serving past a bad url ([59b88e6](https://github.com/geekitycom/cms/commit/59b88e65c635ceabddb8503df26431c631ff3ca1))
* **cms:** head a titled post that has no body with its title ([424a3fb](https://github.com/geekitycom/cms/commit/424a3fb038542417219e5bbaeb280fe52ea04202))
* **cms:** keep a word whole across an apostrophe in a slug ([b105959](https://github.com/geekitycom/cms/commit/b105959daa3cb51c6895d97814adbaa18a2ace90))

## [0.19.0](https://github.com/geekitycom/cms/compare/v0.18.0...v0.19.0) (2026-10-03)


### Features

* **cms:** accept more micropub clients and requests ([6b67cf0](https://github.com/geekitycom/cms/commit/6b67cf02d51e150d799c7b4f5a09123067798f73))
* **cms:** fold the post editor's unused blocks and group its side column ([33be4a4](https://github.com/geekitycom/cms/commit/33be4a483ae6687f5431328274c31cefe08ffce6))
* **cms:** fold the post editor's unused blocks and group its side column ([8205685](https://github.com/geekitycom/cms/commit/8205685d44dc1382baaacba9bfe861d9499dd5f0))
* **cms:** keep micropub properties the site does not understand, privately ([ae62dd8](https://github.com/geekitycom/cms/commit/ae62dd808b67e3f20889b216a22a16f8aaac4509))
* **cms:** map a micropub checkin onto the post's location ([baa2e64](https://github.com/geekitycom/cms/commit/baa2e6415bbb6c7bf8b594f7e250f54502e8f180))
* **cms:** name an untitled like, repost, bookmark, reply or photo after what it is ([b5035f2](https://github.com/geekitycom/cms/commit/b5035f292713287e717f971672a530fb00478619))
* **cms:** name cited pages, show drafts to their author, reach replied-to authors ([2efffc1](https://github.com/geekitycom/cms/commit/2efffc16d9de6be3e0fd725196cee83d33da1867))
* **cms:** name what a like, repost or bookmark cites, reading oembed where offered ([ee923cb](https://github.com/geekitycom/cms/commit/ee923cb6e6d1b5551f7ea2bd0127261add34b925))
* **cms:** serve a hidden post's page to a signed-in user at its permalink ([a045812](https://github.com/geekitycom/cms/commit/a0458121f81aca816d1b02995e56cd43e724c1d3))


### Bug Fixes

* **cms:** accept a create token at the micropub media endpoint ([37e5752](https://github.com/geekitycom/cms/commit/37e57523dbcc439e6ae115a696413b30328f9581))
* **cms:** accept a micropub visibility value in any case ([7b8cb7c](https://github.com/geekitycom/cms/commit/7b8cb7cf2597794157c495768ebf166500732b9a))
* **cms:** answer insufficient_scope with 401 on the micropub and media endpoints ([ab76d72](https://github.com/geekitycom/cms/commit/ab76d72d4edf542c475f5b2d2d059a7d668388ee))
* **cms:** federate a reply to the author of the status it answers ([d49f5b5](https://github.com/geekitycom/cms/commit/d49f5b50e9307256e2116763b22b9702b736c78c))
* **cms:** put a titled post's citation after its title ([12cf713](https://github.com/geekitycom/cms/commit/12cf71304c05b12a1e22c7c8548e665814181a7a))
* **cms:** read a cited page's title and oembed link from the head of a page over the size limit ([fcdd2d9](https://github.com/geekitycom/cms/commit/fcdd2d9765989e48497804cd6d9de2267e2b8c6a))
* **cms:** strip direction controls from cited names and name a title's author once ([18cc11a](https://github.com/geekitycom/cms/commit/18cc11a2b1682446fa0430690b313cbf987643ea))

## [0.18.0](https://github.com/geekitycom/cms/compare/v0.17.0...v0.18.0) (2026-10-03)


### ⚠ BREAKING CHANGES

* **cms:** the isPublicDocument export is removed; use isServed for whether a document has a public URL and isListed for whether the site lists it.

### Features

* **cms:** accept a post's location and add settings &gt; privacy to decide what is shared ([a186370](https://github.com/geekitycom/cms/commit/a1863706408098be23104a16101b051bb89329aa))
* **cms:** accept everything quill's note, article and media flows send ([4186943](https://github.com/geekitycom/cms/commit/4186943a895da03f409e520686a052868b2a2fd5))
* **cms:** create an access token from connected apps ([f6340c1](https://github.com/geekitycom/cms/commit/f6340c1618dfe7140d4db2f33c71af973caf7496))
* **cms:** let listed apps sign in without pkce ([d38685b](https://github.com/geekitycom/cms/commit/d38685b37cb1908490e9a6e471ec8149c8d2a9ae))
* **cms:** list each post type's properties in micropub q=config ([732058f](https://github.com/geekitycom/cms/commit/732058f2792ff894d1c7cbb581bec4f14a91379d))
* **cms:** post-type property lists in q=config and access tokens from connected apps ([5c9b28d](https://github.com/geekitycom/cms/commit/5c9b28d93157196f14e77bf7901decee45e78ec1))
* **cms:** read posts with read-of and read-status from micropub and the editor ([e29f524](https://github.com/geekitycom/cms/commit/e29f5245624221b316420ff66b8fc97fd8a1f312))
* **cms:** strip upload metadata, photos in feeds, and location with a privacy page ([2afd371](https://github.com/geekitycom/cms/commit/2afd3718e789586bf90540110e1d2ebf811a9113))
* **cms:** support quill and let listed apps sign in without pkce ([4015b55](https://github.com/geekitycom/cms/commit/4015b558fa33306e09af957b8cd663324dbb1299))
* **cms:** unlisted posts, served at their url and left out of every list ([51cdb1b](https://github.com/geekitycom/cms/commit/51cdb1b8df99169a75dc8b92f315c1e2b3ca6f9f))


### Bug Fixes

* **cms:** answer 400 when a token-less form body cannot be read ([5c47c39](https://github.com/geekitycom/cms/commit/5c47c39f974e87eef148405a1c93a5ce98de124a))
* **cms:** answer 404 for a post object on a site with no accounts ([c41f2d2](https://github.com/geekitycom/cms/commit/c41f2d27bed4c009e8b7e234ea37f188fdd6a213))
* **cms:** carry a post's photos in the rss, atom and json feeds ([ac08e46](https://github.com/geekitycom/cms/commit/ac08e463995c1b68a709d89f3b93fa652d5b9c6d))
* **cms:** harden how micropub reads a request body ([f417f5c](https://github.com/geekitycom/cms/commit/f417f5cdd548c27e974d1684237026321e8bb2ca))
* **cms:** keep a read post's line, summary and webmention in step with the read ([d17198d](https://github.com/geekitycom/cms/commit/d17198d9bbad5efbd3359ca342f8eb0b7845195d))
* **cms:** leave unlisted posts out of eleventy collections ([cb5802e](https://github.com/geekitycom/cms/commit/cb5802eae0fb983ccdf01b8726d49a1154245e4a))
* **cms:** print relative body urls absolute in feeds ([22f2185](https://github.com/geekitycom/cms/commit/22f21856f0a34bf2c725015e0aa0cf4cb4200cf6))
* **cms:** print relative body urls absolute in feeds ([fd3a333](https://github.com/geekitycom/cms/commit/fd3a333fdf63896bed759f1a43dc4764bc9ef60f))
* **cms:** refuse an oversized micropub create before reading its body ([9896756](https://github.com/geekitycom/cms/commit/9896756ef05ffbbbc85b8c46ee7a276f4befc0c1))
* **cms:** strip location and camera metadata from uploads ([0b0d68b](https://github.com/geekitycom/cms/commit/0b0d68b9b3249d1ac2953a142f3da46b4caa8399))
* **cms:** unlisted posts in eleventy, a 404 for objects with no accounts, and read post gaps ([1aefd24](https://github.com/geekitycom/cms/commit/1aefd24deb46e68e2f4edf02d0081f8103c6f5d2))

## [0.17.0](https://github.com/geekitycom/cms/compare/v0.16.0...v0.17.0) (2026-10-02)


### Features

* **cms:** advertise authorization and token endpoint rels on identity urls ([e1f8596](https://github.com/geekitycom/cms/commit/e1f859634942f95209d21cd4a87d7b017266873d))
* **cms:** advertise legacy indieauth rels and log app activity in the admin ([60ad59e](https://github.com/geekitycom/cms/commit/60ad59e74a01ec5167708bbeaf2a37c4d679e675))
* **cms:** log indieauth and micropub requests for the admin ([6438fdf](https://github.com/geekitycom/cms/commit/6438fdf082107fc158746cd6a78f5d010711bc39))


### Bug Fixes

* **cms:** accept the same access token in the header and the body ([8bbbd68](https://github.com/geekitycom/cms/commit/8bbbd683e9bac58b2566d05175c32b1ed3a0010d))
* **cms:** accept the same access token in the header and the body ([7458e7f](https://github.com/geekitycom/cms/commit/7458e7f49aa9232d17ee69ce5d306cca3f118fe4))

## [0.16.0](https://github.com/geekitycom/cms/compare/v0.15.0...v0.16.0) (2026-10-02)


### ⚠ BREAKING CHANGES

* **cms:** the default theme no longer links posts tagged indienews to IndieNews on its own; declare an IndieNews target with tag "indienews" in content/_data/syndicationTargets.json.

### Features

* **cms:** accept micropub media uploads into the media library ([bf5c88b](https://github.com/geekitycom/cms/commit/bf5c88b356ca7bd38e747835d2cdacd16c70464a))
* **cms:** create posts over micropub ([fac52dd](https://github.com/geekitycom/cms/commit/fac52ddffaa9c08a8a4d58fd49e01fdde036dcaa))
* **cms:** like, repost and bookmark posts over micropub, the editor and federation ([bae3499](https://github.com/geekitycom/cms/commit/bae349904f2c79d92250a95f675740c902e81c64))
* **cms:** manage syndication targets from the admin ([f73bc6c](https://github.com/geekitycom/cms/commit/f73bc6c1746813ed7141c231a6ee3381cd2f4e9c))
* **cms:** offer and select syndication targets over micropub ([fa955f8](https://github.com/geekitycom/cms/commit/fa955f877ad1302e5e6215bfd31039d93eaf93cc))
* **cms:** post photos over micropub and render and federate them ([3ed1b6a](https://github.com/geekitycom/cms/commit/3ed1b6a009ad330093fa7c4afa04693a6457624e))
* **cms:** send posts to per-language syndication targets ([72a176a](https://github.com/geekitycom/cms/commit/72a176abebacc3d3f869c9d2a7cef30218e03e21))
* **cms:** serve micropub discovery and configuration queries ([556f88c](https://github.com/geekitycom/cms/commit/556f88cba0d0d30a657011dd5e33464fb0076ab9))
* **cms:** syndicate posts to declared targets such as indienews and bridgy ([75b1a6a](https://github.com/geekitycom/cms/commit/75b1a6a3d2714a83bcdfb27f97f7940d96b90125))
* **cms:** update, delete and undelete posts and answer q=source over micropub ([ac74b19](https://github.com/geekitycom/cms/commit/ac74b19663754836455708f9094c409907e7fb0d))


### Bug Fixes

* **cms:** refuse an access token sent in both the header and the body ([c9add8f](https://github.com/geekitycom/cms/commit/c9add8f18b5547f6c2c3c69b5bdf71969b8c19a3))

## [0.15.0](https://github.com/geekitycom/cms/compare/v0.14.0...v0.15.0) (2026-10-02)


### Features

* **cms:** accept audio, video and caption uploads ([e6946fa](https://github.com/geekitycom/cms/commit/e6946fab2e5a16474ca5601c1542206a7aeda900))
* **cms:** add a content license setting ([52ba2e1](https://github.com/geekitycom/cms/commit/52ba2e19f839ca8580788d6a5007a0651370e643))
* **cms:** add a site icon setting to settings &gt; general ([fd02378](https://github.com/geekitycom/cms/commit/fd02378554a238b07b301161522679a654dad1f8))
* **cms:** attach a recording to a post in the editor ([321ea08](https://github.com/geekitycom/cms/commit/321ea08381ed116676816688fd17a5f77f8b29b6))
* **cms:** attach an audio or video recording to any post ([b028d46](https://github.com/geekitycom/cms/commit/b028d46861bb860cf9a2c235b5880259ee161ce2))
* **cms:** carry a post's recording in rss, atom and json feed ([a6e59ab](https://github.com/geekitycom/cms/commit/a6e59ab2e253e60b96d344966b8fa20338a2660c))
* **cms:** federate a post's recording as an audio or video attachment ([0813ab5](https://github.com/geekitycom/cms/commit/0813ab57892cb8b5134baf09fdd98b2ae84d8ff7))
* **cms:** play a post's recording in the default theme ([be6636c](https://github.com/geekitycom/cms/commit/be6636cfd7ebeddd4d50192720e12158741c283e))


### Bug Fixes

* **cms:** fall back to the author's photo, then the site icon, for the share image ([f58fba9](https://github.com/geekitycom/cms/commit/f58fba9480592f2fd080865d83724589331fab95))
* **cms:** keep a hand-written recording the editor cannot use ([b66ca22](https://github.com/geekitycom/cms/commit/b66ca226b99110ca556f1d87bbf561dd36a394ee))

## [0.14.0](https://github.com/geekitycom/cms/compare/v0.13.0...v0.14.0) (2026-10-02)


### ⚠ BREAKING CHANGES

* **cms:** site.json author holds a username and soloAuthor is gone; an author that names no user now makes a several-authors site whose footer and feeds show the site title.

### Features

* **cms:** add opensearch, an oembed provider and pinned posts ([eadcf0a](https://github.com/geekitycom/cms/commit/eadcf0a33b2555f6f4c9a4d3b8a3121b7f577ee8))
* **cms:** give untitled posts a json-ld headline and a fallback image ([25c9c67](https://github.com/geekitycom/cms/commit/25c9c67fbcb2c00cd71558c8f04e516c96371dc4))
* **cms:** make the site author one select of a user or several authors ([566d5a2](https://github.com/geekitycom/cms/commit/566d5a2e0970b2687880ece41a231cf4c67e2d78))
* **cms:** pin posts to the actor's featured collection ([5bb40d0](https://github.com/geekitycom/cms/commit/5bb40d06fb212438e33bbc720a2251f0b2a8b448))
* **cms:** print a fediverse:creator meta tag naming the author's own actor ([893a80d](https://github.com/geekitycom/cms/commit/893a80dfc0ea2a21cebe9f36e4a4023611b015a3))
* **cms:** publish attributionDomains on every actor ([f4cbbd2](https://github.com/geekitycom/cms/commit/f4cbbd2ddf11be00a08fb141a8a94b60f944b4b3))
* **cms:** publish attributionDomains on every actor ([bb3a0c3](https://github.com/geekitycom/cms/commit/bb3a0c358e7fe2d4fe9073a7a1bd015c09a3ee6f))
* **cms:** serve an embed view so wordpress can frame posts ([dd12b8c](https://github.com/geekitycom/cms/commit/dd12b8cd3e53f1de767b4b15afd19cb134f493f5))
* **cms:** serve an oembed provider for posts and pages ([10e1761](https://github.com/geekitycom/cms/commit/10e17617c8540c2f71ee133524f52429a91c3e41))
* **cms:** serve an opensearch description and link it from every page ([1e3ab45](https://github.com/geekitycom/cms/commit/1e3ab4596fa8b3d15d7d6510995b4a2fac1f5bc7))


### Bug Fixes

* **cms:** make the solo-author homepage h-card the site's representative h-card ([f36f6cf](https://github.com/geekitycom/cms/commit/f36f6cfed6d232533bb675790d15fe0ecc7ec80c))
* **cms:** wait for image derivation before close returns ([84e5f44](https://github.com/geekitycom/cms/commit/84e5f442c0d24b0ee21898c8d0ad5af1ffc49ac5))

## [0.13.0](https://github.com/geekitycom/cms/compare/v0.12.0...v0.13.0) (2026-10-01)


### ⚠ BREAKING CHANGES

* **cms:** the setting is off by default, and when off a static front page's bio card no longer carries rel="me", so a Mastodon profile field that points at the homepage stops verifying until the owner turns it on.
* **cms:** the date filter now formats dates with the conventions of the site's language, so a site whose language is not bare en sees different date text without a config change.

### Features

* **cms:** add a connected apps screen to review and revoke indieauth tokens ([563f27e](https://github.com/geekitycom/cms/commit/563f27ed660fd0f7f65a9e876cbbdc30cfda2e72))
* **cms:** add a solo author setting so the homepage speaks for the author ([ce3e447](https://github.com/geekitycom/cms/commit/ce3e447abfcc4015b76b03c1a95ffefada60f0ef))
* **cms:** add breadcrumbs and breadcrumblist json-ld to the default theme ([cebdf93](https://github.com/geekitycom/cms/commit/cebdf9315dd6691e51fb8dd6a76f0582a44fa5d1))
* **cms:** add the indieauth authorization endpoint and consent screen ([03dec3f](https://github.com/geekitycom/cms/commit/03dec3f87c5d932b87d96fa5f96f5fc346ccd95d))
* **cms:** authenticate api routes with indieauth bearer tokens ([8cc6e2b](https://github.com/geekitycom/cms/commit/8cc6e2b900831e4b704363fe39c7691054269917))
* **cms:** close the m24 and m25 follow-up gaps ([8209b1c](https://github.com/geekitycom/cms/commit/8209b1cadc7168bd41f14f9f4b7df36e23a20401))
* **cms:** configure robots.txt with ai-crawler rules and content signals ([f88cdf6](https://github.com/geekitycom/cms/commit/f88cdf63151468700917ad0147abef941e5f7cbc))
* **cms:** declare an update cadence in rss feeds ([9de255a](https://github.com/geekitycom/cms/commit/9de255ab7d93669e57967603f99368b991451af3))
* **cms:** declare theme colours and richer open graph in the head ([5e4c20d](https://github.com/geekitycom/cms/commit/5e4c20d38a0b0d8f617eeef46e9af6cbe88fff0a))
* **cms:** issue indieauth access tokens at the token endpoint ([763e934](https://github.com/geekitycom/cms/commit/763e934d1f2b783c25f6abb0b4ea723339c51703))
* **cms:** let a post or page name its own language ([bd33580](https://github.com/geekitycom/cms/commit/bd33580036429fc2950b4061f7fdd70aa12ba1f9))
* **cms:** milestone M23 discovery and machine-readable surface ([b932497](https://github.com/geekitycom/cms/commit/b9324977cfff68ab8927bfe365f73e52666000ae))
* **cms:** publish indieauth server metadata and advertise it from identity urls ([3da41e2](https://github.com/geekitycom/cms/commit/3da41e2000e420da0758ba0ec637cd4a59b4645a))
* **cms:** redeem indieauth codes for the profile at the authorization endpoint ([510736d](https://github.com/geekitycom/cms/commit/510736deffbad43fd4f86e0471886fa2b877da70))
* **cms:** serve a favicon, a maskable icon and a web app manifest ([44bb016](https://github.com/geekitycom/cms/commit/44bb016932c9d00fc6c4d670dab79dc9dc230c61))
* **cms:** serve a generated /llms.txt advertised from the home page ([f75ff9c](https://github.com/geekitycom/cms/commit/f75ff9c2e629ef171fc52eb4f892fde8451061a7))
* **cms:** show an indieauth client's logo on the consent screen ([7b9aef8](https://github.com/geekitycom/cms/commit/7b9aef8cb7c83182cabf8c1d80a5a3f719329ff0))
* **cms:** submit changed urls to indexnow from a reading setting ([794d75a](https://github.com/geekitycom/cms/commit/794d75afe68614736c110721f7e6958547c0b30c))
* **cms:** write dates and plurals in the site's locale ([bef1d76](https://github.com/geekitycom/cms/commit/bef1d7609740c5b91df54dfe8fd108e8f02fe307))
* **cms:** write dates inside an article in the post's language ([3329c0d](https://github.com/geekitycom/cms/commit/3329c0d62e20cf0132ce6d12b4565a2842764635))


### Bug Fixes

* **cms:** block meta's ai search and user-fetch crawlers under block-all ([a85dd45](https://github.com/geekitycom/cms/commit/a85dd45f5c85648908a16ea9aa3445800e6d5e68))
* **cms:** read an indieauth client's redirect uris from its link header ([bc80255](https://github.com/geekitycom/cms/commit/bc802554d6260bc616b933db072fedddbeffa805))

## [0.12.0](https://github.com/geekitycom/cms/compare/v0.11.0...v0.12.0) (2026-10-01)


### Features

* **cms:** restyle the default theme as paper on a compiled tailwind stylesheet ([7f97d47](https://github.com/geekitycom/cms/commit/7f97d4739c79d59e335b4519b6848f412774a964))
* **cms:** restyle the default theme as paper on a compiled tailwind stylesheet ([3288d82](https://github.com/geekitycom/cms/commit/3288d829c32142617d54b3cf26cedf1453d14eb8))

## [0.11.0](https://github.com/geekitycom/cms/compare/v0.10.0...v0.11.0) (2026-09-30)


### Features

* **cms:** add a skip link, visible focus rings and table captions to the admin ([550118e](https://github.com/geekitycom/cms/commit/550118e87410a14f46803f9bfc2fff0e0a49814d))
* **cms:** make the default theme hold up under forced colours, touch and right-to-left ([73ce796](https://github.com/geekitycom/cms/commit/73ce7968bdc50f768412d33fb65f6e80f35df0f9))
* **cms:** milestone M22 accessible by default ([16995d2](https://github.com/geekitycom/cms/commit/16995d2026ef6df9a5ef6e7822b5da7f60573db1))
* **cms:** store alt text in the media library and check it before publishing ([ec2750b](https://github.com/geekitycom/cms/commit/ec2750b9880b5d62ca05c2afb628623c71159ece))
* **cms:** tie form errors to their fields for assistive technology ([a8702d2](https://github.com/geekitycom/cms/commit/a8702d204369c16d106cea1dae9635aecc9aeffe))


### Bug Fixes

* **cms:** give untitled notes and replies an h1 on their page ([37a0039](https://github.com/geekitycom/cms/commit/37a0039f8756a111deb6a95d9ac8372832e33603))

## [0.10.0](https://github.com/geekitycom/cms/compare/v0.9.0...v0.10.0) (2026-09-30)


### ⚠ BREAKING CHANGES

* **cms:** createDeliveryService and createRelayService require an actorProfiles option, and FederationContextData carries actorProfiles.
* **cms:** CommentRecords requires dataDir, readComments takes the records instead of a content directory, and comment files no longer carry author.email or notify.

### Features

* **cms:** compress text responses with brotli and gzip ([ee3041e](https://github.com/geekitycom/cms/commit/ee3041ef38a6e5224220a1131c07c821ed44a832))
* **cms:** keep commenter emails out of content files ([a1f5e0a](https://github.com/geekitycom/cms/commit/a1f5e0a1754bd01e90c5f6531972311cc251f126))
* **cms:** milestone M21 fast by default ([b3b18f9](https://github.com/geekitycom/cms/commit/b3b18f9265b83912c6a18df0c798888f97599923))
* **cms:** prefetch same-origin pages and cross-fade between them ([943ec58](https://github.com/geekitycom/cms/commit/943ec58666e44a0a9c6e5ceb58648972c70f04b3))
* **cms:** serve fingerprinted theme assets with immutable caching ([2544e40](https://github.com/geekitycom/cms/commit/2544e4088aa3b7f2056cc4fe618ed87a4bbe357f))
* **cms:** show the admin bar on the public site for signed-in users ([9e66b64](https://github.com/geekitycom/cms/commit/9e66b644462c0e4e53ab2be1c4892f4df603d37c))
* **cms:** show the admin bar on the public site for signed-in users ([cc111de](https://github.com/geekitycom/cms/commit/cc111deb03c1fea7fb4ddcb0708c8796aa623a27))


### Bug Fixes

* **cms:** fetch the first image on a page eagerly at high priority ([20b0398](https://github.com/geekitycom/cms/commit/20b0398d9992546a822d30fe8c4f258038dfb43b))
* **cms:** name and picture every fediverse actor, not only followers ([53cfb38](https://github.com/geekitycom/cms/commit/53cfb384a21ca2c0d01084a6e0bc7891145386b7))
* **cms:** name the original's bytes in image variant URLs ([4dc920c](https://github.com/geekitycom/cms/commit/4dc920c692d89005470a570190446790f1de8f69))
* **cms:** pin the admin bar to the window edges whatever the theme pads ([8c30b2d](https://github.com/geekitycom/cms/commit/8c30b2d40ced3d06904625d1ca7a8f64d1316738))
* **cms:** validate post pages by the page they render ([b6f0271](https://github.com/geekitycom/cms/commit/b6f0271d91ed48e321d2b71b0c4bed2fb8e068c4))

## [0.9.0](https://github.com/geekitycom/cms/compare/v0.8.0...v0.9.0) (2026-09-29)


### ⚠ BREAKING CHANGES

* **cms:** under https the session cookie is renamed to __Host-geekity_session, so every signed-in user is signed out once after upgrading, with a notice on the login form.
* **cms:** ConversationContext now requires contentDir, so a direct caller of createConversation must pass the site's content directory.

### Features

* **cms:** harden the admin session cookie, cross-site checks and logout ([de7255f](https://github.com/geekitycom/cms/commit/de7255fda94b2d83ccdf3e3c3a92f9cc07cc1fc0))
* **cms:** remove commenter and contact data past retention, erase on request ([c35b3c4](https://github.com/geekitycom/cms/commit/c35b3c401442627fe947091a738ddadda5043bd4))
* **cms:** scaffold a starter privacy page linked from the footer ([ad7f05f](https://github.com/geekitycom/cms/commit/ad7f05fc0b97a04181a9ad1850b4c40d05ef8121))
* **cms:** send public security headers that do not constrain themes ([a5f9e66](https://github.com/geekitycom/cms/commit/a5f9e6609dd374d3f9b63f7f83525088aec5569d))
* **cms:** serve remote avatars from the site to keep readers private ([8916062](https://github.com/geekitycom/cms/commit/89160624f2954a9b2fdbf28e80b9528033df779a))
* **cms:** serve security.txt and change-password well-known urls ([4119d5f](https://github.com/geekitycom/cms/commit/4119d5f5ef86378b150d89ae7c075f7f2af9d274))
* **cms:** show approved fediverse quotes of a post as mentions ([685703b](https://github.com/geekitycom/cms/commit/685703b4d2ae576c1f8b2f48733c9c0a75d4d93f))

## [0.8.0](https://github.com/geekitycom/cms/compare/v0.7.0...v0.8.0) (2026-09-29)


### Features

* **cms:** add a maintenance mode that answers 503 with retry-after ([64c3a6c](https://github.com/geekitycom/cms/commit/64c3a6c301ffdf47ac8b3e985fc42d82dc591d14))
* **cms:** let mastodon users quote a post and approve the quote ([e216354](https://github.com/geekitycom/cms/commit/e21635433ce61baf2ec4aee2c95fb2c8a27b0721))
* **cms:** let mastodon users quote a post and approve the quote ([7276d4e](https://github.com/geekitycom/cms/commit/7276d4e41e94b81513547d81f66120d3ad6e31ed))
* **cms:** milestone M19 stable urls and graceful failure ([3f4fde9](https://github.com/geekitycom/cms/commit/3f4fde9db5682518978855ba6cd031772a05d6ea))
* **cms:** redirect a post or page's old URL when its slug or permalink changes ([a80da3e](https://github.com/geekitycom/cms/commit/a80da3e2fe285f725fc0918be3650fd1c0ff5542))
* **cms:** replace the admin bar's sign-in line with a hoopla account menu ([821eea4](https://github.com/geekitycom/cms/commit/821eea42f53e9e27f7ee1f05bf758ae1fe895870))
* **cms:** replace the admin bar's sign-in line with a hoopla account menu ([384ba2d](https://github.com/geekitycom/cms/commit/384ba2d491136b31b9b101ef971910b9259ef5c1))
* **cms:** serve a site's declared redirects and name the cms in x-redirect-by ([743b0a6](https://github.com/geekitycom/cms/commit/743b0a60961333b0ec08382fa9fecbef71b5665b))
* **cms:** serve a themed 500 page when a request fails ([9974aa5](https://github.com/geekitycom/cms/commit/9974aa535f076362b74e866958309d2bec87620e))


### Bug Fixes

* **cms:** give every post editor field the same width, height and look ([f4bd981](https://github.com/geekitycom/cms/commit/f4bd981e89fcbc94be857e382e19b4cfc737a346))
* **cms:** give every post editor field the same width, height and look ([5ac3430](https://github.com/geekitycom/cms/commit/5ac3430aae0323fad0da7bafb472feb0745199ee))

## [0.7.0](https://github.com/geekitycom/cms/compare/v0.6.0...v0.7.0) (2026-09-23)


### ⚠ BREAKING CHANGES

* **cms:** PostType gains 'reply', and themes should head a post with the new `named` context key instead of `postType != "note"`. in-reply-to leaves the loose front matter on the theme context and becomes inReplyTo.
* **cms:** the exported postArticle is renamed postObject and returns Article | Note.

### Features

* **cms:** a post federates as a note or an article by its discovered type ([6a800ac](https://github.com/geekitycom/cms/commit/6a800ace954215f0316eafb6bafd7ecad7a91fd6))
* **cms:** a post with no title is a note, on the page and in the feeds ([e0dbd54](https://github.com/geekitycom/cms/commit/e0dbd54f205e3af39e613ce075479fa4590da633))
* **cms:** a reply shows a preview of the post it answers ([825ec88](https://github.com/geekitycom/cms/commit/825ec886ddd81f70f1131b93794402d72bbbcd47))
* **cms:** an in-reply-to post is a reply on the page, in the fediverse and by webmention ([86aaaba](https://github.com/geekitycom/cms/commit/86aaabad13a3e48a7cb102d6c5ddb43830b0647b))
* **cms:** name a reply's target in atom and json feeds ([927b953](https://github.com/geekitycom/cms/commit/927b95383838df4d5c6377f4a9762e56341659b8))


### Bug Fixes

* **cms:** give federated posts a summary so mastodon shows more than a title ([d37005f](https://github.com/geekitycom/cms/commit/d37005f40fae02479efb441727dd07e1263e03e1))

## [0.6.0](https://github.com/geekitycom/cms/compare/v0.5.0...v0.6.0) (2026-09-20)


### ⚠ BREAKING CHANGES

* **cms:** a menu item stores `rel` in place of `me: true`, and a theme reads `item.rel` where it read `item.me` — a stored `me: true` is still read and rewritten as `rel` on the next save, so no site loses a flag. The package no longer exports `MENU_ITEM_FLAGS` or `MenuItemFlag`.

### Features

* **cms:** one command that publishes the tagged version to npm ([7a66eb7](https://github.com/geekitycom/cms/commit/7a66eb72f92d73686ee2799dba4ffff10d6c2258))
* **cms:** one link line everywhere, whose trailing words are rel values ([d866ac1](https://github.com/geekitycom/cms/commit/d866ac1fd176c48d6a6c4ba4ef0279206b3d09ac))


### Bug Fixes

* **cms:** check a profile link the way a menu line is checked ([20e7bed](https://github.com/geekitycom/cms/commit/20e7beda566a22f214ed2f17fdf23d83c5f00a61))
* **cms:** draw the At a glance counts on one line ([8ec000f](https://github.com/geekitycom/cms/commit/8ec000f2d6dbbfb730d048ddfd3bfc09dac82fbb))
* **cms:** read every nav as links at the page's size ([b8dec11](https://github.com/geekitycom/cms/commit/b8dec114896b723aba94d30111d717352d11714b))
* **cms:** start the dashboard's two panels at the same height ([faee9e2](https://github.com/geekitycom/cms/commit/faee9e2e05d335e61a06ed2d6b79e0bf06342671))

## [0.5.0](https://github.com/geekitycom/cms/compare/v0.4.0...v0.5.0) (2026-09-20)


### ⚠ BREAKING CHANGES

* **cms:** `ADMIN_TEMPLATES.settingsFederation` is now `ADMIN_TEMPLATES.federationSettings`, `SETTINGS_PAGES` no longer holds the Federation page (`ALL_SETTINGS_PAGES` does), and `/admin/settings/federation` is a 301 to `/admin/federation/settings` rather than a screen.
* **cms:** `SiteSettings.navigation` is replaced by `SiteSettings.menus`, `SettingsField` no longer includes `navigation`, `SETTINGS_FIELDS.navigation` is gone, and `settingsFromForm`'s second parameter is a `CarriedSettings` object rather than an array of taxonomy redirects. No stored file changes shape.
* **cms:** a site theme that relied on the packaged shell sees three changes. The footer no longer prints RSS or the site author's profile links, so a site that wants them types them into its footer menu — the starter site and the demo both do. `bioProfile` is gone: the bio prints the note and the links wherever it appears. `bioAuthor` is no longer a contract between a layout and base.njk, so an overriding layout can no longer lose the menu.
* **cms:** a site's menu moves from the `navigation` array in content/_data/site.json to a `menus` object keyed by name, and the old key is no longer read: what was `navigation` is now `menus.primary`. Templates read `menus`, keyed by name, in place of `menu`, and an Eleventy build reads `collections.menus` in place of `collections.menu`. A theme declares the menu areas it renders in its theme.json, so `Theme` carries a required `areas`.
* **cms:** the site menu is the navigation setting alone. A page's `navigation: true` and `navigationOrder` front matter no longer put it in the menu, and the page editor's Show in navigation checkbox and Menu order box are gone; type a `Label | URL` line into Settings > Reading instead, and `Home | /` for a page served as the front page. The keys are not stripped from existing files — they become ordinary unmodelled keys and round-trip untouched. The package no longer exports navigationPages, navigationOrder, NAVIGATION_KEY or NAVIGATION_ORDER_KEY, and navigationMenu no longer takes `pages`.

### Features

* **cms:** comment as yourself when you are signed in ([737a886](https://github.com/geekitycom/cms/commit/737a88616d3de315ba4132dca8e8a03937895fc9))
* **cms:** give every menu a screen of its own ([f20148e](https://github.com/geekitycom/cms/commit/f20148eab4e82d9082179f61d7e324372d7cd61b))
* **cms:** log one line per request ([2ff7944](https://github.com/geekitycom/cms/commit/2ff7944608589a29f987ab90b9c3068fece7ec19))
* **cms:** make a menu a named thing the theme asks for ([120190a](https://github.com/geekitycom/cms/commit/120190a428ef7838bb87a29c20dcfcfdad394603))
* **cms:** make the navigation setting the only source of the menu ([d7f5a3a](https://github.com/geekitycom/cms/commit/d7f5a3a76be9d0ace273be79a756662a1c95ee9d))
* **cms:** move federation's settings under Federation ([f79ae75](https://github.com/geekitycom/cms/commit/f79ae75ec502b78fbc14210d8f8eb49a0f7925e2))
* **cms:** put the menu in the header and the site's own links in the footer ([9639d4c](https://github.com/geekitycom/cms/commit/9639d4cc094ea24dfcc857ac63f70e369ce23171))
* **cms:** rebuild the content index from the admin ([a06633e](https://github.com/geekitycom/cms/commit/a06633ee31edd5a2b57b7e29471595bca66b2bbc))


### Bug Fixes

* **cms:** give the users listing the shape every other listing has ([4d4968a](https://github.com/geekitycom/cms/commit/4d4968a736f049720daac401a4858fd6cb7b9718))
* **cms:** put search in the starter menu and say how the menu works ([4711b1c](https://github.com/geekitycom/cms/commit/4711b1c5a447c19fd68e77f906a29cd4927854a7))
* **cms:** resolve the webfinger spellings a peer actually sends ([fec6981](https://github.com/geekitycom/cms/commit/fec69810575220912ef58f6b7745cf46f08b5cab))

## [0.4.0](https://github.com/geekitycom/cms/compare/v0.3.0...v0.4.0) (2026-09-20)


### ⚠ BREAKING CHANGES

* **cms:** ADMIN_TEMPLATES, which @geekity/cms exports, now names every template under pages/, layouts/ or components/, and its `users` and `user` keys are `usersList`, `usersNew` and `usersEdit`.
* **cms:** themeDir and GEEKITY_THEME_DIR are gone; a site's theme/ becomes themes/<name>/ with a theme.json, chosen by the theme setting in content/_data/site.json.
* **cms:** the site actor is gone and /ap/ is unregistered. The actorHandle, actorType and avatar settings and the site avatar upload are removed, followers move to content/_data/federation/{username}/followers.json, and the site actor's keys and followers are retired rather than migrated: a site that federated as the site actor starts again as its users. Follower, InboxActivity, the AdminStore follower methods, deliveryTargets, followersPage and delivery.updateActor changed signature; siteActor and ACTOR_CLASSES are replaced by userActor.
* **cms:** the template context's author is a profile object rather than the front-matter string, so a theme printing {{ author }} must move to {{ author.name }}. author and inbox are reserved top-level paths, so a site using either as a taxonomy base or permalink prefix must move. createRenderer takes a users resolver.
* **cms:** home.njk's title block and body slot change, Renderer gains frontPageSlugs and renderFrontPage, navigationPages takes a second argument, and /page/N/ under a static homepage redirects to the posts page instead of serving the listing.
* **cms:** /admin/settings no longer accepts the whole-settings form; each page posts its own fields to its own URL. The settings admin template is replaced by six under admin/layouts/settings/, and mountSettings, the AVATAR_, AKISMET_ and MAIL_ names and the panels are exported from their page modules.
* **cms:** AdminSection gains children and the top-level order changed; TAG_KIND.section and CATEGORY_KIND.section are now 'posts'; adding a user moved from POST /admin/users to POST /admin/users/new.
* **cms:** RSS subscribers of a post born on this CMS see it once more as new. Its guid was the old {baseUrl}/ap/posts/{slug} object id and is now the permalink, marked isPermaLink="true"; a post carrying an activitypub.id keeps that guid, marked isPermaLink="false". Atom's entry id and JSON Feed's item id print the same object id rather than the permalink, which moves only a post carrying a stored id. All three formats now list categories as well as tags, and all three summarise with the description if there is one and an excerpt of the body if there is not.
* **cms:** a post's ActivityStreams id is now its permalink, and the /ap/posts/{slug} route is gone. A post announced under the old id, and with no activitypub.id in its file, is a new object to its followers; its RSS guid moves with it. A post whose file names an activitypub.id keeps it. postObjectId, postObjectPath, POST_OBJECT_PATH and federatedObject left the public exports.
* **cms:** postConversation, postComments, siteComments, commentCounts, commentInteractions, interactionOf and the Comment and CommentContext types are no longer exported. Use createConversation, its thread, counts and latest members, spokenIn and feedComments.
* **cms:** Conversation gained a mentions group and counts.mentions, InteractionKind gained mention and repost, CommentAuthor gained a required avatar and CommentRecord a required url. Themes or embedders that construct these types or switch exhaustively on kind must change.
* **cms:** DeliveryService.redeliver(activityId) is replaced by resend(slug); REDELIVER_PATH, redeliveryMessage, OutboundActivity, NewOutboundActivity and the AdminStore outbound-activity methods are removed; NewDelivery requires activityType, objectId and slug; the admin route moves from /admin/federation/redeliver to /admin/federation/resend; the ap_outbound table is dropped.
* **cms:** AdminStore.countUsers, listUsers, getUser, getUserById, createUser, verifyPassword, setPassword and deleteUser are removed in favour of file-backed functions exported from the admin module; User, StoredUser, CreateUserInput and DuplicateUsernameError move with them; the users table no longer exists.
* **cms:** loadActorKeyPairs takes the data directory instead of the admin store; AdminStore.listActorKeys and putActorKey and the ActorKey and NewActorKey types are removed; ACTOR_KEY_ALGORITHMS and ActorKeyAlgorithm move to the federation module; the actor_keys table no longer exists.
* **cms:** seedSiteSettings, writeSiteSettings, storeSiteSettings, settingsSiteData and the SiteSettingsSource renderer option are removed; readSiteSettings takes the content directory instead of the admin store, and the settings table no longer exists.
* **cms:** the theme `date` filter's `readable`, `html` and `year` formats render in the site's timezone instead of UTC; `iso` is unchanged.
* **cms:** `/feed.xml` and `/feed.json` are gone without redirects; `FEED_FILES` is replaced by `FEED_SEGMENTS`, `FeedFormat` gains `rss`, and `feedHref` takes a taxonomy term instead of a tag.
* **cms:** `TAG_SEGMENT` and `CATEGORY_SEGMENT` are replaced by `DEFAULT_TAXONOMY_BASES`; `termHref`, `tagHref`, `categoryHref` and `feedHref` take the bases as a required trailing argument, and `partials/tags.njk` must be imported `with context`.

### Features

* **cms:** a shipped front page with recent posts, and archive pages by month ([6d7fa55](https://github.com/geekitycom/cms/commit/6d7fa55582212ae1324dbb5b7b63c3ee60bf0288))
* **cms:** accept native comments with moderation, per-post switch and auto-close ([9b917d7](https://github.com/geekitycom/cms/commit/9b917d7ec08f856845eed72f2b030e60d9fccebf))
* **cms:** add a /healthz health check that answers 503 when the site cannot serve ([67c3447](https://github.com/geekitycom/cms/commit/67c34476488566137ce40d266a61e2e1cea1ad1b))
* **cms:** add a media screen that lists, uploads and deletes files under content/uploads ([3302381](https://github.com/geekitycom/cms/commit/3302381ea18e38482c3900ba5501e226d052c60d))
* **cms:** add categories as a second taxonomy alongside tags ([7b87811](https://github.com/geekitycom/cms/commit/7b87811ced65249444a97507abb96aef72a1dc18))
* **cms:** advertise an rssCloud/WebSub notify server and ping it on publish ([1580240](https://github.com/geekitycom/cms/commit/1580240a0e592eafaffc937c5c7cf5aa93dd844e))
* **cms:** appearance screen that lists the site's themes and activates one ([dac3d83](https://github.com/geekitycom/cms/commit/dac3d835a7bc4117c217d35ef3afe7a6e5f69c64))
* **cms:** batch pending-comment notices into an hourly or daily digest ([8da199f](https://github.com/geekitycom/cms/commit/8da199fc69e1961f6228a2d28ffd6e82f56bf9c9))
* **cms:** check native comments and webmentions with Akismet when a key is set ([a172e70](https://github.com/geekitycom/cms/commit/a172e70d6468d6daf9efed220895b4e4438f0a30))
* **cms:** choose what the homepage displays, with an optional posts page ([f87ebab](https://github.com/geekitycom/cms/commit/f87ebabe419ad7f835fbd2af47f24355be95553b))
* **cms:** derive image variants with sharp and render uploads as responsive pictures ([744823b](https://github.com/geekitycom/cms/commit/744823b91a6ace572278c3cc0d238cc28baa75f1))
* **cms:** email moderators about pending comments and commenters about replies ([a29dac0](https://github.com/geekitycom/cms/commit/a29dac0f01f09bf1db8e7e75b423787d0bfecdfd))
* **cms:** federate posts under their permalink ([323b704](https://github.com/geekitycom/cms/commit/323b7047cc9bdcc48c3ede95deb91599ded85dc6))
* **cms:** full-text search over posts and pages ([4238216](https://github.com/geekitycom/cms/commit/42382165b813f5260e6797ac58269eaa418b115b))
* **cms:** full-text search over posts and pages ([c440807](https://github.com/geekitycom/cms/commit/c44080780296cbfcf9c24b2bd42b8a587fe9086c))
* **cms:** give each user an edit page of their own ([baee3d8](https://github.com/geekitycom/cms/commit/baee3d8c017b3bf61a7fbaa9021b14118a7be823))
* **cms:** give every admin section children and mark the landing child ([c837c14](https://github.com/geekitycom/cms/commit/c837c14b361b9505f7475d84605f5759aabe3ff7))
* **cms:** give every user a profile, an archive and feeds at /author/{username}/ ([6033ff3](https://github.com/geekitycom/cms/commit/6033ff3c2d27485e21625bcee465044ae9b5a1d0))
* **cms:** highlight code on the client with a self-hosted highlight.js bundle ([3997746](https://github.com/geekitycom/cms/commit/3997746b6c9108f107a0971911f991695338d916))
* **cms:** hold future-dated posts as scheduled and publish them on time ([aa14180](https://github.com/geekitycom/cms/commit/aa14180e66884bd2a88bf7845329b9b1ef6b9aa3))
* **cms:** honour a user's stored actor id, and serve them under it ([b917173](https://github.com/geekitycom/cms/commit/b917173c8de64bb238555f961c68b5999065e86f))
* **cms:** import a WordPress ActivityPub actor's keys, ids and followers ([ecb8612](https://github.com/geekitycom/cms/commit/ecb86127c85b03981b7c200ca8124a27998aeaed))
* **cms:** keep the actor's key pairs as JWK files under data/keys ([799192b](https://github.com/geekitycom/cms/commit/799192bf7eb47b9591ae484fa57c14df6b40feee))
* **cms:** keep users in data/users.json and treat sessions as a cache ([dbf3952](https://github.com/geekitycom/cms/commit/dbf3952a41ffd409d8dbff103185ad66c81def5b))
* **cms:** key every feed by the post's object id, with one set of terms and one summary ([bbd992f](https://github.com/geekitycom/cms/commit/bbd992ff348385040f9d992ea73cd47ea40e9ca3))
* **cms:** listings as an h-feed of feed items with excerpt, date and categories ([c8ffdfc](https://github.com/geekitycom/cms/commit/c8ffdfc1ed52236f4322bc7df3390cd47068eb86))
* **cms:** make content/_data/site.json the source of truth for settings ([6639a82](https://github.com/geekitycom/cms/commit/6639a82af9e44781a23666a7ae3dca17443a7687))
* **cms:** make every user an actor at their author URL ([ba8db33](https://github.com/geekitycom/cms/commit/ba8db330011ea29dd75b4f7e564ddbce946b7e8d))
* **cms:** make tag and category bases settings defaulting to /tag/ and /category/ ([c285ab8](https://github.com/geekitycom/cms/commit/c285ab823ec5d65f7ed39c63963302f7851bbedd))
* **cms:** manage tags and categories with rename, merge and delete ([9bf6cab](https://github.com/geekitycom/cms/commit/9bf6caba92be50082ffc06b24d3430370cbc37bc))
* **cms:** meta tags, icons from the site avatar and a JSON-LD graph in the head ([04eaab4](https://github.com/geekitycom/cms/commit/04eaab4eaac6649c90c5d10d33bc8dbe93b29628))
* **cms:** milestone M15 default theme ([2abb7cb](https://github.com/geekitycom/cms/commit/2abb7cb340f64d0b608f8b8d9f0fd28737995119))
* **cms:** milestone M16 docker distribution ([e35f728](https://github.com/geekitycom/cms/commit/e35f7281db1a575abd8783a6089242c26f09f0e4))
* **cms:** name a site's themes and choose one in site.json ([52fc56b](https://github.com/geekitycom/cms/commit/52fc56b791d476c69a3e189f5e9cd817bb4f0e7b))
* **cms:** page shell and stylesheet in the andrewshell.org design ([e266156](https://github.com/geekitycom/cms/commit/e266156669046c891baeec84c8f6a343a3bdef37))
* **cms:** post and page as the blog-post entry with a bio h-card ([e7f1c33](https://github.com/geekitycom/cms/commit/e7f1c338b1d08a73283d8e2160f6dbf66a1c9ccd))
* **cms:** publish followers and the inbox log as files under content/_data/federation ([0a81e2f](https://github.com/geekitycom/cms/commit/0a81e2f0acbf904fef3102705fe0fe8b55adc980))
* **cms:** put the site author, a summary, neighbours and recent posts on the context ([9ffa962](https://github.com/geekitycom/cms/commit/9ffa9620d820314d0b744fd782c098203eff6955))
* **cms:** reactions as facepiles and comments in the source markup ([9429be8](https://github.com/geekitycom/cms/commit/9429be8db71729a21bda43e2ab65756cc7ca3fe4))
* **cms:** read every conversation through one Conversation module ([67af02c](https://github.com/geekitycom/cms/commit/67af02cf13c016e65893d15a18a2c682a31247b0))
* **cms:** rebuild the database from the files on boot and add geekity rebuild ([b0961a3](https://github.com/geekitycom/cms/commit/b0961a31615ba06e97f5b5f7edcd507f9c84cf4e))
* **cms:** recover a forgotten password by email ([c387b99](https://github.com/geekitycom/cms/commit/c387b990aeeaa53ce0d5bf222b59a0c513ab100d))
* **cms:** remove the quick draft from the dashboard ([1b740e8](https://github.com/geekitycom/cms/commit/1b740e886e85f472f762e09f6ea26754d58d5a34))
* **cms:** render a site menu from a navigation setting and opted-in pages ([8689ec0](https://github.com/geekitycom/cms/commit/8689ec0648243bd0b593a5750cd691306de2a677))
* **cms:** resend the current state of a post instead of replaying a stored activity ([8022695](https://github.com/geekitycom/cms/commit/8022695596c56378b14f8381b3a00964916a51e6))
* **cms:** seed an empty content directory with the starter site on serve when asked to ([86ef55d](https://github.com/geekitycom/cms/commit/86ef55d8614731ba4933d4f3e918e7afe02860bc))
* **cms:** send email through a mail service with Brevo and SMTP providers ([a708da8](https://github.com/geekitycom/cms/commit/a708da800e5052e749d4e0d6cb3f2429780d5354))
* **cms:** send webmentions on publish and receive them into the comment thread ([1ec1e04](https://github.com/geekitycom/cms/commit/1ec1e0452749b3cc081345c43be07d21b250756a))
* **cms:** serve comments feeds built from ActivityPub replies ([411ce38](https://github.com/geekitycom/cms/commit/411ce380b36e85f956901342a2c81ed4e1d0f375))
* **cms:** serve sitemap.xml and robots.txt ([9ff6509](https://github.com/geekitycom/cms/commit/9ff65099c55e7b56370da3444690fe5da54e5a95))
* **cms:** serve the WordPress ActivityPub paths behind a switch ([e4752b5](https://github.com/geekitycom/cms/commit/e4752b54de9c90134de8d4c65ad780bb08116919))
* **cms:** serve WordPress feed URLs with RSS 2.0 at /feed/ ([243d584](https://github.com/geekitycom/cms/commit/243d584f20bbbd1d08f8667b6b53277b177fc32c))
* **cms:** show fediverse replies, likes and boosts under a post ([8bb757d](https://github.com/geekitycom/cms/commit/8bb757d8f835cb18e31d3850b1e466b84d681c9a))
* **cms:** split the settings screen into six pages under Settings ([44156ef](https://github.com/geekitycom/cms/commit/44156ef2bb5dfcca8304c16d38492a3f7c3af1a9))
* **cms:** store dates as UTC instants and render them in the site's timezone ([176ae94](https://github.com/geekitycom/cms/commit/176ae942192dceb864d6661eecddaf05d0dcdbaf))
* **cms:** style the comments and messages screens ([ef48c10](https://github.com/geekitycom/cms/commit/ef48c108e12807374e9163253e570e745c7d9eff))
* **cms:** subscribe to Mastodon-style relays and deliver public activities to them ([9544068](https://github.com/geekitycom/cms/commit/9544068550c5cfbb7d33fd803c5d0b5f7e61898e))
* **cms:** take messages from a contact form on a page ([8505b4d](https://github.com/geekitycom/cms/commit/8505b4d1b6cfbaa7bc693259d2c586c457b2d43b))
* **cms:** throttle admin sign-ins and send security headers ([b264819](https://github.com/geekitycom/cms/commit/b26481935541e5f5532992ab343f0562bc09316d))
* **release:** add a script that builds and pushes the multi-arch docker image to ghcr.io ([6e7f501](https://github.com/geekitycom/cms/commit/6e7f501a6c9b80e0cfab7538aed618956b8a17db))


### Bug Fixes

* **cms:** drop the divider above the first settings heading ([b791b27](https://github.com/geekitycom/cms/commit/b791b275fab81966603d43358be30d1ec7566b91))
* **cms:** head the notice switches with whose they are, and hide them until there is an address ([22fd644](https://github.com/geekitycom/cms/commit/22fd644a7dc43554bc34feebfeb48e6a7a08ea27))
* **cms:** keep the notice switches back until the site can send mail ([6e357d2](https://github.com/geekitycom/cms/commit/6e357d2f253508e643c22902fd1205e833faf65e))
* **cms:** notice a same-size rewrite of site.json inside one clock tick ([dc65434](https://github.com/geekitycom/cms/commit/dc65434f2ab00196cca32f8ea1e9c52913455d12))
* **cms:** notice a site.json rewrite inside one mtime tick ([e09dc81](https://github.com/geekitycom/cms/commit/e09dc815dbe62d7794f84f9d070c0c9199ab8323))
* **cms:** release a scheduled post whose moment passed while it was saved ([368bdf0](https://github.com/geekitycom/cms/commit/368bdf0e43f81ad6ff6ba5a41eadc6eecceebb52))
* **cms:** render each editor preview into a fresh iframe ([daa18d5](https://github.com/geekitycom/cms/commit/daa18d53f07b6f0dc6fffccacef5b16f62020e20))
* **cms:** show only the chosen provider's mail credential fields ([add3f08](https://github.com/geekitycom/cms/commit/add3f086be74d4b8f48bd0a6911db25e48c89ea7))
* **cms:** stop the default theme heading the home page twice ([aa4dfe3](https://github.com/geekitycom/cms/commit/aa4dfe356a796b4c71855b97ed8e1973e10a62f1))
* **cms:** write the admin's form fields out of one macro ([30d3ac5](https://github.com/geekitycom/cms/commit/30d3ac518e749f90382b1a4ec39cc1c4e86f7190))


### Code Refactoring

* **cms:** reorganize the admin templates into pages, layouts and components ([b01c762](https://github.com/geekitycom/cms/commit/b01c76214b53f03923069903d00e8974522dad81))

## [0.3.0](https://github.com/geekitycom/cms/compare/v0.2.0...v0.3.0) (2026-09-03)


### Features

* **cms:** add a site avatar that serves as the actor icon ([bb65c11](https://github.com/geekitycom/cms/commit/bb65c11e15bfaaf1beb1891886267b4f8f6d27bc))
* **cms:** add fedify site actor with key pairs, webfinger, and nodeinfo ([f4870d9](https://github.com/geekitycom/cms/commit/f4870d9ece032a6036f96a80ca3c0ae79f48f73f))
* **cms:** add the admin federation screen with redeliver ([13ee727](https://github.com/geekitycom/cms/commit/13ee72723f963984aac07a19fc33dff51985cbd4))
* **cms:** deliver create, update, and delete for posts to followers ([83310c0](https://github.com/geekitycom/cms/commit/83310c0f068dbcc5c9d06d8ad0f2123a9f2506d4))
* **cms:** handle follows in the inbox and serve followers from sqlite ([e7f4808](https://github.com/geekitycom/cms/commit/e7f4808746b4cf8c4f08ae273acbe15e1dca1fc2))
* **cms:** serve posts as activitystreams articles and page the outbox ([3d0de4b](https://github.com/geekitycom/cms/commit/3d0de4bdef01860fdca2f20a92468781e11b733d))

## [0.2.0](https://github.com/geekitycom/cms/compare/v0.1.1...v0.2.0) (2026-09-03)


### Features

* **cms:** add admin auth with users, sessions, login, setup, and csrf ([7d5a6e3](https://github.com/geekitycom/cms/commit/7d5a6e301baa3c45cd036f0775f450e6412c37ad))
* **cms:** add geekity user add to create an admin from the cli ([4f63116](https://github.com/geekitycom/cms/commit/4f6311616ae08708e9762688c8fc0c4338349e42))
* **cms:** add the admin shell and dashboard ([c9a3d62](https://github.com/geekitycom/cms/commit/c9a3d620d885f4d8358b03a8362822957d6c92fb))
* **cms:** add the pages list and editor ([5bc0ca2](https://github.com/geekitycom/cms/commit/5bc0ca21fdb3f21fba9df19c38a1d1b8cd6911de))
* **cms:** add the posts list and editor with trash and restore ([91453c5](https://github.com/geekitycom/cms/commit/91453c5af0d68912bcda97ff3fb40c99f626949f))
* **cms:** add the settings screen with a site.json mirror ([dc87d24](https://github.com/geekitycom/cms/commit/dc87d2431783e24a2d75e0dbc056383d09b61f5d))
* **cms:** add the users screen with add, change password, and delete ([6789aee](https://github.com/geekitycom/cms/commit/6789aee17f18eed5af0728fc067aaf7fffda9cd8))
* **cms:** enhance the editor with codemirror, preview, and uploads ([de957fc](https://github.com/geekitycom/cms/commit/de957fc6e82fe43f6722d9373148fd5efc3087cd))

## [0.1.1](https://github.com/geekitycom/cms/compare/v0.1.0...v0.1.1) (2026-09-03)


### Bug Fixes

* **cms:** require node 24, move to pnpm 11, and write pnpm settings for new sites ([1de00b3](https://github.com/geekitycom/cms/commit/1de00b31a24b4ab6851cb3e8d6f115b5f8e94ac2))

## 0.1.0 (2026-09-03)


### Features

* **cms:** add public api hooks and geekity init and sync commands ([9fb7c4e](https://github.com/geekitycom/cms/commit/9fb7c4ef0369f97a206e5d8bc5f539c705a8d669))
* **cms:** add sqlite content index with typed query api ([704b99b](https://github.com/geekitycom/cms/commit/704b99b03877f37ad434a16cbcf00806b30c7353))
* **cms:** build the m1 foundation ([cc0bff2](https://github.com/geekitycom/cms/commit/cc0bff24756fc41db35f3868b8cfc532c456eaaf))
* **cms:** negotiate html, markdown, and json for every content url ([a8adc48](https://github.com/geekitycom/cms/commit/a8adc48fd152a21b6f6b8fcdca4b185a9ce7afd0))
* **cms:** parse and write 11ty-compatible markdown documents ([6f65d14](https://github.com/geekitycom/cms/commit/6f65d14635afe1e1181cdccf5e6b0751f8aefdef))
* **cms:** render the public site with a default nunjucks theme ([dabfa06](https://github.com/geekitycom/cms/commit/dabfa065addd28325c6c06ac0174ff9e5a0bbcf6))
* **cms:** serve atom and json feeds for posts ([d7836a8](https://github.com/geekitycom/cms/commit/d7836a870c03a8eabd0dbfe3eb2359ed67fba9cc))
* **cms:** sync the content directory into the index on boot and on change ([400660a](https://github.com/geekitycom/cms/commit/400660aadc455b322a7d3c7c8f558a58b35f71e6))
