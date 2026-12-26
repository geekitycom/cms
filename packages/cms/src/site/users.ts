import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

import { adminTheme } from './admin-theme.ts';
import type { AdminTheme } from './admin-theme.ts';
import { dashboardLayout, isEmpty } from './dashboard-layout.ts';
import type { DashboardLayout } from './dashboard-layout.ts';
import { writingGoals } from './writing-goals.ts';
import type { WritingGoals } from './writing-goals.ts';
import { readFileIfPresentSync, updateFileAtomically } from '../files/atomic.ts';
import {
  deliveryMode,
  notificationEvent,
  withNotification,
  withNotificationMode,
} from './notification-preferences.ts';
import { systemClock } from '../util/clock.ts';
import { messageOf } from '../util/errors.ts';
import { isLinkUrl, relText } from './navigation.ts';
import { authorHref } from '../content/authors.ts';
import { absoluteUrl } from '../util/url.ts';
import { hashPassword, passwordHashIsCurrent, verifyPasswordHash } from './passwords.ts';
import { USERS, dataPath, fileToken } from '../files/data-files.ts';

/**
 * Who may sign in: `data/users.json`, and everything that reads or writes it.
 *
 * Every piece of irreducible state lives in a file, and a login is
 * as irreducible as state gets — an account cannot be derived from anything,
 * and a site that lost its users would fall back into first-run setup with the
 * door open to whoever reached it first. So the file is the truth and the
 * database is a cache: `data/geekity.db` may be deleted at rest, and the next
 * boot still knows exactly who may sign in.
 *
 * It lives in `data/` rather than `content/`, unlike `site.json`, because
 * `content/` is published with the site and in git, and an argon2 hash is not
 * something to hand a reader or a mirror. The file is written 0600 for the
 * same reason; it sits directly in `dataDir`, so there is no private directory
 * around it to lean on.
 */

/** The permissions the file is written with: nobody but the site's own user. */
export const USERS_FILE_MODE = 0o600;

/** Where the users file lives for a given data directory. */
export function usersFile(dataDir: string): string {
  return dataPath(dataDir, USERS);
}

/** An admin user. There is one role, so there is nothing else to say about one. */
export interface User {
  /** Its id, stable for the life of the user, and what a session names. */
  readonly id: number;
  /**
   * A random name for this one person, never handed to anybody else. Absent
   * for a user written before uids existed; nothing fills it in.
   */
  readonly uid?: string | undefined;
  /** Login name, unique and compared case sensitively. */
  readonly username: string;
  /**
   * Where the site can reach this person, or `undefined` when nobody has said.
   *
   * Optional on purpose: a login is a username and a password, and a site that
   * never sends email has no use for this. What it buys is a password that can
   * be recovered without a shell, and somewhere to send the notices an admin
   * would otherwise have to go looking for. Not unique, and not a second login
   * name: it is only ever matched against by the forgot-password form, which
   * answers the same either way.
   */
  readonly email?: string | undefined;
  /**
   * Which notices this user has turned off, when they have turned any off.
   *
   * Absent for almost everybody, because it holds only what somebody actually
   * changed: an event nothing says anything about is at the default
   * `src/site/notification-preferences.ts` gives it, which is what lets a new
   * notice start working without anybody visiting the Notifications page. Keyed by
   * event name, so adding an event adds no field here.
   */
  readonly notifications?: Readonly<Record<string, boolean>> | undefined;
  /**
   * How often each notice arrives, for the events that offer a choice and the
   * users who have made one.
   *
   * A second map beside {@link User.notifications} rather than a widening of
   * it, because the two answer different questions — whether, and how often —
   * and a user who wants no notice at all is not a user with a delivery mode.
   * Absent for almost everybody, on the same rule: each event names its own
   * default mode and the default is never written down. Keyed by event name, so
   * adding an event adds no field here either.
   */
  readonly notificationModes?: Readonly<Record<string, string>> | undefined;
  /**
   * The built-in DaisyUI theme this user draws the admin in, when they have
   * picked one. Absent means they follow the system, and the
   * default is never written down.
   */
  readonly adminTheme?: AdminTheme | undefined;
  /**
   * How this user arranged the dashboard's widget cards, when they have
   * changed anything. Absent means the default arrangement.
   */
  readonly dashboardLayout?: DashboardLayout | undefined;
  readonly writingGoals?: WritingGoals | undefined;
  /**
   * What the public site says about this person, when somebody has filled any
   * of it in.
   *
   * A user is an actor at their author URL, so the URL has to
   * be a page before it can be an actor, and a page needs something to say.
   * Absent for a user nobody has written a profile for, on the rule the two
   * maps above follow: the file holds what somebody actually filled in, and a
   * user with no profile still has an archive under their username.
   */
  readonly profile?: UserProfile | undefined;
  /**
   * The ActivityStreams id this person was published under somewhere else,
   * when they were.
   *
   * This is identity rather than cache: a follower's server
   * keys the account by it for as long as the follow lasts, and a document
   * served under it with a different `id` reads as a different person, not as
   * a moved one. So a site arriving from another server keeps the
   * `https://example.com/?author=2` its followers already hold, for the life
   * of the user.
   *
   * The CMS never mints one — a user born here is an actor at their author URL
   * and has no second name to keep — and no screen writes one: it arrives with
   * the import or is typed into the file by hand. The whole URL is
   * stored, query string and all, because that is what has to be matched.
   */
  readonly actorId?: string | undefined;
  readonly sessionsValidAfter?: string | undefined;
  /** When the user was created, as an ISO 8601 instant. */
  readonly createdAt: string;
}

