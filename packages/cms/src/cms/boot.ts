import type { DatabaseSync } from 'node:sqlite';

import {
  adminStoreOwning,
  migrateActorKeysToFiles,
  migrateSettingsToFile,
  migrateUsersToFile,
  openAdminDatabase,
} from '../admin/index.ts';
import type { AdminStore } from '../admin/index.ts';
import { autosaveCopies } from '../autosave/index.ts';
import { databaseFile, rebuildingIfOutdated } from '../cache.ts';
import {
  createAkismetChecker,
  createHcaptchaChallenge,
  migrateCommentEmails,
  migrateCommentFiles,
  migrateCommentKeys,
  rebuildCommentIndexes,
} from '../comments/index.ts';
import type { CommentRecords } from '../comments/index.ts';
import { isResolvedConfig, resolveConfig } from '../config.ts';
import type { GeekityConfig, ResolvedConfig } from '../config.ts';
import { openContentStore } from '../content/index.ts';
import type { ContentStore } from '../content/index.ts';
import {
  assertActorKeysUsable,
  backfillDeleted,
  migrateFederationToFiles,
  rebuildFederationIndexes,
} from '../federation/index.ts';
import type { InstalledPlugin, PluginRegistry } from '../plugins/registry.ts';
import { migratePluginSettings } from '../plugins/migrate-settings.ts';
import { sitePluginRegistry } from '../plugins/site-registry.ts';
import { latchDevModeOn } from '../settings/dev-mode.ts';
import { createSettings, SITE } from '../site/namespace.ts';
import { effectiveBaseUrl } from '../site/settings.ts';
import type { SettingsRegistry } from '../settings/types.ts';
import { listUsers } from '../site/users.ts';
import { createSiteDataSource, permalinkBases } from '../theme/site-data.ts';

export interface Booted {
  readonly resolved: ResolvedConfig;
  readonly plugins: PluginRegistry;
  readonly store: ContentStore;
  readonly admin: AdminStore;
  readonly commentRecords: CommentRecords;
  readonly settings: SettingsRegistry;
  /** The inbox logs that still hold a note a moderator deleted. */
  readonly refusedIn: readonly string[];
  /** The accounts that deleted themselves and still have older lines in the log. */
  readonly deletedWithLines: readonly string[];
}

