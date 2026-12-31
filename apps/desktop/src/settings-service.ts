import { CabinDatabase } from '@cabin/database';
import { AiToolId, AiToolPaths, PublicSettings, SettingsUpdate } from '@cabin/shared';

/** The part of Electron's safeStorage used here, injectable for tests. */
export interface SecureStorage {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

export class SettingsService {
  private cachedToken: string | null = null;

  constructor(
    private db: CabinDatabase,
    private secureStorage: SecureStorage
  ) {}

  /** Replaces a plaintext token from older versions with an encrypted one. */
  async migrateLegacyToken(): Promise<void> {
    const legacyToken = await this.db.getLegacyToken();
    if (legacyToken === null) return;

    if (legacyToken) {
      if (!this.secureStorage.isEncryptionAvailable()) {
        console.warn('[Settings] Secure storage is unavailable. The existing token was not migrated.');
        return;
      }
      await this.db.saveEncryptedToken(this.encryptVerified(legacyToken));
      this.cachedToken = null;
    }
    await this.db.purgeLegacyToken();
  }

  async getToken(): Promise<string> {
    if (this.cachedToken === null) {
      this.cachedToken = await this.loadToken();
    }
    return this.cachedToken;
  }

  async getPublicSettings(): Promise<PublicSettings> {
    const { workspacePath, aiTool, aiToolPaths, theme } = await this.db.getSettings();
    return {
      hasGithubToken: (await this.getToken()) !== '',
      secureStorageAvailable: this.secureStorage.isEncryptionAvailable(),
      workspacePath,
      aiTool,
      aiToolPaths,
      theme,
    };
  }

  async getAiSettings(): Promise<{ aiTool: AiToolId | null; aiToolPaths: AiToolPaths }> {
    const { aiTool, aiToolPaths } = await this.db.getSettings();
    return { aiTool, aiToolPaths };
  }

  async save({ githubToken, ...settings }: SettingsUpdate): Promise<void> {
    if (githubToken !== undefined) {
      await this.saveToken(githubToken);
    }
    await this.db.saveSettings(settings);
  }

  private async saveToken(token: string): Promise<void> {
    if (token) {
      if (!this.secureStorage.isEncryptionAvailable()) {
        throw new Error('The system keychain is unavailable, so the GitHub token was not saved.');
      }
      await this.db.saveEncryptedToken(this.encryptVerified(token));
    } else {
      await this.db.deleteEncryptedToken();
    }
    this.cachedToken = null;

    if ((await this.db.getLegacyToken()) !== null) {
      await this.db.purgeLegacyToken();
    }
  }

  private async loadToken(): Promise<string> {
    // A plaintext row only remains when it could not be migrated
    const legacyToken = await this.db.getLegacyToken();
    if (legacyToken) return legacyToken;

    const ciphertext = await this.db.getEncryptedToken();
    if (!ciphertext) return '';
    try {
      return this.secureStorage.decryptString(Buffer.from(ciphertext, 'base64'));
    } catch {
      console.warn('[Settings] The saved GitHub token could not be decrypted. It must be entered again.');
      return '';
    }
  }

  private encryptVerified(token: string): string {
    const ciphertext = this.secureStorage.encryptString(token).toString('base64');
    if (this.secureStorage.decryptString(Buffer.from(ciphertext, 'base64')) !== token) {
      throw new Error('The GitHub token could not be verified after encryption, so it was not saved.');
    }
    return ciphertext;
  }
}