/**
 * One thing a profile points at: somewhere else this person is.
 *
 * A label and a URL rather than a bare URL, because the label is what a theme
 * prints and what an ActivityPub `attachment` calls the property.
 */
export interface ProfileLink {
  /** What the link says. */
  readonly label: string;
  /** Where it goes. */
  readonly href: string;
  /**
   * The `rel` values typed after the URL, as one string, or absent when none
   * were.
   *
   * What was typed and only that. `rel="me"` is added to every profile link
   * when it is published, which is what the box is for, so a link that says
   * nothing here is still rendered `rel="me"` and one that says `me` is
   * rendered it once.
   */
  readonly rel?: string | undefined;
}

/**
 * The public face of a user: what their archive is headed with and what their
 * actor will carry.
 *
 * Every field is optional, and one that is empty is not stored at all: a
 * profile is something somebody chose to write, and a user who has written
 * none of it is not a user with four empty strings.
 */
export interface UserProfile {
  /** The name to print instead of the username, when they gave one. */
  readonly displayName?: string | undefined;
  /** Their given names, when they split their name themselves. */
  readonly givenName?: string | undefined;
  /** Their family name, on the same terms as {@link givenName}. */
  readonly familyName?: string | undefined;
  /** A few sentences about them. */
  readonly bio?: string | undefined;
  /** A picture, as the path or URL it is served at. */
  readonly avatar?: string | undefined;
  /**
   * What they do, when they said: the line a theme prints under the name in a
   * bio, and the `jobTitle` of the JSON-LD `Person` it emits.
   */
  readonly jobTitle?: string | undefined;
  /** Where they are, as they wrote it: "Madison, Wisconsin", "Somewhere wet". */
  readonly location?: string | undefined;
  /** Somewhere else they are, in the order they listed them. */
  readonly links?: readonly ProfileLink[] | undefined;
}

/** A user with the field no screen may render: its password hash. */
export interface StoredUser extends User {
  /** The PHC-encoded argon2id hash. */
  readonly passwordHash: string;
}

/** What {@link createUser} is given. */
export interface CreateUserInput {
  /** Which site's users file to add to. */
  dataDir: string;
  /** The name they will sign in with. Compared exactly, as it always was. */
  username: string;
  /** The plain password. It is hashed on the way in and never stored. */
  password: string;
  /** Where to reach them. Left off, or empty, is a user with no email. */
  email?: string | undefined;
  /** When the account is created. Defaults to the system clock. */
  now?: Date | undefined;
  /** Add the user only while the file holds nobody, as first-run setup does. */
  onlyIfNoUsers?: boolean | undefined;
}

/**
 * The one name no new user can take: a user's fediverse files live in a
 * directory named after them, and the directory `inbox` holds the site's log.
 */
export const RESERVED_USERNAME = 'inbox';

/** What is wrong with {@link RESERVED_USERNAME} as a username, or `undefined` for any other name. */
export function reservedUsernameProblem(username: string): string | undefined {
  if (fileToken(username) !== RESERVED_USERNAME) return undefined;
  return `The site keeps its inbox log under the name "${RESERVED_USERNAME}". Pick another name.`;
}

/** Thrown for a name {@link reservedUsernameProblem} refuses. */
export class ReservedUsernameError extends Error {
  override readonly name = 'ReservedUsernameError';
}

/** Thrown when a username is already taken. Usernames are the login key. */
export class DuplicateUsernameError extends Error {
  override readonly name = 'DuplicateUsernameError';
  /** The name that was already in use. */
  readonly username: string;

  constructor(username: string) {
    super(`A user named "${username}" already exists.`);
    this.username = username;
  }
}

/**
 * Thrown for a name a deleted user's fediverse account held. Its followers'
 * servers know the actor by it, and its key files and follower records stay
 * on disk: a new person under that name would sign with the old key and reach
 * the old followers.
 */
export class RetiredUsernameError extends DuplicateUsernameError {
  constructor(username: string) {
    super(username);
    this.message =
      `"${username}" belonged to a deleted user whose fediverse account still has its keys ` +
      `and followers on disk. Pick another name.`;
  }
}

/**
 * Every user, by name, without password hashes.
 *
 * Sorted by code unit rather than by locale, which is how the `ORDER BY
 * username` over a `BINARY` column this replaces sorted them: a listing that
 * changed order with the server's locale would be a listing nobody could
 * describe.
 */
export function listUsers(dataDir: string): User[] {
  return readUsersFile(dataDir)
    .users.map(withoutHash)
    .sort((one, other) =>
      one.username < other.username ? -1 : one.username > other.username ? 1 : 0,
    );
}

/**
 * The site's first account: the lowest id, which is the one the first run
 * made.
 *
 * The site has no actor of its own, only its users, and two things still
 * have to be somebody's: a relay subscription, which is an instance-wide
 * agreement rather than one person's, and a post whose `author` names nobody
 * this site knows. Both fall to the first account, because a site's first
 * account is the one that has always existed and the only one that can be
 * chosen without asking. `undefined` before anybody has signed up, which is
 * first-run setup and federates nothing.
 */
export function primaryUser(dataDir: string): User | undefined {
  return readUsersFile(dataDir)
    .users.map(withoutHash)
    .reduce<User | undefined>(
      (lowest, user) => (lowest === undefined || user.id < lowest.id ? user : lowest),
      undefined,
    );
}

/** How many users exist. Zero is what puts the admin into first-run setup. */
export function countUsers(dataDir: string): number {
  return readUsersFile(dataDir).users.length;
}

/**
 * One user with its password hash, or `undefined`. For auth, not for screens.
 */
export function findUser(dataDir: string, username: string): StoredUser | undefined {
  return readUsersFile(dataDir).users.find((user) => user.username === username);
}