export function boot(
  config: GeekityConfig | ResolvedConfig,
  folderPlugins: readonly InstalledPlugin[] | undefined,
): Booted {
  const configured = isResolvedConfig(config) ? config : resolveConfig(config);
  const settings = createSettings({ config: configured });
  if (configured.devMode) latchDevModeOn(settings);

  const { store, admin, adminDb } = rebuildingIfOutdated(configured.dataDir, () =>
    openBothStoresOrNeither(configured),
  );

  // A site upgrading from the version that kept its settings in SQLite has
  // rows nothing would read again: they become content/_data/site.json here,
  // once, and the table goes. A site that has already been
  // through it does nothing but check.
  migrateSettingsToFile(adminDb, configured.contentDir);

  migratePluginSettings({
    contentDir: configured.contentDir,
    dataDir: configured.dataDir,
    log: (line) => {
      console.log(line);
    },
  });

  const resolved = withFormDefences(configured, settings);
  let plugins: PluginRegistry;
  try {
    plugins = sitePluginRegistry(resolved, folderPlugins ?? [], settings);
  } catch (error) {
    admin.close();
    store.close();
    throw error;
  }

  // And the same for its actor's key pairs, which become JWK files under
  // data/keys. This is the migration that must not fail: an actor whose
  // private key is lost is one every follower stops being able to verify, so
  // the rows are written out before the table is dropped, and a file that is
  // already there always wins.
  migrateActorKeysToFiles(adminDb, resolved.dataDir);

  // And the accounts, which become data/users.json. The ids come with them, so
  // a session the database already holds still names the person it was made
  // for, and the file wins where there already is one.
  migrateUsersToFile(adminDb, resolved.dataDir);

  // And the log of what the inbox was told, which becomes
  // content/_data/federation/inbox/{yyyy}-{mm}.jsonl. Unlike the three above,
  // no table is dropped: `ap_inbox` and `followers` stay as indexes of the
  // files, which is why the rebuild is next and runs on every boot rather than
  // once. The site actor's followers are not migrated: it was replaced with
  // one actor per user, and nobody inherits a follow made with somebody
  // who no longer exists.
  const federation = { admin, contentDir: resolved.contentDir, dataDir: resolved.dataDir };
  migrateFederationToFiles(federation);
  const { refusedIn, deletedWithLines } = rebuildFederationIndexes(federation);

  // And the Deletes sent before objectIds.json kept them, so a post they
  // tombstoned comes back under a fresh id. The delivery log is a cache a
  // rebuild throws away, so this is only as good as the log is on the first
  // boot that runs it; from then on the file holds them.
  backfillDeleted(resolved.contentDir, admin.listDeletedObjectIds());

  // And the comments: the files are brought up to date first, then the index
  // is rebuilt from them, on every boot for the same reason the federation one
  // is.
  const commentRecords = { admin, contentDir: resolved.contentDir, dataDir: resolved.dataDir };
  migrateCommentEmails(commentRecords);
  migrateCommentKeys(commentRecords);
  migrateCommentFiles(commentRecords, {
    now: resolved.now(),
    wikiBase: permalinkBases(createSiteDataSource(resolved).read()).wiki,
  });
  rebuildCommentIndexes(commentRecords);

  // And, once the files are the whole story, that every user's keys are
  // readable. This is the one thing here that can stop a boot: an actor that
  // publishes no key is one no follower can verify, and Fedify would serve
  // exactly that rather than complain. A minute of downtime with the file
  // named is the better failure. A user who has never federated has no key
  // files at all, which is not damage and does not stop anything.
  for (const user of listUsers(resolved.dataDir)) {
    assertActorKeysUsable(resolved.dataDir, user.username);
  }

  autosaveCopies(resolved.dataDir).prune(resolved.now());

  return { resolved, plugins, store, admin, commentRecords, settings, refusedIn, deletedWithLines };
}

function withFormDefences(resolved: ResolvedConfig, settings: SettingsRegistry): ResolvedConfig {
  return Object.freeze({
    ...resolved,
    // Akismet, when the site has not named a checker of its own. A
    // config that names one wins outright, because a site that has written a
    // checker meant it; this is the one the settings screen turns on with a key
    // rather than a deployment.
    //
    // Built whether or not there is an `akismet.key`: it reads the key on
    // every call, so a key pasted into the settings screen filters the
    // next comment and a key removed stops filtering at once, neither of them
    // needing a restart. With no key it sends nothing anywhere.
    commentChecker:
      resolved.commentChecker ??
      createAkismetChecker({
        settings,
        // Read when a comment arrives rather than now, so a change of language on
        // the settings screen reaches Akismet without a restart either.
        language: () => settings.get(SITE.language),
      }),
    formChallenge:
      resolved.formChallenge ??
      createHcaptchaChallenge({
        settings,
        baseUrl: async () => effectiveBaseUrl(resolved, await settings.values(SITE)),
        now: resolved.now,
      }),
  });
}

function openBothStoresOrNeither(resolved: ResolvedConfig): {
  store: ContentStore;
  admin: AdminStore;
  adminDb: DatabaseSync;
} {
  const { dataDir, baseUrl, now } = resolved;
  const store = openContentStore({ dataDir, baseUrl, now });
  try {
    const adminDb = openAdminDatabase(dataDir, now);
    return { store, admin: adminStoreOwning(adminDb, databaseFile(dataDir), now), adminDb };
  } catch (error) {
    store.close();
    throw error;
  }
}
