import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, describe, it } from 'node:test';

import { browser, FIRST_ADMIN, sandbox, signedIn, signIn } from '../admin/__testing__/harness.ts';
import { writeUsers } from '../admin/__testing__/users.ts';
import { seedActorKeys } from '../federation/__testing__/keys.ts';
import { actorKeyFile } from '../federation/keys.ts';
import { hashPassword, passwordHashIsCurrent } from './passwords.ts';
import {
  cleanProfile,
  ConflictingActorIdError,
  InvalidActorIdError,
  countUsers,
  createUser,
  DuplicateUsernameError,
  findUser,
  findUserById,
  findUserByIdentifier,
  listUsers,
  removeUserRecord,
  ReservedUsernameError,
  setUserActorId,
  setUserAdminTheme,
  setUserEmail,
  setUserPassword,
  setUserProfile,
  SetupClosedError,
  UnknownUserError,
  updateUser,
  UserRemovalRefusedError,
  userIssuedTo,
  usersFile,
  verifyUserPassword,
} from './users.ts';
import { deleteUser } from '../admin/users.ts';

const temporaryDirs: string[] = [];
const box = sandbox();

after(async () => {
  await box.cleanup();
  await Promise.all(temporaryDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

/** A data directory that goes away when the file finishes. */
async function temporaryDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'geekity-accounts-'));
  temporaryDirs.push(dir);
  return dir;
}

describe('the users file', () => {
  it('starts empty, which is what puts a site into first-run setup', async () => {
    const dataDir = await temporaryDir();

    assert.equal(countUsers(dataDir), 0);
    assert.deepEqual(listUsers(dataDir), []);
  });

  it('creates a user and lists it without its password hash', async () => {
    const dataDir = await temporaryDir();

    const created = await createUser({ dataDir, username: 'ada', password: 'correct horse' });

    assert.equal(created.username, 'ada');
    assert.ok(created.id > 0, 'it was given an id');
    assert.match(created.createdAt, /^\d{4}-\d{2}-\d{2}T/);
    assert.equal(countUsers(dataDir), 1);
    assert.deepEqual(listUsers(dataDir), [created]);
    assert.equal(
      Object.hasOwn(listUsers(dataDir)[0] ?? {}, 'passwordHash'),
      false,
      'the hash is not on a listing',
    );
    assert.equal(findUser(dataDir, 'ada')?.passwordHash.startsWith('$argon2id$'), true);
  });

  it('stamps the account with the instant it is given', async () => {
    const dataDir = await temporaryDir();

    const created = await createUser({
      dataDir,
      username: 'ada',
      password: 'correct horse',
      now: new Date('2026-05-06T07:08:09.000Z'),
    });

    assert.equal(created.createdAt, '2026-05-06T07:08:09.000Z');
  });

  it('writes data/users.json, and nothing else can read it (AC #4)', async () => {
    const dataDir = await temporaryDir();

    await createUser({ dataDir, username: 'ada', password: 'correct horse' });

    const file = usersFile(dataDir);
    assert.equal(file, path.join(dataDir, 'users.json'), 'it is directly under the data directory');
    assert.equal((await stat(file)).mode & 0o777, 0o600);

    const parsed: unknown = JSON.parse(await readFile(file, 'utf8'));
    assert.deepEqual(
      (parsed as { users: { username: string }[] }).users.map((user) => user.username),
      ['ada'],
      'the file holds what was created',
    );
  });
});

describe('who a session, link or token was issued to', () => {
  it('is a new user only for what was issued to that user, not to an earlier holder of the id', async () => {
    const dataDir = await temporaryDir();
    const ada = await createUser({ dataDir, username: 'ada', password: 'correct horse' });
    assert.ok(ada.uid !== undefined, 'a new user has a uid');
    assert.equal(userIssuedTo(dataDir, { userId: ada.id, userUid: ada.uid })?.username, 'ada');

    await rm(usersFile(dataDir));
    const grace = await createUser({ dataDir, username: 'grace', password: 'battery staple' });

    assert.equal(grace.id, ada.id);
    assert.notEqual(grace.uid, ada.uid);
    assert.equal(userIssuedTo(dataDir, { userId: ada.id, userUid: ada.uid }), undefined);
    assert.equal(userIssuedTo(dataDir, { userId: ada.id }), undefined);
    assert.equal(
      userIssuedTo(dataDir, { userId: grace.id, userUid: grace.uid })?.username,
      'grace',
    );
  });

  it('is a user written before uids existed for what was issued with none', async () => {
    const dataDir = await temporaryDir();
    writeUsers(dataDir, [{ username: 'ada' }]);

    assert.equal(userIssuedTo(dataDir, { userId: 1 })?.username, 'ada');
    assert.equal(userIssuedTo(dataDir, { userId: 1, userUid: 'someone-else' }), undefined);
  });

  it('keeps the uid through a save of something else', async () => {
    const dataDir = await temporaryDir();
    const ada = await createUser({ dataDir, username: 'ada', password: 'correct horse' });

    await setUserEmail({ dataDir, userId: ada.id, email: 'ada@example.com' });

    assert.equal(findUserById(dataDir, ada.id)?.uid, ada.uid);
  });

  it('refuses a file whose uid is not a string', async () => {
    const dataDir = await temporaryDir();
    writeUsers(dataDir, [{ username: 'ada' }]);
    const file = usersFile(dataDir);
    const parsed = JSON.parse(await readFile(file, 'utf8')) as { users: Record<string, unknown>[] };
    parsed.users[0] = { ...parsed.users[0], uid: 7 };
    await writeFile(file, JSON.stringify(parsed));

    assert.throws(() => countUsers(dataDir), /Entry 1 of "users" has a uid that is not a string/);
  });
});