/** The user behind a session's `userId`, or `undefined`. */
export function findUserById(dataDir: string, id: number): User | undefined {
  const found = readUsersFile(dataDir).users.find((user) => user.id === id);
  return found === undefined ? undefined : withoutHash(found);
}

/** Who a session, reset link or token was issued to. */
export interface IssuedTo {
  readonly userId: number;
  readonly userUid?: string | undefined;
  readonly issuedAt?: string | undefined;
}

/**
 * The user `issued` names, when the file still holds that same person under
 * its id: the uids must match, and one issued with none matches only a user
 * who has none.
 */
export function userIssuedTo(dataDir: string, issued: IssuedTo): User | undefined {
  const user = findUserById(dataDir, issued.userId);
  if (user === undefined || user.uid !== issued.userUid) return undefined;
  const { sessionsValidAfter } = user;
  if (
    sessionsValidAfter !== undefined &&
    issued.issuedAt !== undefined &&
    Date.parse(issued.issuedAt) < Date.parse(sessionsValidAfter)
  ) {
    return undefined;
  }
  return user;
}

/**
 * The user a forgot-password form named, by either of the two things somebody
 * might type: their username or their email address.
 *
 * The username is compared exactly, because that is how logging in compares it
 * and a second, looser rule would let one person's name match another's
 * account. The email is folded to lower case on both sides, because an address
 * is case-insensitive in practice and nobody remembers how they capitalised
 * one. A user is matched by username first, so a site where somebody's address
 * happens to be another person's username still resolves the way logging in
 * would. The empty string matches nobody, however many users have no email.
 */
export function findUserByIdentifier(dataDir: string, identifier: string): User | undefined {
  const wanted = identifier.trim();
  if (wanted === '') return undefined;

  const { users } = readUsersFile(dataDir);
  const folded = wanted.toLowerCase();
  const found =
    users.find((user) => user.username === wanted) ??
    users.find((user) => user.email !== undefined && user.email.toLowerCase() === folded);

  return found === undefined ? undefined : withoutHash(found);
}

/** Thrown when first-run setup is asked to add a user to a site that has one. */
export class SetupClosedError extends Error {
  override readonly name = 'SetupClosedError';

  constructor() {
    super('This site already has a user, so setup is closed.');
  }
}

/**
 * Hash the password and add the user to the file.
 *
 * Throws {@link DuplicateUsernameError} when the name is taken, or differs
 * from a taken one only by case or punctuation: such names share a key file
 * under `data/keys`, and fediverse servers treat handles that differ only by
 * case as one account; and {@link RetiredUsernameError} when a deleted user's
 * fediverse account held it. Throws {@link SetupClosedError} when
 * `onlyIfNoUsers` is set and the file already holds somebody. Both checks are
 * inside the write, not before it, which is what makes the first the rule the
 * `UNIQUE` index used to be: two requests adding at the same moment queue
 * behind one another on the file, so the second one reads the first one's work
 * and is refused.
 *
 * Throws {@link ReservedUsernameError} for the name the site keeps for itself.
 */
export async function createUser(input: CreateUserInput): Promise<User> {
  const reserved = reservedUsernameProblem(input.username);
  if (reserved !== undefined) throw new ReservedUsernameError(reserved);
  const hash = await hashPassword(input.password);
  const email = (input.email ?? '').trim();
  let created: StoredUser | undefined;

  await write(input.dataDir, (contents) => {
    if (input.onlyIfNoUsers === true && contents.users.length > 0) {
      throw new SetupClosedError();
    }
    const folded = fileToken(input.username);
    const taken = contents.users.find((user) => fileToken(user.username) === folded);
    if (taken !== undefined) throw new DuplicateUsernameError(taken.username);
    if (contents.retired?.includes(folded) === true) throw new RetiredUsernameError(input.username);
    created = {
      id: contents.nextId,
      uid: randomUUID(),
      username: input.username,
      // Absent rather than empty, so a user with no email has no key for one
      // and the file says only what somebody actually filled in.
      ...(email === '' ? {} : { email }),
      passwordHash: hash,
      createdAt: (input.now ?? systemClock()).toISOString(),
    };
    return { ...contents, users: [...contents.users, created], nextId: contents.nextId + 1 };
  });

  // `write` either threw or ran the callback, so this is only unreachable.
  if (created === undefined) throw new Error('The user was not written.');
  return withoutHash(created);
}

export type UserChange = Partial<Omit<StoredUser, 'id' | 'uid' | 'username' | 'createdAt'>>;

export async function updateUser(
  dataDir: string,
  userId: number,
  change: (user: StoredUser, everyone: readonly StoredUser[]) => UserChange,
): Promise<boolean> {
  let found = false;

  await write(dataDir, (contents) => ({
    ...contents,
    users: contents.users.map((user) => {
      if (user.id !== userId) return user;
      found = true;
      // A key the change sets to `undefined` is dropped by JSON.stringify on
      // the way to disk, which is how an optional field comes off the file.
      return { ...user, ...change(user, contents.users) };
    }),
  }));

  return found;
}

/**
 * Hash a new password and put it on a user, replacing the old one. Returns
 * `false` when there is no such user.
 */
export async function setUserPassword(input: {
  /** Which site's users file to write. */
  dataDir: string;
  /** Whose password. */
  userId: number;
  /** The new plain password, hashed on the way in. */
  password: string;
  now: Date;
}): Promise<boolean> {
  // Hashed before the write rather than inside it, so a hash that throws
  // leaves the stored one alone.
  const hash = await hashPassword(input.password);
  const sessionsValidAfter = input.now.toISOString();
  return updateUser(input.dataDir, input.userId, () => ({
    passwordHash: hash,
    sessionsValidAfter,
  }));
}

