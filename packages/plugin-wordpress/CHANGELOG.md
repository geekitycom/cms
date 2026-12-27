# Changelog

## [0.18.2](https://github.com/geekitycom/cms/compare/plugin-wordpress-v0.18.1...plugin-wordpress-v0.18.2) (2026-12-27)


### Bug Fixes

* **cms:** sign personal inbox reads with the published key id ([0af67b9](https://github.com/geekitycom/cms/commit/0af67b9854fd7fba16596d56e7204d1d79706410))
* **plugin-wordpress:** sign inbox reads with the published key id ([94b06c7](https://github.com/geekitycom/cms/commit/94b06c724664dbf6b27883b25aa6605af22b8dd0))

## [0.18.1](https://github.com/geekitycom/cms/compare/plugin-wordpress-v0.18.0...plugin-wordpress-v0.18.1) (2026-12-27)


### Bug Fixes

* **cms:** accept a create only when its note belongs to its sender ([f5e82e5](https://github.com/geekitycom/cms/commit/f5e82e54dd99092e8322f7dafdc7c9f829380262))
* **cms:** bound the fediverse inbox log and append to it ([dac639e](https://github.com/geekitycom/cms/commit/dac639ea4eaac14eb51bbd821c8788cff2522528))
* **cms:** bound the fediverse inbox log and write it durably ([e19196d](https://github.com/geekitycom/cms/commit/e19196de5e6e9ce558222ae80e17fe3e35fbb255))
* **cms:** honour fediverse withdrawals and edits in any order ([9571c7d](https://github.com/geekitycom/cms/commit/9571c7d078031cb006f0636064170445bda86683))
* **cms:** refresh followers and tidy what remote accounts send ([be104bc](https://github.com/geekitycom/cms/commit/be104bc71f9e299b804aba01efa0d859ea6e23b4))
* **cms:** refresh followers, check quotes and read replies named by id ([50c6e7f](https://github.com/geekitycom/cms/commit/50c6e7f707430b8ad10c811c8b676888f9ee57b2))
* **plugin-wordpress:** handle an undo each time it arrives ([bb76f0e](https://github.com/geekitycom/cms/commit/bb76f0ed468039b4e0cea3086a907890330a0c8e))
* **plugin-wordpress:** tell two accounts' activities with one id apart ([c29afdc](https://github.com/geekitycom/cms/commit/c29afdcb5af70c362ffca0601826973f9c1ff091))

## [0.18.0](https://github.com/geekitycom/cms/compare/plugin-wordpress-v0.17.0...plugin-wordpress-v0.18.0) (2026-12-26)


### ⚠ BREAKING CHANGES

* **cms:** addressHash is no longer in content/_data/comments. It is stored beside the commenter's email in data/comments.

### Bug Fixes

* **cms:** keep the address hash out of the published comment file ([66c9478](https://github.com/geekitycom/cms/commit/66c947874d08b65c6fc9f5a35a2043f620612ee2))
* **plugin-wordpress:** bring imported comments back from a post outside the export ([e83db32](https://github.com/geekitycom/cms/commit/e83db3233c72a650b2915ed932c831e6e3e74466))
* **plugin-wordpress:** put imported comments back on the post the export lists ([ec34e5b](https://github.com/geekitycom/cms/commit/ec34e5b949abf9301727375994a5822ef14c2784))

## [0.17.0](https://github.com/geekitycom/cms/compare/plugin-wordpress-v0.16.0...plugin-wordpress-v0.17.0) (2026-12-19)


### Features

* **cms:** link a blogroll and refresh the opml lists on demand ([be5dcdd](https://github.com/geekitycom/cms/commit/be5dcdd48a868f0dad08409aa1c90236fc6d9813))
* **cms:** link a blogroll and refresh the opml lists on demand ([eb8ca72](https://github.com/geekitycom/cms/commit/eb8ca72c8ba10c74fd28277c6681ec906f827e18))

## [0.16.0](https://github.com/geekitycom/cms/compare/plugin-wordpress-v0.15.1...plugin-wordpress-v0.16.0) (2026-12-08)


### Features

* **cms:** share each post with a card drawn from its words and picture ([5e356e5](https://github.com/geekitycom/cms/commit/5e356e5562bba98c5e37ea770fa0c8c1750bdec6))

## [0.15.1](https://github.com/geekitycom/cms/compare/plugin-wordpress-v0.15.0...plugin-wordpress-v0.15.1) (2026-11-22)


### Bug Fixes

* **deps:** update fedify to 2.4.6 and patch vulnerable transitive deps ([d41318e](https://github.com/geekitycom/cms/commit/d41318e67d4b37bef33a5afea509c51e9f0709bb))

## [0.15.0](https://github.com/geekitycom/cms/compare/plugin-wordpress-v0.14.1...plugin-wordpress-v0.15.0) (2026-11-21)


### Features

* **cms:** choose notices on a settings notifications page ([a1bbf58](https://github.com/geekitycom/cms/commit/a1bbf58b435659e4dc32f31ad56bc2947690c21c))
* **cms:** list every batched notice in the hourly and daily digest ([fed1131](https://github.com/geekitycom/cms/commit/fed1131e8ee49fb716c639bad8eb7a085a2caeb9))
* **cms:** tell admins when a comment or reply goes public without review ([1a614da](https://github.com/geekitycom/cms/commit/1a614da10439d2a2a8dd7406378ff1335313bf23))

## [0.14.1](https://github.com/geekitycom/cms/compare/plugin-wordpress-v0.14.0...plugin-wordpress-v0.14.1) (2026-11-21)


### Bug Fixes

* **cms:** record accepted webmentions before answering and check them from the record ([62c6f3b](https://github.com/geekitycom/cms/commit/62c6f3b029f9a5a1ec044c0822db4f846b4ced74))

## [0.14.0](https://github.com/geekitycom/cms/compare/plugin-wordpress-v0.13.0...plugin-wordpress-v0.14.0) (2026-11-17)


### Features

* **cms:** serve FollowSpec following.opml from a subscription list ([1302fb8](https://github.com/geekitycom/cms/commit/1302fb8ff66ec179d7466f925ff66a150c5a1e02))

## [0.13.0](https://github.com/geekitycom/cms/compare/plugin-wordpress-v0.12.0...plugin-wordpress-v0.13.0) (2026-10-30)


### ⚠ BREAKING CHANGES

* @geekity/cms, @geekity/md2gemini and the plugin packages now require Node 26 or newer.

### Build System

* require Node 26, the active LTS, and drop Node 24 ([7a7f2d8](https://github.com/geekitycom/cms/commit/7a7f2d8b8d88b2071033418218c4982224d6cc58))

## [0.12.0](https://github.com/geekitycom/cms/compare/plugin-wordpress-v0.11.0...plugin-wordpress-v0.12.0) (2026-10-28)


### Features

* **cms:** store and check an hCaptcha site key and secret on Settings &gt; Discussion ([6cdd6d3](https://github.com/geekitycom/cms/commit/6cdd6d3b05e88d3801e27959ad094a0746f63606))

## [0.11.0](https://github.com/geekitycom/cms/compare/plugin-wordpress-v0.10.0...plugin-wordpress-v0.11.0) (2026-10-25)


### Features

* **cms:** record every MCP tool call and limit calls per token ([14760cf](https://github.com/geekitycom/cms/commit/14760cf169594225c2fe9c7ec31c8c8dd9e54c32))

## [0.10.0](https://github.com/geekitycom/cms/compare/plugin-wordpress-v0.9.0...plugin-wordpress-v0.10.0) (2026-10-23)


### Features

* **cms:** keep a long-lived self-signed certificate for gemini ([623f3af](https://github.com/geekitycom/cms/commit/623f3af88e7ddbd04d3de9245b39b7daa2b11631))

## [0.9.0](https://github.com/geekitycom/cms/compare/plugin-wordpress-v0.8.0...plugin-wordpress-v0.9.0) (2026-10-23)


### Features

* **cms:** download a chosen Google Fonts family into data/fonts and serve it from the site ([a0a09bd](https://github.com/geekitycom/cms/commit/a0a09bd592bef1c82656316901f6004a1307c33d))
* **cms:** keep a per-user autosave copy of an editor form under data/autosave ([d387538](https://github.com/geekitycom/cms/commit/d3875384abdadd9f55c499472e9d1142c9fc2877))


### Bug Fixes

* **plugin-wordpress:** name the CMS Geekity CMS in import labels ([83c757a](https://github.com/geekitycom/cms/commit/83c757a66147d7a7e80ba556f48231952f764d5e))

## [0.8.0](https://github.com/geekitycom/cms/compare/plugin-wordpress-v0.7.1...plugin-wordpress-v0.8.0) (2026-10-21)


### Features

* **cms:** record follower changes and chart followers on the dashboard ([c707988](https://github.com/geekitycom/cms/commit/c7079886806383db1616ef18354d1d8ab4398fcb))

## [0.7.1](https://github.com/geekitycom/cms/compare/plugin-wordpress-v0.7.0...plugin-wordpress-v0.7.1) (2026-10-20)


### Bug Fixes

* **plugin-wordpress:** name the repository so npm can verify provenance ([670d26c](https://github.com/geekitycom/cms/commit/670d26c7248cdb71d528ba697b9573ed6a6271f2))

## [0.7.0](https://github.com/geekitycom/cms/compare/plugin-wordpress-v0.6.1...plugin-wordpress-v0.7.0) (2026-10-20)


### Features

* **cms:** look up a review item from its ISBN, DOI or link ([29652f4](https://github.com/geekitycom/cms/commit/29652f4e07aedb75a34b9705c26fdffae413095a))
* **plugin-wordpress:** log refused deliveries at the compatibility inboxes ([933875c](https://github.com/geekitycom/cms/commit/933875c6406eb6190b4637fcae897ace2d3c03ad))

## [0.6.1](https://github.com/geekitycom/cms/compare/plugin-wordpress-v0.6.0...plugin-wordpress-v0.6.1) (2026-10-19)


### Bug Fixes

* **plugin-wordpress:** remove imported comments that left WordPress on a rerun ([4b8f36b](https://github.com/geekitycom/cms/commit/4b8f36be88e41ae8025c55ecbf4ebea477c45477))
* **plugin-wordpress:** sign follower fetches so authorized-fetch servers answer ([9ac1047](https://github.com/geekitycom/cms/commit/9ac1047f3c4d591735869719dedc53386a0f9f3a))

## [0.6.0](https://github.com/geekitycom/cms/compare/plugin-wordpress-v0.5.0...plugin-wordpress-v0.6.0) (2026-10-18)


### Features

* **cms:** add @geekity/cms/config so a site config loads without the whole CMS ([b61a063](https://github.com/geekitycom/cms/commit/b61a063a29a80dd51be7c5230c3df49f73aa582c))


### Bug Fixes

* **plugin-wordpress:** turn a Jetpack contact form into contact: true ([c06d552](https://github.com/geekitycom/cms/commit/c06d552b0544ef1eb86edd3ba78d506f787970e2))

## [0.5.0](https://github.com/geekitycom/cms/compare/plugin-wordpress-v0.4.0...plugin-wordpress-v0.5.0) (2026-10-15)


### ⚠ BREAKING CHANGES

* **cms:** a plugin names every file it keeps through host.data in a `data` field on its definition (kept, rebuildable or credential). host.data.read and update throw on an undeclared file, and PluginDataFolder.path is removed. The testing helper pluginDataFolder takes the plugin instead of its name.
* **cms:** PluginFederationContext.outbox(username) and .followers(username) return Promise<PluginCollection<…> | undefined>; await them before reading totalItems, firstCursor, lastCursor or a page.

### Features

* **cms:** a census test fails on any data file a site writes without a declaration ([1d853c2](https://github.com/geekitycom/cms/commit/1d853c21ab315b7a39f7c6264524e8e113d48dfd))
* **cms:** geekity export writes a tar.gz of the kept files with a manifest ([e992983](https://github.com/geekitycom/cms/commit/e992983afd73b6016871e957ff31755735c0acea))
* **cms:** geekity import restores an export and installs its plugins from npm ([3f158c3](https://github.com/geekitycom/cms/commit/3f158c3b018744282d8642423f58124bd6efea39))
* **cms:** plugins declare their data files, and an undeclared file is refused ([91319f1](https://github.com/geekitycom/cms/commit/91319f1c3a44487f93fceff23e057918dc9a942b))
* **cms:** return promises from the plugin federation outbox and followers ([02eeafc](https://github.com/geekitycom/cms/commit/02eeafcba58e588854375d244c1c6827342f417f))


### Bug Fixes

* **plugin-wordpress:** target host api 2 ([dc41cde](https://github.com/geekitycom/cms/commit/dc41cdeb85566971bae518cb9b25f9657eeb5972))

## [0.4.0](https://github.com/geekitycom/cms/compare/plugin-wordpress-v0.3.0...plugin-wordpress-v0.4.0) (2026-10-12)


### ⚠ BREAKING CHANGES

* **cms:** openAdminStore, intakeComment, addComment, updateComment, deleteComment, pluginSite, pluginDataFolder and documentContent, and the types OpenAdminStoreOptions, IntakeCommentOptions, CommentIntakeOutcome, CommentOrigin, ProposedComment and NewComment, are no longer exported from @geekity/cms. Tests that build a host import them from the new test-only entry @geekity/cms/testing.

### Features

* **cms:** add a test-only @geekity/cms/testing entry for building a host ([7e4ff28](https://github.com/geekitycom/cms/commit/7e4ff283e12c43feb4a4c0233c2091675c44c089))


### Bug Fixes

* **cms:** keep the site base path in email and reset links ([c27443c](https://github.com/geekitycom/cms/commit/c27443cdc2343537ba6c93ea57255ecc3b8059d1))
* **plugin-wordpress:** decode HTML entities in imported names and titles ([a808f36](https://github.com/geekitycom/cms/commit/a808f3645f78fa1a149b9d2bcd24f59a98ee5562))
* **plugin-wordpress:** slug, serialize and write imports through core helpers ([514a6ee](https://github.com/geekitycom/cms/commit/514a6ee6c3e63bf7a81bca9cad2dad0665d55529))

## [0.3.0](https://github.com/geekitycom/cms/compare/plugin-wordpress-v0.2.0...plugin-wordpress-v0.3.0) (2026-10-11)


### ⚠ BREAKING CHANGES

* **cms:** comment ids, anchors, /comment/ and /replies/ URLs are 16-hex keys, re-keyed at boot; openAdminStore no longer takes baseUrl, and ConversationReader.replyNamed returns the entry rather than its id.

### Features

* **cms:** give every comment and repliable item one 16-hex key ([047b78f](https://github.com/geekitycom/cms/commit/047b78f6dab1e9dcb020164f73ac8a5d94d31a61))
* **cms:** show a redelivered or backfilled copy of an imported fediverse comment once ([7d58df2](https://github.com/geekitycom/cms/commit/7d58df2d225adbac5020dca4eba3e55f78e51d1a))
* **plugin-wordpress:** attribute comments written signed in to the site user by login ([b9bf223](https://github.com/geekitycom/cms/commit/b9bf223149cb45045092efd75c12bf85e338e09d))
* **plugin-wordpress:** give imported fediverse comments their actor's avatar and id ([d7d75d4](https://github.com/geekitycom/cms/commit/d7d75d4dbd39a27d87c44ecec9bd53e0ac6b9f5c))
* **plugin-wordpress:** mark imported comments migrated and key them by their origin ([aa39239](https://github.com/geekitycom/cms/commit/aa3923953f214fd4a031ed369b565b26a2f1aa90))


### Bug Fixes

* **plugin-wordpress:** point the static front page's ?p= and ?page_id= redirects at / ([4e5bf46](https://github.com/geekitycom/cms/commit/4e5bf4697ba8792e21324b34a675745b12976786))

## [0.2.0](https://github.com/geekitycom/cms/compare/plugin-wordpress-v0.1.1...plugin-wordpress-v0.2.0) (2026-10-09)


### Features

* **plugin-wordpress:** import a wordpress export into the content directory ([811425d](https://github.com/geekitycom/cms/commit/811425dbb01a1738ca82424f84d6a3249ec588fc))
* **plugin-wordpress:** import wordpress comments, webmentions and fediverse reactions ([dc5efca](https://github.com/geekitycom/cms/commit/dc5efca2fa022e77f620ecda7ca05dbae9ad20dd))
* **plugin-wordpress:** import wordpress media to /uploads/ and redirect old media urls ([1e8b033](https://github.com/geekitycom/cms/commit/1e8b0338c2de377699111ea1cd18ed5706b6a43f))
* **plugin-wordpress:** import wordpress posts and pages with their urls, dates, terms and ids ([ff371e6](https://github.com/geekitycom/cms/commit/ff371e6016728f49f306fe756af6c8b44af93913))
* **plugin-wordpress:** redirect wordpress ?p=, ?page_id=, old slugs and attachment pages ([cba3915](https://github.com/geekitycom/cms/commit/cba39154a5f81d16c7043267ed3955f2853b1085))

## [0.1.1](https://github.com/geekitycom/cms/compare/plugin-wordpress-v0.1.0...plugin-wordpress-v0.1.1) (2026-10-09)


### Bug Fixes

* **plugin-wordpress:** accept any later 0.x core ([18511bd](https://github.com/geekitycom/cms/commit/18511bdc8d719f82d32cd713e51c408d1049baf5))

## 0.1.0 (2026-10-08)


### Features

* **plugin-wordpress:** serve the WordPress ActivityPub paths as a plugin ([4d069ac](https://github.com/geekitycom/cms/commit/4d069ac4dc7a56675c6bfac6b085d71d674f7663))


### Bug Fixes

* **cms:** keep a flash queued on a draining worker and make plugin route order irrelevant ([459aa01](https://github.com/geekitycom/cms/commit/459aa01693c43b93c840be86dd99d1bd4f6cdded))