describe('a users file with repeated entries', () => {
  it('refuses two entries that share an id, naming the id', async () => {
    const dataDir = await temporaryDir();
    writeUsers(dataDir, [
      { username: 'ada', id: 7 },
      { username: 'grace', id: 7 },
    ]);

    assert.throws(() => countUsers(dataDir), /id 7/);
  });

  it('refuses two entries that share a username, naming it', async () => {
    const dataDir = await temporaryDir();
    writeUsers(dataDir, [
      { username: 'ada', id: 1 },
      { username: 'ada', id: 2 },
    ]);

    assert.throws(() => countUsers(dataDir), /"ada"/);
  });
});

describe('a save to a users file with fields this version does not read', () => {
  it('keeps every other field, user and top-level key as the file had them', async () => {
    const dataDir = await temporaryDir();
    writeUsers(dataDir, [{ username: 'ada' }, { username: 'bob' }]);
    const file = usersFile(dataDir);
    const raw = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown> & {
      users: Record<string, unknown>[];
    };
    raw.users[0]!['futureField'] = 'from a newer release';
    raw.users[0]!['adminTheme'] = 'dark';
    raw.users[1]!['actorId'] = 'blog.example.com/?author=2';
    raw['topLevelFuture'] = { kept: true };
    await writeFile(file, `${JSON.stringify(raw, null, 2)}\n`, { mode: 0o600 });

    assert.equal(await setUserAdminTheme({ dataDir, userId: 1, theme: undefined }), true);

    const after = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown> & {
      users: Record<string, unknown>[];
    };
    const { adminTheme: _theme, ...ada } = raw.users[0]!;
    assert.deepEqual(after, { ...raw, users: [ada, raw.users[1]] });
  });
});

describe('a users file the server cannot read', () => {
  it(
    'makes countUsers throw and createUser reject, and leaves the file as it was',
    { skip: process.getuid?.() === 0 || process.platform === 'win32' },
    async () => {
      const dataDir = await temporaryDir();
      writeUsers(dataDir, [{ username: 'ada' }, { username: 'grace' }]);
      const file = usersFile(dataDir);
      const before = await readFile(file, 'utf8');
      await chmod(file, 0o000);

      try {
        assert.throws(() => countUsers(dataDir), { code: 'EACCES' });
        await assert.rejects(
          createUser({ dataDir, username: 'mallory', password: 'a new admin password' }),
          { code: 'EACCES' },
        );
      } finally {
        await chmod(file, 0o600);
      }

      assert.equal(await readFile(file, 'utf8'), before);
    },
  );
});