/**
 * Put an email address on a user, or take the one they had off.
 *
 * The empty string is how an address is removed, so one form field can do
 * both: a box somebody cleared means "I do not want to be emailed", and there
 * is nothing else it could mean. Returns `false` when there is no such user.
 * The address is stored as it was typed, capitals and all — it is what a
 * message is addressed to, and only the matching is case-insensitive.
 */
export async function setUserEmail(input: {
  /** Which site's users file to write. */
  dataDir: string;
  /** Whose address. */
  userId: number;
  /** The address, or the empty string to remove it. */
  email: string;
}): Promise<boolean> {
  const email = input.email.trim();
  return updateUser(input.dataDir, input.userId, () => ({
    email: email === '' ? undefined : email,
  }));
}

/**
 * Write a user's profile, replacing whatever was there.
 *
 * The whole profile at once rather than a field at a time, because that is
 * what the form on the users screen submits: four boxes and a Save, and a
 * field somebody cleared is a field they no longer want. {@link cleanProfile}
 * drops the empties, so a profile with nothing left in it leaves the user with
 * no `profile` key rather than with an empty object. Returns whether the
 * stored profile changed, so `false` both when there is no such user and when
 * the save left it as it was.
 */
export async function setUserProfile(input: {
  /** Which site's users file to write. */
  dataDir: string;
  /** Whose profile. */
  userId: number;
  /** Everything the profile should say from now on. */
  profile: UserProfile;
}): Promise<boolean> {
  const profile = cleanProfile(input.profile);
  let changed = false;
  await updateUser(input.dataDir, input.userId, (user) => {
    changed = !isDeepStrictEqual(user.profile, profile);
    return { profile };
  });
  return changed;
}

export function profileVersion(profile: UserProfile | undefined): string {
  return createHash('sha256')
    .update(JSON.stringify(profile ?? null))
    .digest('hex');
}

export type ProfileEdit =
  | { readonly outcome: 'stale' }
  | { readonly outcome: 'saved'; readonly user: User; readonly changed: boolean };

export async function editUserProfile(input: {
  dataDir: string;
  userId: number;
  version: string;
  changes: UserProfile;
}): Promise<ProfileEdit> {
  let stale = false;
  let changed = false;
  const found = await updateUser(input.dataDir, input.userId, (user) => {
    if (profileVersion(user.profile) !== input.version) {
      stale = true;
      return {};
    }
    const profile = cleanProfile({ ...user.profile, ...input.changes });
    changed = !isDeepStrictEqual(user.profile, profile);
    return { profile };
  });
  const user = found ? findUserById(input.dataDir, input.userId) : undefined;
  if (user === undefined) throw new Error(`There is no user ${String(input.userId)}.`);
  return stale ? { outcome: 'stale' } : { outcome: 'saved', user, changed };
}

/**
 * A profile with the empties taken out, or `undefined` when nothing is left.
 *
 * Trimming here rather than at the form is what makes a hand-edited file and a
 * saved one read the same: a bio of three spaces is a bio nobody wrote, and a
 * link with no URL is not somewhere this person is.
 */
export function cleanProfile(profile: UserProfile): UserProfile | undefined {
  const displayName = (profile.displayName ?? '').trim();
  const givenName = (profile.givenName ?? '').trim();
  const familyName = (profile.familyName ?? '').trim();
  const bio = (profile.bio ?? '').trim();
  const avatar = (profile.avatar ?? '').trim();
  const jobTitle = (profile.jobTitle ?? '').trim();
  const location = (profile.location ?? '').trim();
  const links = (profile.links ?? [])
    .map((link) => {
      // The rel values go through the same normaliser a menu item's do, so a
      // hand-edited file and a saved box store one spelling.
      const rel = relText([link.rel ?? '']);
      return { label: link.label.trim(), href: link.href.trim(), ...(rel === '' ? {} : { rel }) };
    })
    // A link needs somewhere to go; a label it does not have is the URL again,
    // because a list of blank links is worse than a list of bare addresses.
    .filter((link) => isLinkUrl(link.href))
    .map((link) => (link.label === '' ? { ...link, label: link.href } : link));

  const cleaned: UserProfile = {
    ...(displayName === '' ? {} : { displayName }),
    ...(givenName === '' ? {} : { givenName }),
    ...(familyName === '' ? {} : { familyName }),
    ...(bio === '' ? {} : { bio }),
    ...(isAvatarUrl(avatar) ? { avatar } : {}),
    ...(jobTitle === '' ? {} : { jobTitle }),
    ...(location === '' ? {} : { location }),
    ...(links.length === 0 ? {} : { links }),
  };

  return Object.keys(cleaned).length === 0 ? undefined : cleaned;
}

const ANY_SITE = 'https://site.invalid/';

export function isAvatarUrl(avatar: string): boolean {
  return isLinkUrl(avatar) && resolvesOnAnySite(avatar);
}

function resolvesOnAnySite(path: string): boolean {
  return URL.canParse(path, ANY_SITE);
}

/**
 * Turn one notice on or off for one user.
 *
 * The map holds only what somebody changed, so this writes through
 * {@link withNotification} and drops the key altogether when the answer is the
 * default again. An event this version has never heard of changes nothing:
 * there would be no switch to reach it with and no sender to read it. Returns
 * `false` when there is no such user.
 */
export async function setUserNotification(input: {
  /** Which site's users file to write. */
  dataDir: string;
  /** Whose preference. */
  userId: number;
  /** Which notice, by its name in the registry. */
  event: string;
  /** Whether they want it. */
  on: boolean;
}): Promise<boolean> {
  return updateUser(input.dataDir, input.userId, (user) => ({
    notifications: withNotification(user.notifications, input.event, input.on),
  }));
}

