import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import sqlite3 from 'sqlite3';
import { CabinDatabase } from '@cabin/database';
import { SecureStorage, SettingsService } from '../src/settings-service';

const TOKEN = 'ghp_legacyTokenValue1234567890';
const OLDER_TOKEN = 'ghp_olderTokenValue0987654321';

let dir: string;
let dbPath: string;
let db: CabinDatabase;

const flip = (bytes: Buffer) => Buffer.from(bytes.map((byte) => byte ^ 0x5a));

function fakeStorage(overrides: Partial<SecureStorage> = {}): SecureStorage {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (text) => flip(Buffer.from(text)),
    decryptString: (bytes) => flip(bytes).toString(),
    ...overrides,
  };
}

/** Writes the row the way older versions did, from a separate connection. */
function writeLegacyToken(token: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const raw = new sqlite3.Database(dbPath);
    raw.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('githubToken', ?)", [token], (err) =>
      raw.close(() => (err ? reject(err) : resolve()))
    );
  });
}

const fileContains = (text: string) =>
  fs.readdirSync(dir).some((name) => fs.readFileSync(path.join(dir, name)).includes(text));

beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cabin-settings-'));
  dbPath = path.join(dir, 'cabin.db');
  db = new CabinDatabase(dbPath);
  await db.initialize();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('migration', () => {
  it('encrypts a plaintext token and leaves no trace of it in the file', async () => {
    await writeLegacyToken(OLDER_TOKEN);
    await writeLegacyToken(TOKEN);
    expect(fileContains(TOKEN)).toBe(true);

    await new SettingsService(db, fakeStorage()).migrateLegacyToken();

    expect(fileContains(TOKEN)).toBe(false);
    expect(fileContains(OLDER_TOKEN)).toBe(false);
    expect(await db.getLegacyToken()).toBeNull();
    expect(await new SettingsService(db, fakeStorage()).getToken()).toBe(TOKEN);
  });

  it('keeps the plaintext row usable when encryption is unavailable', async () => {
    await writeLegacyToken(TOKEN);
    const service = new SettingsService(db, fakeStorage({ isEncryptionAvailable: () => false }));
    await service.migrateLegacyToken();
    expect(await db.getLegacyToken()).toBe(TOKEN);
    expect(await service.getToken()).toBe(TOKEN);
  });

  it('keeps the plaintext row when the ciphertext does not verify', async () => {
    await writeLegacyToken(TOKEN);
    const service = new SettingsService(db, fakeStorage({ decryptString: () => 'something else' }));
    await expect(service.migrateLegacyToken()).rejects.toThrow('could not be verified');
    expect(await db.getLegacyToken()).toBe(TOKEN);
    expect(await db.getEncryptedToken()).toBeNull();
  });

  it('drops an empty legacy row without touching the encrypted token', async () => {
    const service = new SettingsService(db, fakeStorage());
    await service.save({ githubToken: TOKEN });
    await writeLegacyToken('');
    await service.migrateLegacyToken();
    expect(await db.getLegacyToken()).toBeNull();
    expect(await service.getToken()).toBe(TOKEN);
  });
});

describe('saving', () => {
  it('stores only ciphertext and never exposes the token publicly', async () => {
    const service = new SettingsService(db, fakeStorage());
    await service.save({ githubToken: TOKEN, theme: 'light' });
    expect(fileContains(TOKEN)).toBe(false);

    const settings = await service.getPublicSettings();
    expect(settings).toMatchObject({ hasGithubToken: true, secureStorageAvailable: true, theme: 'light' });
    expect(JSON.stringify(settings)).not.toContain(TOKEN);
  });

  it('keeps the token when omitted and removes it when empty', async () => {
    const service = new SettingsService(db, fakeStorage());
    await service.save({ githubToken: TOKEN });
    await service.save({ aiTool: 'codex', aiToolPaths: { codex: '/bin/tool' } });
    expect(await service.getPublicSettings()).toMatchObject({ aiTool: 'codex', aiToolPaths: { codex: '/bin/tool' } });
    expect(await service.getToken()).toBe(TOKEN);
    await service.save({ githubToken: '' });
    expect(await service.getToken()).toBe('');
    expect(await db.getEncryptedToken()).toBeNull();
  });

  it('refuses a token when encryption is unavailable', async () => {
    const service = new SettingsService(db, fakeStorage({ isEncryptionAvailable: () => false }));
    await expect(service.save({ githubToken: TOKEN, theme: 'light' })).rejects.toThrow('keychain is unavailable');
    expect(fileContains(TOKEN)).toBe(false);
    await service.save({ theme: 'light' });
    expect((await service.getPublicSettings()).theme).toBe('light');
  });

  it('treats a failed decrypt as no token', async () => {
    await new SettingsService(db, fakeStorage()).save({ githubToken: TOKEN });
    const decryptString = () => {
      throw new Error('bad key');
    };
    const broken = new SettingsService(db, fakeStorage({ decryptString }));
    expect((await broken.getPublicSettings()).hasGithubToken).toBe(false);
  });
});