describe('a name that is taken', () => {
  it('is refused, exactly as the unique index refused it (AC #5)', async () => {
    const dataDir = await temporaryDir();
    await createUser({ dataDir, username: 'ada', password: 'correct horse' });

    await assert.rejects(
      () => createUser({ dataDir, username: 'ada', password: 'another one entirely' }),
      DuplicateUsernameError,
    );

    assert.equal(countUsers(dataDir), 1, 'and nothing was written');
    assert.equal(
      (await verifyUserPassword(dataDir, 'ada', 'correct horse'))?.username,
      'ada',
      'the first password still works',
    );
  });

  it('is refused when two adds race, so only one of them can win (AC #5)', async () => {
    const dataDir = await temporaryDir();

    const outcomes = await Promise.allSettled([
      createUser({ dataDir, username: 'ada', password: 'one password' }),
      createUser({ dataDir, username: 'ada', password: 'another password' }),
      createUser({ dataDir, username: 'grace', password: 'a password of her own' }),
    ]);

    assert.equal(
      outcomes.filter((outcome) => outcome.status === 'fulfilled').length,
      2,
      'ada once and grace once',
    );
    const refused = outcomes.find((outcome) => outcome.status === 'rejected');
    assert.ok(refused?.reason instanceof DuplicateUsernameError);
    assert.deepEqual(
      listUsers(dataDir)
        .map((user) => user.username)
        .sort(),
      ['ada', 'grace'],
    );
  });

  it('is refused when it differs from a taken name only by case', async () => {
    const dataDir = await temporaryDir();
    writeUsers(dataDir, [{ username: 'ada' }]);
    assert.equal(
      actorKeyFile(dataDir, 'Ada', 'Ed25519'),
      actorKeyFile(dataDir, 'ada', 'Ed25519'),
      'the two names share a key file',
    );

    await assert.rejects(
      () => createUser({ dataDir, username: 'Ada', password: 'another password here' }),
      (error: unknown) => error instanceof DuplicateUsernameError && error.username === 'ada',
    );
    assert.equal(countUsers(dataDir), 1, 'and nothing was written');
  });

  it('is refused when it differs from a taken name only by a dot for a dash', async () => {
    const dataDir = await temporaryDir();
    writeUsers(dataDir, [{ username: 'a-da' }]);
    assert.equal(
      actorKeyFile(dataDir, 'a.da', 'Ed25519'),
      actorKeyFile(dataDir, 'a-da', 'Ed25519'),
      'the two names share a key file',
    );

    await assert.rejects(
      () => createUser({ dataDir, username: 'a.da', password: 'another password here' }),
      DuplicateUsernameError,
    );
    assert.equal(countUsers(dataDir), 1, 'and nothing was written');
  });

  it('is refused when a deleted user’s fediverse account still holds it', async () => {
    const dataDir = await temporaryDir();
    writeUsers(dataDir, [
      { username: 'ada', id: 1 },
      { username: 'grace', id: 2 },
    ]);
    seedActorKeys(dataDir, 'grace');
    await deleteUser({ dataDir, userId: 2, now: new Date() });

    for (const username of ['grace', 'Grace']) {
      await assert.rejects(
        () => createUser({ dataDir, username, password: 'a new person entirely' }),
        (error: unknown) =>
          error instanceof DuplicateUsernameError && /deleted/.test(error.message),
      );
    }
    assert.equal(countUsers(dataDir), 1, 'and nothing was written');

    await createUser({ dataDir, username: 'hopper', password: 'a name nobody held' });
  });

  it('is refused when it is the shared inbox’s directory, in any case', async () => {
    const dataDir = await temporaryDir();
    for (const username of ['inbox', 'Inbox']) {
      await assert.rejects(
        createUser({ dataDir, username, password: 'correct horse battery' }),
        ReservedUsernameError,
      );
    }
    assert.equal(countUsers(dataDir), 0);
    await createUser({ dataDir, username: 'inbox.ada', password: 'correct horse battery' });
  });

  it('is free again when the deleted user never had a fediverse account', async () => {
    const dataDir = await temporaryDir();
    writeUsers(dataDir, [
      { username: 'ada', id: 1 },
      { username: 'grace', id: 2 },
    ]);
    await deleteUser({ dataDir, userId: 2, now: new Date() });

    await createUser({ dataDir, username: 'grace', password: 'the same person again' });
  });

  it('still loads a file that already holds names differing only by case', async () => {
    const dataDir = await temporaryDir();
    writeUsers(dataDir, [
      { username: 'ada', id: 1 },
      { username: 'Ada', id: 2 },
    ]);

    assert.deepEqual(
      listUsers(dataDir)
        .map((user) => user.username)
        .sort(),
      ['Ada', 'ada'],
    );
  });

  it('adds only the first user when asked to add one only while there are none', async () => {
    const dataDir = await temporaryDir();

    const outcomes = await Promise.allSettled([
      createUser({ dataDir, username: 'ada', password: 'one password', onlyIfNoUsers: true }),
      createUser({ dataDir, username: 'grace', password: 'another one', onlyIfNoUsers: true }),
    ]);

    const refused = outcomes.filter((outcome) => outcome.status === 'rejected');
    assert.equal(refused.length, 1);
    assert.ok(refused[0]?.reason instanceof SetupClosedError);
    assert.equal(countUsers(dataDir), 1);
  });
});

describe('a user with an email address (AC #1)', () => {
  it('stores it, lists it, and leaves it off a user who has none', async () => {
    const dataDir = await temporaryDir();

    const ada = await createUser({
      dataDir,
      username: 'ada',
      password: 'correct horse',
      email: 'ada@example.com',
    });
    const grace = await createUser({ dataDir, username: 'grace', password: 'a password of hers' });

    assert.equal(ada.email, 'ada@example.com');
    assert.equal(grace.email, undefined);
    assert.equal(findUserById(dataDir, ada.id)?.email, 'ada@example.com');

    const file = JSON.parse(await readFile(usersFile(dataDir), 'utf8')) as {
      users: Record<string, unknown>[];
    };
    assert.equal(file.users[0]?.['email'], 'ada@example.com');
    assert.equal(
      Object.hasOwn(file.users[1] ?? {}, 'email'),
      false,
      'a user with no email has no key for one',
    );
  });

  it('changes and clears it without touching anything else', async () => {
    const dataDir = await temporaryDir();
    const ada = await createUser({ dataDir, username: 'ada', password: 'correct horse' });
    const hash = findUser(dataDir, 'ada')?.passwordHash;

    assert.equal(await setUserEmail({ dataDir, userId: ada.id, email: 'ada@example.com' }), true);
    assert.equal(findUserById(dataDir, ada.id)?.email, 'ada@example.com');

    assert.equal(await setUserEmail({ dataDir, userId: ada.id, email: '' }), true);
    assert.equal(findUserById(dataDir, ada.id)?.email, undefined);
    assert.equal(findUser(dataDir, 'ada')?.passwordHash, hash, 'the password is untouched');

    assert.equal(await setUserEmail({ dataDir, userId: 404, email: 'nobody@example.com' }), false);
  });

  it('is found by username exactly and by email whatever the case', async () => {
    const dataDir = await temporaryDir();
    const ada = await createUser({
      dataDir,
      username: 'ada',
      password: 'correct horse',
      email: 'Ada@Example.com',
    });
    await createUser({ dataDir, username: 'grace', password: 'a password of hers' });

    assert.equal(findUserByIdentifier(dataDir, 'ada')?.id, ada.id);
    assert.equal(findUserByIdentifier(dataDir, 'ADA'), undefined, 'a username is compared exactly');
    assert.equal(findUserByIdentifier(dataDir, 'ada@example.com')?.id, ada.id);
    assert.equal(findUserByIdentifier(dataDir, 'ADA@EXAMPLE.COM')?.id, ada.id);
    assert.equal(findUserByIdentifier(dataDir, 'grace')?.email, undefined);
    assert.equal(findUserByIdentifier(dataDir, 'nobody@example.com'), undefined);
    assert.equal(findUserByIdentifier(dataDir, ''), undefined, 'the empty string matches nobody');
  });
});