/**
 * Say how often one notice reaches one user.
 *
 * The twin of {@link setUserNotification}, and it writes on the same rule:
 * through {@link withNotificationMode}, which drops the key when the answer is
 * the default again, when the mode is one this version does not know, and when
 * the event does not offer a choice at all. So a form submitting nonsense
 * leaves the file saying nothing rather than saying something unreachable.
 * Returns `false` when there is no such user.
 */
export async function setUserNotificationMode(input: {
  /** Which site's users file to write. */
  dataDir: string;
  /** Whose preference. */
  userId: number;
  /** Which notice, by its name in the registry. */
  event: string;
  /** How often they want it. */
  mode: string;
}): Promise<boolean> {
  return updateUser(input.dataDir, input.userId, (user) => ({
    notificationModes: withNotificationMode(user.notificationModes, input.event, input.mode),
  }));
}

export async function setUserNotifications(input: {
  dataDir: string;
  userId: number;
  choices: readonly { event: string; on: boolean; mode?: string | undefined }[];
}): Promise<boolean> {
  return updateUser(input.dataDir, input.userId, (user) => {
    let notifications = user.notifications;
    let notificationModes = user.notificationModes;
    for (const { event, on, mode } of input.choices) {
      notifications = withNotification(notifications, event, on);
      if (mode !== undefined)
        notificationModes = withNotificationMode(notificationModes, event, mode);
    }
    return { notifications, notificationModes };
  });
}

/**
 * Set the theme a user draws the admin in, or take it off with `undefined`,
 * which leaves them following the system. Returns `false` when there is no
 * such user.
 */
export async function setUserAdminTheme(input: {
  /** Which site's users file to write. */
  dataDir: string;
  /** Whose theme. */
  userId: number;
  /** The theme, or `undefined` to follow the system. */
  theme: AdminTheme | undefined;
}): Promise<boolean> {
  return updateUser(input.dataDir, input.userId, () => ({ adminTheme: input.theme }));
}

/**
 * Save how a user arranged the dashboard. A layout that changes nothing takes
 * the field off. Returns `false` when there is no such user.
 */
export async function setUserDashboardLayout(input: {
  dataDir: string;
  userId: number;
  layout: DashboardLayout;
}): Promise<boolean> {
  const layout = isEmpty(input.layout) ? undefined : input.layout;
  return updateUser(input.dataDir, input.userId, () => ({ dashboardLayout: layout }));
}

export async function setUserWritingGoals(input: {
  dataDir: string;
  userId: number;
  goals: WritingGoals;
}): Promise<boolean> {
  return updateUser(input.dataDir, input.userId, () => ({ writingGoals: input.goals }));
}

/**
 * Thrown when the id being set already belongs to somebody else.
 *
 * Two accounts answering to one actor id is two people with one identity,
 * which is not something to pick a winner for, so the write stops and says
 * whose it is.
 */
export class ConflictingActorIdError extends Error {
  override readonly name = 'ConflictingActorIdError';
  /** The user who already has it. */
  readonly username: string;

  constructor(username: string, what: string) {
    super(`${what} already belongs to "${username}".`);
    this.username = username;
  }
}

export class InvalidActorIdError extends Error {
  override readonly name = 'InvalidActorIdError';

  constructor(actorId: string) {
    super(`The actor id ${actorId} is not an absolute http(s) URL.`);
  }
}

/**
 * Write the actor id a user was published under elsewhere.
 *
 * The only writer of the field, and it is not a screen: a stored actor id is
 * identity for the life of the account, and identity is not
 * something a form should be able to retype. A plugin's import command is
 * what calls this.
 *
 * The id has to be unique across the file, and the check is inside the write
 * for the reason {@link createUser}'s duplicate check is: it is a rule about
 * the file rather than about one user. Returns whether the id
 * changed, so a second run with the same id reports nothing new.
 */
export async function setUserActorId(input: {
  /** Which site's users file to write. */
  dataDir: string;
  baseUrl: string;
  /** Whose record, by login name. */
  username: string;
  /** The id they were published under, query string and all. */
  actorId: string;
}): Promise<boolean> {
  const actorId = storedActorIdFrom(input.actorId);
  if (actorId === undefined) throw new InvalidActorIdError(input.actorId);
  const mine = findUser(input.dataDir, input.username);
  if (mine === undefined) throw new UnknownUserError(input.username);
  let changed = false;

  const found = await updateUser(input.dataDir, mine.id, (user, everyone) => {
    const holder = everyone.find(
      (other) => other.id !== user.id && answersTo(other, actorId, input.baseUrl),
    );
    if (holder !== undefined) {
      throw new ConflictingActorIdError(holder.username, `The actor id ${actorId}`);
    }
    changed = user.actorId !== actorId;
    return { actorId };
  });
  if (!found) throw new UnknownUserError(input.username);

  return changed;
}

function answersTo(user: StoredUser, actorId: string, baseUrl: string): boolean {
  return user.actorId === actorId || absoluteUrl(authorHref(user.username), baseUrl) === actorId;
}

/** Thrown when a command names a user this site does not have. */
export class UnknownUserError extends Error {
  override readonly name = 'UnknownUserError';
  /** The name that was asked for. */
  readonly username: string;

  constructor(username: string) {
    super(`This site has no user named "${username}".`);
    this.username = username;
  }
}

/** Why a user could not be removed. */
export type UserRemovalRefusal = 'only-user' | 'own-account';

/** Thrown when removing a user would break a rule about who the site keeps. */
export class UserRemovalRefusedError extends Error {
  override readonly name = 'UserRemovalRefusedError';
  /** Which rule the removal would have broken. */
  readonly reason: UserRemovalRefusal;
  /** Whose removal was refused. */
  readonly username: string;

  constructor(reason: UserRemovalRefusal, username: string) {
    super(
      reason === 'only-user'
        ? `"${username}" is the only user and cannot be removed.`
        : `"${username}" cannot remove their own account.`,
    );
    this.reason = reason;
    this.username = username;
  }
}

/**
 * Take a user out of the file. Returns whether they were there.
 *
 * Throws {@link UserRemovalRefusedError} rather than leave the site with
 * nobody or let `signedInAs` remove themselves.
 */
export async function removeUserRecord(input: {
  dataDir: string;
  userId: number;
  /** The user asking for the removal, when it is a person. */
  signedInAs?: number | null | undefined;
  beforeRemoval?: ((userId: number) => void | Promise<void>) | undefined;
  /** Whether the user's name is retired with them, so nobody new can take it. */
  retire?: ((user: User) => boolean) | undefined;
}): Promise<boolean> {
  let deleted = false;

  await write(input.dataDir, async (contents) => {
    const target = contents.users.find((user) => user.id === input.userId);
    deleted = target !== undefined;
    if (target === undefined) return contents;
    if (contents.users.length <= 1) {
      throw new UserRemovalRefusedError('only-user', target.username);
    }
    if (target.id === input.signedInAs) {
      throw new UserRemovalRefusedError('own-account', target.username);
    }
    await input.beforeRemoval?.(target.id);
    const users = contents.users.filter((user) => user.id !== input.userId);
    if (input.retire?.(withoutHash(target)) !== true) return { ...contents, users };
    const retired = [...new Set([...(contents.retired ?? []), fileToken(target.username)])];
    return { ...contents, users, retired };
  });

  return deleted;
}

/**
 * The user, when the password is theirs; `undefined` when it is not, or when
 * there is no such user. The two failures are deliberately indistinguishable.
 */
export async function verifyUserPassword(
  dataDir: string,
  username: string,
  password: string,
): Promise<User | undefined> {
  const user = findUser(dataDir, username);
  if (user === undefined) {
    // Hash anyway, so a missing user and a wrong password take the same time
    // and the login form does not become a user enumerator.
    await verifyPasswordHash(await dummyPasswordHash(), password);
    return undefined;
  }
  if (!(await verifyPasswordHash(user.passwordHash, password))) return undefined;
  if (!passwordHashIsCurrent(user.passwordHash)) await rehash(dataDir, user, password);
  return withoutHash(user);
}

async function rehash(dataDir: string, user: StoredUser, password: string): Promise<void> {
  const passwordHash = await hashPassword(password);
  try {
    await updateUser(dataDir, user.id, (current) =>
      current.passwordHash === user.passwordHash ? { passwordHash } : {},
    );
  } catch (error) {
    console.warn(`Could not store a new password hash for ${user.username}:`, error);
  }
}

/** A user as a screen may render it: everything but the hash. */
function withoutHash(user: StoredUser): User {
  return {
    id: user.id,
    ...(user.uid === undefined ? {} : { uid: user.uid }),
    username: user.username,
    ...(user.email === undefined ? {} : { email: user.email }),
    ...(user.notifications === undefined ? {} : { notifications: user.notifications }),
    ...(user.notificationModes === undefined ? {} : { notificationModes: user.notificationModes }),
    ...(user.adminTheme === undefined ? {} : { adminTheme: user.adminTheme }),
    ...(user.dashboardLayout === undefined ? {} : { dashboardLayout: user.dashboardLayout }),
    ...(user.writingGoals === undefined ? {} : { writingGoals: user.writingGoals }),
    ...(user.profile === undefined ? {} : { profile: user.profile }),
    ...(user.actorId === undefined ? {} : { actorId: user.actorId }),
    ...(user.sessionsValidAfter === undefined
      ? {}
      : { sessionsValidAfter: user.sessionsValidAfter }),
    createdAt: user.createdAt,
  };
}

/**
 * A hash of a password no user has, so a login attempt for an unknown
 * username costs the same as one for a known name with the wrong password.
 */
let dummyHash: Promise<string> | undefined;

function dummyPasswordHash(): Promise<string> {
  dummyHash ??= hashPassword(
    'a password no user has, hashed once so that verification is constant time',
  );
  return dummyHash;
}

/** The file as it is on disk: the users, and the next id to hand out. */
export interface UsersFileContents {
  /** Everyone who may sign in, in the order the file lists them. */
  users: StoredUser[];
  /**
   * The id the next user gets.
   *
   * Kept rather than derived from the highest id in use, so that deleting a
   * user and adding another never hands the new one the old one's id: a
   * session, or anything else naming a user by id, can then only ever mean the
   * person it was written for.
   */
  nextId: number;
  /**
   * Usernames, folded as {@link fileToken} folds them, of deleted users who
   * had a fediverse account. Their followers' servers still know the actor by
   * that name, so no new user may take one.
   */
  retired?: string[];
}

/** The bytes of the file, as it is written. */
export function usersJsonText(contents: UsersFileContents): string {
  return `${JSON.stringify(contents, null, 2)}\n`;
}

/**
 * The file's contents, or an empty set of users when it is not there.
 *
 * A file that is there and will not parse throws rather than reading as empty,
 * and that is the whole point of the strictness: no users means first-run
 * setup, where the next person to reach `/admin` becomes the site's admin. A
 * damaged file has to be a loud failure, never an open door.
 */