describe('a user with a profile (TASK-67 AC #1)', () => {
  it('stores every field and leaves the key off a user who has none', async () => {
    const dataDir = await temporaryDir();
    const ada = await createUser({ dataDir, username: 'ada', password: 'correct horse' });
    await createUser({ dataDir, username: 'grace', password: 'a password of hers' });

    assert.equal(
      await setUserProfile({
        dataDir,
        userId: ada.id,
        profile: {
          displayName: 'Ada Lovelace',
          givenName: 'Augusta Ada',
          familyName: 'King',
          bio: 'Wrote the first program.',
          avatar: '/uploads/2026/09/ada.jpg',
          jobTitle: 'Analyst',
          location: 'London',
          links: [{ label: 'Home', href: 'https://ada.example' }],
        },
      }),
      true,
    );

    const stored = findUserById(dataDir, ada.id)?.profile;
    assert.equal(stored?.displayName, 'Ada Lovelace');
    assert.equal(stored?.givenName, 'Augusta Ada');
    assert.equal(stored?.familyName, 'King');
    assert.equal(stored?.bio, 'Wrote the first program.');
    assert.equal(stored?.avatar, '/uploads/2026/09/ada.jpg');
    assert.equal(stored?.jobTitle, 'Analyst');
    assert.equal(stored?.location, 'London');
    assert.deepEqual(stored?.links, [{ label: 'Home', href: 'https://ada.example' }]);

    const file = JSON.parse(await readFile(usersFile(dataDir), 'utf8')) as {
      users: Record<string, unknown>[];
    };
    assert.equal(
      Object.hasOwn(file.users[1] ?? {}, 'profile'),
      false,
      'a user with no profile has no key for one',
    );
  });

  it('drops a field somebody cleared and the whole key when nothing is left', async () => {
    const dataDir = await temporaryDir();
    const ada = await createUser({ dataDir, username: 'ada', password: 'correct horse' });
    const hash = findUser(dataDir, 'ada')?.passwordHash;

    await setUserProfile({
      dataDir,
      userId: ada.id,
      profile: { displayName: 'Ada Lovelace', bio: 'Wrote the first program.' },
    });
    await setUserProfile({ dataDir, userId: ada.id, profile: { displayName: 'Ada Lovelace' } });

    assert.deepEqual(findUserById(dataDir, ada.id)?.profile, { displayName: 'Ada Lovelace' });

    await setUserProfile({ dataDir, userId: ada.id, profile: {} });
    assert.equal(findUserById(dataDir, ada.id)?.profile, undefined);
    assert.equal(findUser(dataDir, 'ada')?.passwordHash, hash, 'the password is untouched');

    assert.equal(await setUserProfile({ dataDir, userId: 404, profile: {} }), false);
  });

  it('reads a hand-written file tolerantly rather than refusing to load', async () => {
    const dataDir = await temporaryDir();
    await writeFile(
      usersFile(dataDir),
      JSON.stringify({
        nextId: 2,
        users: [
          {
            id: 1,
            username: 'ada',
            passwordHash: 'not-a-hash',
            createdAt: '2026-01-01T00:00:00.000Z',
            profile: {
              displayName: 42,
              givenName: '  Augusta Ada  ',
              familyName: ['King'],
              bio: '  Spaced out.  ',
              jobTitle: '  Analyst  ',
              location: [],
              links: [{ label: 'Home', href: 'https://ada.example' }, 'nonsense', { href: '' }],
            },
          },
        ],
      }),
      'utf8',
    );

    const stored = findUserById(dataDir, 1)?.profile;
    assert.equal(stored?.displayName, undefined, 'a display name that is not a string is dropped');
    assert.equal(stored?.givenName, 'Augusta Ada');
    assert.equal(stored?.familyName, undefined, 'a family name that is not a string is dropped');
    assert.equal(stored?.bio, 'Spaced out.');
    assert.equal(stored?.jobTitle, 'Analyst');
    assert.equal(stored?.location, undefined, 'a location that is not a string is dropped');
    assert.deepEqual(stored?.links, [{ label: 'Home', href: 'https://ada.example' }]);
  });
});

describe('profile links and avatars hold to the link rule', () => {
  const SCRIPT = 'javascript:alert(1)';

  it('keeps a site path or an http(s) link and drops any other scheme', () => {
    const cleaned = cleanProfile({
      links: [
        { label: 'x', href: SCRIPT },
        { label: 'Data', href: 'data:text/html,hi' },
        { label: 'About', href: '/about/' },
        { label: 'Home', href: 'https://ada.example' },
      ],
    });
    assert.deepEqual(cleaned?.links, [
      { label: 'About', href: '/about/' },
      { label: 'Home', href: 'https://ada.example' },
    ]);
  });

  it('keeps a site path or an http(s) avatar and drops any other', () => {
    assert.equal(cleanProfile({ avatar: '/uploads/ada.jpg' })?.avatar, '/uploads/ada.jpg');
    assert.equal(
      cleanProfile({ avatar: 'https://cdn.example/ada.jpg' })?.avatar,
      'https://cdn.example/ada.jpg',
    );
    assert.equal(cleanProfile({ avatar: SCRIPT }), undefined);
    assert.equal(cleanProfile({ avatar: 'uploads/ada.jpg' }), undefined);
  });

  it('reads a users file holding other schemes without them', async () => {
    const dataDir = await temporaryDir();
    writeUsers(dataDir, [
      {
        username: 'ada',
        profile: {
          avatar: SCRIPT,
          links: [
            { label: 'x', href: SCRIPT },
            { label: 'Home', href: 'https://ada.example' },
          ],
        },
      },
    ]);
    const profile = findUserById(dataDir, 1)?.profile;
    assert.equal(profile?.avatar, undefined);
    assert.deepEqual(profile?.links, [{ label: 'Home', href: 'https://ada.example' }]);
  });

  it('does not store other schemes through setUserProfile', async () => {
    const dataDir = await temporaryDir();
    writeUsers(dataDir, [{ username: 'ada' }]);
    await setUserProfile({
      dataDir,
      userId: 1,
      profile: { avatar: SCRIPT, links: [{ label: 'x', href: SCRIPT }] },
    });
    const file = await readFile(usersFile(dataDir), 'utf8');
    assert.ok(!file.includes(SCRIPT), file);
    assert.equal(findUserById(dataDir, 1)?.profile, undefined);
  });
});

describe('a user with a stored actor id (TASK-69)', () => {
  /** One hand-written users file, written straight rather than through a form. */
  async function fileWith(actorId: unknown): Promise<string> {
    const dataDir = await temporaryDir();
    await writeFile(
      usersFile(dataDir),
      JSON.stringify({
        nextId: 2,
        users: [
          {
            id: 1,
            username: 'ada',
            actorId,
            passwordHash: 'not-a-hash',
            createdAt: '2026-01-01T00:00:00.000Z',
          },
        ],
      }),
      'utf8',
    );
    return dataDir;
  }

  it('is read back whole, query string and all', async () => {
    const dataDir = await fileWith('https://andrewshell.org/?author=2');

    assert.equal(findUserById(dataDir, 1)?.actorId, 'https://andrewshell.org/?author=2');
    assert.equal(listUsers(dataDir)[0]?.actorId, 'https://andrewshell.org/?author=2');
  });

  it('is dropped rather than refused when it is not a URL a peer could fetch', async () => {
    // Each of these would be an id nothing could ever dereference, so the user
    // is served under their author URL instead of the admin refusing to load.
    for (const bad of ['not a url', '/author/ada/', 'mailto:ada@example.com', '   ', 42, null]) {
      const dataDir = await fileWith(bad);
      assert.equal(findUserById(dataDir, 1)?.actorId, undefined, `${JSON.stringify(bad)} is no id`);
      assert.equal(findUserById(dataDir, 1)?.username, 'ada', 'and the user still loads');
    }
  });

  it('survives a save of something else on the same user', async () => {
    const dataDir = await fileWith('https://andrewshell.org/?author=2');
    const ada = findUserById(dataDir, 1);
    assert.ok(ada !== undefined);

    await setUserProfile({ dataDir, userId: ada.id, profile: { displayName: 'Ada Lovelace' } });
    await setUserEmail({ dataDir, userId: ada.id, email: 'ada@example.com' });

    // Nothing writes a stored id and nothing may quietly drop one: it is the
    // name every follower this person has holds them under.
    assert.equal(findUserById(dataDir, 1)?.actorId, 'https://andrewshell.org/?author=2');
  });
});

describe('setting a stored actor id', () => {
  it('writes the id on the user and says whether anything changed', async () => {
    const dataDir = await temporaryDir();
    await createUser({ dataDir, username: 'ada', password: 'correct horse' });

    assert.equal(
      await setUserActorId({ dataDir, baseUrl: BASE, username: 'ada', actorId: STORED }),
      true,
    );
    assert.equal(findUser(dataDir, 'ada')?.actorId, STORED);
    assert.equal(
      await setUserActorId({ dataDir, baseUrl: BASE, username: 'ada', actorId: STORED }),
      false,
      'the same id again changes nothing',
    );
  });

  it('refuses a user the site does not have, and an id another user carries', async () => {
    const dataDir = await temporaryDir();
    await createUser({ dataDir, username: 'ada', password: 'correct horse' });
    await createUser({ dataDir, username: 'grace', password: 'correct horse' });
    await setUserActorId({ dataDir, baseUrl: BASE, username: 'ada', actorId: STORED });

    await assert.rejects(
      setUserActorId({ dataDir, baseUrl: BASE, username: 'nobody', actorId: STORED }),
      UnknownUserError,
    );
    await assert.rejects(
      setUserActorId({ dataDir, baseUrl: BASE, username: 'grace', actorId: STORED }),
      (error: unknown) => error instanceof ConflictingActorIdError && error.username === 'ada',
    );
    assert.equal(findUser(dataDir, 'grace')?.actorId, undefined);
  });
});