function readUsersFile(dataDir: string): UsersFileContents {
  const file = usersFile(dataDir);
  return parseUsersFile(readFileIfPresentSync(file), file);
}

/** The same, from bytes already in hand: `undefined` is a file that is not there. */
function parseUsersFile(source: string | undefined, file: string): UsersFileContents {
  if (source === undefined) return { users: [], nextId: 1 };

  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch (error) {
    throw unusableUsersFile(file, error);
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw unusableUsersFile(file, new Error('It is not a JSON object.'));
  }

  const listed: unknown = (parsed as Record<string, unknown>)['users'];
  if (!Array.isArray(listed)) {
    throw unusableUsersFile(file, new Error('It has no "users" array.'));
  }

  const users = listed.map((entry, index) => userFrom(entry, index, file));
  refuseRepeats(users, file);
  const stated = (parsed as Record<string, unknown>)['nextId'];
  const highest = users.reduce((top, user) => Math.max(top, user.id), 0);

  const retired: unknown = (parsed as Record<string, unknown>)['retired'];
  if (
    retired !== undefined &&
    !(Array.isArray(retired) && retired.every((name) => typeof name === 'string'))
  ) {
    throw unusableUsersFile(file, new Error('Its "retired" is not a list of usernames.'));
  }

  // The stated `nextId` is the rule, but never one that would collide: a file
  // edited by hand, or one written before this field existed, still hands out
  // an id nobody has.
  return {
    users,
    nextId: Math.max(
      typeof stated === 'number' && stated > 0 ? Math.trunc(stated) : 1,
      highest + 1,
    ),
    ...(retired === undefined ? {} : { retired: retired as string[] }),
  };
}

function refuseRepeats(users: readonly StoredUser[], file: string): void {
  const ids = new Map<number, number>();
  const usernames = new Map<string, number>();
  users.forEach((user, index) => {
    const entry = index + 1;
    const sameId = ids.get(user.id);
    if (sameId !== undefined) {
      throw unusableUsersFile(
        file,
        new Error(
          `Entries ${String(sameId)} and ${String(entry)} of "users" share id ${String(user.id)}.`,
        ),
      );
    }
    const sameName = usernames.get(user.username);
    if (sameName !== undefined) {
      throw unusableUsersFile(
        file,
        new Error(
          `Entries ${String(sameName)} and ${String(entry)} of "users" share the username "${user.username}".`,
        ),
      );
    }
    ids.set(user.id, entry);
    usernames.set(user.username, entry);
  });
}

/** One entry of the file as a user, or a refusal naming which entry is wrong. */
function userFrom(entry: unknown, index: number, file: string): StoredUser {
  const where = `Entry ${String(index + 1)} of "users"`;
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
    throw unusableUsersFile(file, new Error(`${where} is not an object.`));
  }

  const record = entry as Record<string, unknown>;
  const id = record['id'];
  const uid = record['uid'];
  const username = record['username'];
  const email = record['email'];
  const preferences = notificationsFrom(record['notifications']);
  const modes = notificationModesFrom(record['notificationModes']);
  const theme = adminTheme(record['adminTheme']);
  const layout = dashboardLayout(record['dashboardLayout']);
  const goals = writingGoals(record['writingGoals']);
  const profile = profileFrom(record['profile']);
  const actorId = storedActorIdFrom(record['actorId']);
  const passwordHash = record['passwordHash'];
  const sessionsValidAfter = record['sessionsValidAfter'];
  const createdAt = record['createdAt'];

  if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) {
    throw unusableUsersFile(file, new Error(`${where} has no id.`));
  }
  if (uid !== undefined && (typeof uid !== 'string' || uid === '')) {
    throw unusableUsersFile(file, new Error(`${where} has a uid that is not a string.`));
  }
  if (typeof username !== 'string' || username === '') {
    throw unusableUsersFile(file, new Error(`${where} has no username.`));
  }
  if (typeof passwordHash !== 'string' || passwordHash === '') {
    throw unusableUsersFile(file, new Error(`${where} has no password hash.`));
  }
  if (
    sessionsValidAfter !== undefined &&
    (typeof sessionsValidAfter !== 'string' || Number.isNaN(Date.parse(sessionsValidAfter)))
  ) {
    throw unusableUsersFile(
      file,
      new Error(`${where} has a sessionsValidAfter that is not an instant.`),
    );
  }

  return {
    id,
    ...(uid === undefined ? {} : { uid }),
    username,
    // Unlike the checks above, a bad email is dropped rather than refused: it
    // is not what anybody signs in with, and a site whose whole admin refused
    // to load over a mistyped address would be a worse failure than the one it
    // is guarding against.
    ...(typeof email === 'string' && email.trim() !== '' ? { email: email.trim() } : {}),
    // Dropped rather than refused for the reason a bad email is: a preference
    // is not what anybody signs in with, and an admin that would not load over
    // a mistyped one would be the worse failure. A key naming an event this
    // version does not know is left out too, so a file written by a newer
    // version is read as far as it makes sense.
    ...(preferences === undefined ? {} : { notifications: preferences }),
    // Dropped on the same rule, and once more for a mode this version does not
    // know: a stored `weekly` from a later version is read as the default
    // rather than as a window nothing here could wait for.
    ...(modes === undefined ? {} : { notificationModes: modes }),
    ...(theme === undefined ? {} : { adminTheme: theme }),
    ...(layout === undefined ? {} : { dashboardLayout: layout }),
    ...(goals === undefined ? {} : { writingGoals: goals }),
    // Dropped field by field on the same rule, and for the sharper reason that
    // a profile is prose somebody may well have typed straight into the file:
    // a bio that is a number is not a bio, and refusing to load the users file
    // over one would take the whole admin down.
    ...(profile === undefined ? {} : { profile }),
    // Dropped rather than refused on the same rule again, and one more of its
    // own: an id that is not a URL could never be requested, so keeping it
    // would change nothing except to make a person's actor unreadable.
    ...(actorId === undefined ? {} : { actorId }),
    passwordHash,
    ...(sessionsValidAfter === undefined
      ? {}
      : { sessionsValidAfter: new Date(sessionsValidAfter).toISOString() }),
    createdAt: typeof createdAt === 'string' ? createdAt : '',
  };
}

/**
 * A stored profile as this version reads it, or `undefined` when it says
 * nothing usable.
 *
 * Read through the same {@link cleanProfile} a save goes through, so a file
 * written by hand and one written by the users screen are read identically.
 */
function profileFrom(value: unknown): UserProfile | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;

  return cleanProfile({
    ...optionalText('displayName', record['displayName']),
    ...optionalText('givenName', record['givenName']),
    ...optionalText('familyName', record['familyName']),
    ...optionalText('bio', record['bio']),
    ...optionalText('avatar', record['avatar']),
    ...optionalText('jobTitle', record['jobTitle']),
    ...optionalText('location', record['location']),
    links: linksFrom(record['links']),
  });
}

/**
 * A stored actor id as this version reads it, or `undefined` when the file
 * says nothing usable.
 *
 * It has to be an absolute `http`/`https` URL, because that is the only kind
 * of thing a peer can dereference and the only kind the request middleware
 * could ever match: a relative path or a bare word is not an id anybody holds.
 * Anything else is dropped rather than refused, so a mistyped line leaves one
 * person served under their author URL instead of taking the whole admin down.
 */
function storedActorIdFrom(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const wanted = value.trim();
  if (wanted === '') return undefined;

  try {
    const url = new URL(wanted);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** `{ [key]: value }` when the value is a string, and nothing when it is not. */
function optionalText(key: string, value: unknown): Record<string, string> {
  return typeof value === 'string' ? { [key]: value } : {};
}

/** A stored list of profile links as this version reads it. */
function linksFrom(value: unknown): ProfileLink[] {
  if (!Array.isArray(value)) return [];

  const links: ProfileLink[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const href = record['href'];
    const label = record['label'];
    const rel = record['rel'];
    if (typeof href !== 'string') continue;
    const carried = typeof rel === 'string' ? relText([rel]) : '';
    links.push({
      label: typeof label === 'string' ? label : '',
      href,
      ...(carried === '' ? {} : { rel: carried }),
    });
  }
  return links;
}

/** A stored preference map as this version reads it, or `undefined`. */
function notificationsFrom(value: unknown): Record<string, boolean> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;

  const found: Record<string, boolean> = {};
  for (const [name, wanted] of Object.entries(value as Record<string, unknown>)) {
    if (typeof wanted === 'boolean' && notificationEvent(name) !== undefined) found[name] = wanted;
  }

  return Object.keys(found).length === 0 ? undefined : found;
}

/** A stored map of delivery modes as this version reads it, or `undefined`. */
function notificationModesFrom(value: unknown): Record<string, string> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;

  const found: Record<string, string> = {};
  for (const [name, mode] of Object.entries(value as Record<string, unknown>)) {
    const event = notificationEvent(name);
    const known = deliveryMode(mode);
    if (event?.batched === true && known !== undefined) found[name] = known;
  }

  return Object.keys(found).length === 0 ? undefined : found;
}

/** What a damaged users file says, and what to do about it. */
function unusableUsersFile(file: string, cause: unknown): Error {
  const reason = messageOf(cause);
  return new Error(
    `The users file ${file} could not be read: ${reason} It has deliberately not been ` +
      'replaced, because a site with no users offers first-run setup to whoever reaches it ' +
      'first. Restore the file from a backup, or delete it on purpose to start again.',
  );
}

/** Read the file, decide what it should say next, and write it, as one step. */
function write(
  dataDir: string,
  produce: (contents: UsersFileContents) => UsersFileContents | Promise<UsersFileContents>,
): Promise<void> {
  const file = usersFile(dataDir);
  return updateFileAtomically(
    file,
    async (current) => {
      const read = parseUsersFile(current, file);
      const next = await produce(read);
      if (current === undefined) return usersJsonText(next);
      return `${JSON.stringify(keepingUnreadFields(JSON.parse(current) as Record<string, unknown>, read, next), null, 2)}\n`;
    },
    { mode: USERS_FILE_MODE, durable: true },
  );
}

function keepingUnreadFields(
  source: Record<string, unknown>,
  read: UsersFileContents,
  next: UsersFileContents,
): Record<string, unknown> {
  const entries = source['users'] as Record<string, unknown>[];
  const stored = new Map(
    read.users.map((user, index) => [user.id, { user, entry: entries[index] }]),
  );

  return {
    ...source,
    users: next.users.map((user) => {
      const before = stored.get(user.id);
      return before?.entry === undefined ? user : changedFields(before.entry, before.user, user);
    }),
    nextId: next.nextId,
    ...(next.retired === undefined ? {} : { retired: next.retired }),
  };
}

function changedFields(
  entry: Record<string, unknown>,
  before: StoredUser,
  after: StoredUser,
): Record<string, unknown> {
  const was = before as unknown as Record<string, unknown>;
  const now = after as unknown as Record<string, unknown>;
  const result = { ...entry };
  for (const key of new Set([...Object.keys(was), ...Object.keys(now)])) {
    if (isDeepStrictEqual(was[key], now[key])) continue;
    if (now[key] === undefined) delete result[key];
    else result[key] = now[key];
  }
  return result;
}