describe('the stored actor id check', () => {
  async function adaAndGrace(): Promise<string> {
    const dataDir = await temporaryDir();
    await createUser({ dataDir, username: 'ada', password: 'correct horse' });
    await createUser({ dataDir, username: 'grace', password: 'correct horse' });
    await setUserActorId({ dataDir, baseUrl: BASE, username: 'ada', actorId: STORED });
    return dataDir;
  }

  it('treats spellings of one URL as the same id', async () => {
    const dataDir = await adaAndGrace();

    for (const spelling of [` ${STORED} `, 'HTTPS://OLD.EXAMPLE/?author=2']) {
      await assert.rejects(
        setUserActorId({ dataDir, baseUrl: BASE, username: 'grace', actorId: spelling }),
        (error: unknown) => error instanceof ConflictingActorIdError && error.username === 'ada',
        spelling,
      );
    }
    assert.equal(findUser(dataDir, 'grace')?.actorId, undefined);
  });

  it('stores the id in its normal form and reports a respelling as no change', async () => {
    const dataDir = await adaAndGrace();

    assert.equal(
      await setUserActorId({
        dataDir,
        baseUrl: BASE,
        username: 'ada',
        actorId: ' HTTPS://Old.Example/?author=2 ',
      }),
      false,
    );
    assert.equal(findUser(dataDir, 'ada')?.actorId, STORED);
  });

  it('refuses an id that is not an http(s) URL', async () => {
    const dataDir = await adaAndGrace();

    for (const actorId of ['not a url', '/author/grace/', 'ftp://old.example/grace']) {
      await assert.rejects(
        setUserActorId({ dataDir, baseUrl: BASE, username: 'grace', actorId }),
        InvalidActorIdError,
        actorId,
      );
    }
    assert.equal(findUser(dataDir, 'grace')?.actorId, undefined);
  });

  it("refuses another user's author URL on this site, and allows a user's own", async () => {
    const dataDir = await adaAndGrace();

    await assert.rejects(
      setUserActorId({
        dataDir,
        baseUrl: BASE,
        username: 'ada',
        actorId: `${BASE}/author/grace/`,
      }),
      (error: unknown) => error instanceof ConflictingActorIdError && error.username === 'grace',
    );
    assert.equal(
      await setUserActorId({
        dataDir,
        baseUrl: BASE,
        username: 'grace',
        actorId: `${BASE}/author/grace/`,
      }),
      true,
    );
  });
});

const BASE = 'https://site.example';

/** An id somebody was published under before this site. */
const STORED = 'https://old.example/?author=2';

describe('verifying a password (AC #2)', () => {
  it('accepts the password against the hash in the file and refuses everything else', async () => {
    const dataDir = await temporaryDir();
    const ada = await createUser({ dataDir, username: 'ada', password: 'correct horse' });

    assert.deepEqual(await verifyUserPassword(dataDir, 'ada', 'correct horse'), ada);
    assert.equal(await verifyUserPassword(dataDir, 'ada', 'Correct horse'), undefined);
    assert.equal(await verifyUserPassword(dataDir, 'nobody', 'correct horse'), undefined);
  });

  it('hashes a password stored at other costs again at the current ones once it is given right', async () => {
    const dataDir = await temporaryDir();
    writeUsers(dataDir, [{ username: 'ada', password: 'correct horse' }]);
    const before = findUser(dataDir, 'ada')?.passwordHash ?? '';
    assert.equal(passwordHashIsCurrent(before), false);

    assert.equal(await verifyUserPassword(dataDir, 'ada', 'wrong horse'), undefined);
    assert.equal(
      findUser(dataDir, 'ada')?.passwordHash,
      before,
      'a wrong password changes nothing',
    );

    assert.ok((await verifyUserPassword(dataDir, 'ada', 'correct horse')) !== undefined);
    const after = findUser(dataDir, 'ada')?.passwordHash ?? '';
    assert.equal(passwordHashIsCurrent(after), true);
    assert.ok((await verifyUserPassword(dataDir, 'ada', 'correct horse')) !== undefined);
    assert.equal(findUser(dataDir, 'ada')?.sessionsValidAfter, undefined, 'sessions stay valid');
  });

  it('hashes the same password differently for two users', async () => {
    const dataDir = await temporaryDir();
    await createUser({ dataDir, username: 'ada', password: 'a shared password' });
    await createUser({ dataDir, username: 'grace', password: 'a shared password' });

    assert.notEqual(
      findUser(dataDir, 'ada')?.passwordHash,
      findUser(dataDir, 'grace')?.passwordHash,
    );
  });
});

describe('changing a password', () => {
  it('replaces the hash and leaves everything else alone', async () => {
    const dataDir = await temporaryDir();
    const ada = await createUser({ dataDir, username: 'ada', password: 'correct horse' });
    await createUser({ dataDir, username: 'grace', password: 'a password of her own' });
    const hers = findUser(dataDir, 'grace')?.passwordHash;

    const now = new Date('2026-11-10T12:00:00.000Z');
    assert.equal(
      await setUserPassword({ dataDir, userId: ada.id, password: 'a new one', now }),
      true,
    );

    assert.equal(await verifyUserPassword(dataDir, 'ada', 'correct horse'), undefined);
    assert.deepEqual(await verifyUserPassword(dataDir, 'ada', 'a new one'), {
      ...ada,
      sessionsValidAfter: now.toISOString(),
    });
    assert.equal(findUser(dataDir, 'grace')?.passwordHash, hers, 'nobody else was touched');
  });

  it('says so when there is no such user', async () => {
    const dataDir = await temporaryDir();

    assert.equal(
      await setUserPassword({
        dataDir,
        userId: 404,
        password: 'a password nobody will use',
        now: new Date(),
      }),
      false,
    );
  });
});

describe('updating one user', () => {
  it('writes the change on that user and leaves everybody else alone', async () => {
    const dataDir = await temporaryDir();
    const ada = await createUser({ dataDir, username: 'ada', password: 'correct horse' });
    const grace = await createUser({ dataDir, username: 'grace', password: 'correct horse' });

    assert.equal(await updateUser(dataDir, ada.id, () => ({ email: 'ada@example.com' })), true);

    assert.equal(findUserById(dataDir, ada.id)?.email, 'ada@example.com');
    assert.deepEqual(findUserById(dataDir, grace.id), grace);
  });

  it('hands the change the user as the file holds them', async () => {
    const dataDir = await temporaryDir();
    const ada = await createUser({ dataDir, username: 'ada', password: 'correct horse' });

    await updateUser(dataDir, ada.id, (user) => ({ email: `${user.username}@example.com` }));

    assert.equal(findUserById(dataDir, ada.id)?.email, 'ada@example.com');
  });

  it('says so and writes nothing when there is no such user', async () => {
    const dataDir = await temporaryDir();
    await createUser({ dataDir, username: 'ada', password: 'correct horse' });
    const before = await readFile(usersFile(dataDir), 'utf8');
    let called = false;

    const found = await updateUser(dataDir, 404, () => {
      called = true;
      return { email: 'nobody@example.com' };
    });

    assert.equal(found, false);
    assert.equal(called, false, 'there was nobody to change');
    assert.equal(await readFile(usersFile(dataDir), 'utf8'), before);
  });

  it('takes a key off the file when the change sets it to undefined', async () => {
    const dataDir = await temporaryDir();
    const ada = await createUser({
      dataDir,
      username: 'ada',
      password: 'correct horse',
      email: 'ada@example.com',
    });

    await updateUser(dataDir, ada.id, () => ({ email: undefined }));

    const parsed = JSON.parse(await readFile(usersFile(dataDir), 'utf8')) as {
      users: Record<string, unknown>[];
    };
    assert.equal(Object.hasOwn(parsed.users[0] ?? {}, 'email'), false, 'no key, not a null');
    assert.equal(findUserById(dataDir, ada.id)?.email, undefined);
  });
});

describe('deleting a user', () => {
  it('takes them out of the file and hands nobody else their id', async () => {
    const dataDir = await temporaryDir();
    await createUser({ dataDir, username: 'grace', password: 'a password' });
    const ada = await createUser({ dataDir, username: 'ada', password: 'correct horse' });

    assert.equal(await deleteUser({ dataDir, userId: ada.id, now: new Date() }), true);
    assert.equal(countUsers(dataDir), 1);
    assert.equal(findUser(dataDir, 'ada'), undefined);
    assert.equal(findUserById(dataDir, ada.id), undefined);
    assert.equal(
      await deleteUser({ dataDir, userId: ada.id, now: new Date() }),
      false,
      'and only goes once',
    );

    const lin = await createUser({ dataDir, username: 'lin', password: 'a password' });
    assert.notEqual(lin.id, ada.id, 'an id is never handed out twice');
  });

  it('refuses to leave the file with nobody in it', async () => {
    const dataDir = await temporaryDir();
    const ada = await createUser({ dataDir, username: 'ada', password: 'correct horse' });

    await assert.rejects(
      removeUserRecord({ dataDir, userId: ada.id }),
      (error: unknown) => error instanceof UserRemovalRefusedError && error.reason === 'only-user',
    );
    assert.equal(countUsers(dataDir), 1);
  });

  it('refuses the record of the user asking', async () => {
    const dataDir = await temporaryDir();
    writeUsers(dataDir, [{ username: 'ada' }, { username: 'grace' }]);

    await assert.rejects(
      removeUserRecord({ dataDir, userId: 1, signedInAs: 1 }),
      (error: unknown) =>
        error instanceof UserRemovalRefusedError && error.reason === 'own-account',
    );
    assert.equal(countUsers(dataDir), 2);
  });

  it('checks against the file it writes, so two removals at once leave one user', async () => {
    const dataDir = await temporaryDir();
    writeUsers(dataDir, [{ username: 'ada' }, { username: 'grace' }]);

    const results = await Promise.allSettled([
      removeUserRecord({ dataDir, userId: 2, signedInAs: 1 }),
      removeUserRecord({ dataDir, userId: 1, signedInAs: 2 }),
    ]);

    assert.equal(countUsers(dataDir), 1);
    assert.deepEqual(
      results.map((result) => result.status),
      ['fulfilled', 'rejected'],
    );
    const refused = results[1];
    assert.ok(
      refused?.status === 'rejected' && refused.reason instanceof UserRemovalRefusedError,
      'the second one is refused with a reason',
    );
  });
});

describe('a users file that will not parse', () => {
  it('is reported rather than read as a site with no users at all', async () => {
    const dataDir = await temporaryDir();
    await createUser({ dataDir, username: 'ada', password: 'correct horse' });
    await writeFile(usersFile(dataDir), '{"users": [{"id": 1, "usern');

    assert.throws(() => countUsers(dataDir), /could not be read/);
    assert.throws(() => listUsers(dataDir), /Restore the file from a backup/);
    await assert.rejects(
      () => verifyUserPassword(dataDir, 'ada', 'correct horse'),
      /could not be read/,
    );
  });
});

describe('a database whose users are still rows', () => {
  /** A `dataDir` holding a database in the shape TASK-9 left behind. */
  async function legacyDatabase(hash: string): Promise<string> {
    const dataDir = await box.dir('geekity-accounts-legacy-data-');
    const database = new DatabaseSync(path.join(dataDir, 'geekity.db'));

    // Exactly migrations 1 and 2, with the ledger rows that stop them being
    // applied again, so the boot under test meets the schema a shipped site
    // has: a users table, and sessions with a foreign key into it.
    database.exec(`
      CREATE TABLE admin_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
      INSERT INTO admin_migrations (version, applied_at) VALUES (1, '2026-09-01T00:00:00.000Z');
      INSERT INTO admin_migrations (version, applied_at) VALUES (2, '2026-09-01T00:00:00.000Z');
      CREATE TABLE users (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        username      TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at    TEXT NOT NULL
      );
      CREATE UNIQUE INDEX users_username ON users (username);
      CREATE TABLE sessions (
        id         TEXT PRIMARY KEY,
        user_id    INTEGER REFERENCES users (id) ON DELETE CASCADE,
        csrf_token TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        flash      TEXT
      );
      CREATE INDEX sessions_expires_at ON sessions (expires_at);
      CREATE INDEX sessions_user_id ON sessions (user_id);
      INSERT INTO users (id, username, password_hash, created_at)
      VALUES (7, 'ada', '${hash}', '2026-09-01T00:00:00.000Z');
      INSERT INTO sessions (id, user_id, csrf_token, created_at, expires_at)
      VALUES ('a-session-from-before', 7, 'a-token-from-before', '2026-09-01T00:00:00.000Z',
              '2099-01-01T00:00:00.000Z');
    `);
    database.close();
    return dataDir;
  }

  /** Whether the database still has a table by that name. */
  function hasTable(dataDir: string, name: string): boolean {
    const database = new DatabaseSync(path.join(dataDir, 'geekity.db'));
    const found = database
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
      .all(name);
    database.close();
    return found.length > 0;
  }

  it('writes the rows into users.json on the first boot and drops the table (AC #3)', async () => {
    const dataDir = await legacyDatabase(await hashPassword('a password from before'));

    const cms = await box.site({ dataDir });

    assert.deepEqual(listUsers(dataDir), [
      { id: 7, username: 'ada', createdAt: '2026-09-01T00:00:00.000Z' },
    ]);
    assert.equal((await stat(usersFile(dataDir))).mode & 0o777, 0o600, 'and 0600 (AC #4)');
    assert.equal(hasTable(dataDir, 'users'), false, 'the table is gone');

    // The whole point of the migration: the account still works, through the
    // login form, against the hash the table used to hold.
    const agent = await signIn(cms, { username: 'ada', password: 'a password from before' });
    assert.match(await (await agent.get('/admin')).text(), /Hoopla! ada/);
  });

  it('ends the logins the database held, since sessions are now kept as hashes', async () => {
    const dataDir = await legacyDatabase('not-a-hash');

    const cms = await box.site({ dataDir });

    const agent = browser(cms);
    agent.setSession('a-session-from-before');
    const dashboard = await agent.get('/admin');
    assert.equal(dashboard.status, 302, 'the old session is gone');
    assert.equal(dashboard.headers.get('location'), '/admin/login');
  });

  it('leaves a users.json that is already there alone, because files win', async () => {
    const dataDir = await legacyDatabase('not-a-hash');
    await createUser({ dataDir, username: 'grace', password: 'a password of her own' });

    const cms = await box.site({ dataDir });

    assert.deepEqual(
      listUsers(dataDir).map((user) => user.username),
      ['grace'],
      'the file was not rewritten from the rows',
    );
    assert.equal(hasTable(dataDir, 'users'), false, 'and the table still went');
    const agent = await signIn(cms, { username: 'grace', password: 'a password of her own' });
    assert.equal((await agent.get('/admin')).status, 200);
  });
});

describe('a login and a database that may be deleted (AC #2)', () => {
  it('signs in against the file after the database has been thrown away', async () => {
    const contentDir = await box.dir('geekity-accounts-rebuild-');
    const dataDir = await box.dir('geekity-accounts-rebuild-data-');
    const first = await box.site({ contentDir, dataDir });
    const agent = await signedIn(first);
    assert.equal((await agent.get('/admin')).status, 200);
    await first.close();

    // Exactly what decision-9 says a site may do: the database is a cache.
    for (const name of ['geekity.db', 'geekity.db-shm', 'geekity.db-wal']) {
      await rm(path.join(dataDir, name), { force: true });
    }

    const rebuilt = await box.site({ contentDir, dataDir });
    const held = browser(rebuilt);
    held.setSession(agent.session());
    assert.equal(
      (await held.get('/admin')).status,
      302,
      'the session was in the database, so it went with it',
    );

    // The account was not: it is in the file, and the login form still knows it.
    const again = await signIn(rebuilt, FIRST_ADMIN);
    assert.match(await (await again.get('/admin')).text(), /Hoopla! ada/);
  });

  it('refuses a session whose user the file no longer holds', async () => {
    const dataDir = await box.dir('geekity-accounts-gone-data-');
    writeUsers(dataDir, [{ username: FIRST_ADMIN.username }, { username: 'grace' }]);
    const cms = await box.site({ dataDir });
    const grace = findUser(dataDir, 'grace');
    assert.ok(grace !== undefined);
    const hers = await signIn(cms, { username: 'grace', password: FIRST_ADMIN.password });
    assert.equal((await hers.get('/admin')).status, 200);

    // Taken out of the file directly, which is the state a database restored
    // from a backup taken before she was deleted leaves behind.
    await deleteUser({ dataDir: cms.config.dataDir, userId: grace.id, now: cms.config.now() });

    assert.equal((await hers.get('/admin')).status, 302, 'her session is not a login any more');
    assert.match((await hers.get('/admin')).headers.get('location') ?? '', /login/);
  });
});
