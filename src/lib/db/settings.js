import { getDb } from './index.js';
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { env } from '$env/dynamic/private';

// Settings holding a credential are stored encrypted (AES-256-GCM), so a leaked
// database or a read-only DB token does not hand out GitHub tokens and passwords.
// Key: SETTINGS_ENCRYPTION_KEY, else derived from AUTH_SECRET — rotating it makes
// stored credentials unreadable, which reads as "not set" (users enter them again).
const ENCRYPTED_PREFIX = 'enc:v1:';

/** @returns {Buffer} */
function encryptionKey() {
    const secret = env.SETTINGS_ENCRYPTION_KEY || env.AUTH_SECRET;
    if (!secret) throw new Error('SETTINGS_ENCRYPTION_KEY or AUTH_SECRET must be set to store credentials');
    return Buffer.from(hkdfSync('sha256', secret, 'appmixer-sanity', 'user-settings v1', 32));
}

/** @param {string} plain */
function encrypt(plain) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return ENCRYPTED_PREFIX + Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}

/**
 * @param {string} stored
 * @returns {string|null} null when it can't be decrypted (another key)
 */
function decrypt(stored) {
    try {
        const raw = Buffer.from(stored.slice(ENCRYPTED_PREFIX.length), 'base64');
        const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), raw.subarray(0, 12));
        decipher.setAuthTag(raw.subarray(12, 28));
        return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
    } catch {
        return null;
    }
}

/** @param {string} key @param {string} value */
function toStored(key, value) {
    return SECRET_KEYS.has(key) && value ? encrypt(value) : value;
}

/**
 * Plain value of a stored one. A credential saved before encryption is
 * re-saved encrypted the first time it is read.
 * @param {string} userId @param {string} key @param {string|null} stored
 * @returns {string|null}
 */
function fromStored(userId, key, stored) {
    if (!SECRET_KEYS.has(key) || !stored) return stored;
    if (stored.startsWith(ENCRYPTED_PREFIX)) return decrypt(stored);
    setUserSetting(userId, key, stored).catch((err) =>
        console.error(`[settings] Encrypting the stored ${key} failed:`, err.message)
    );
    return stored;
}

/**
 * Get a user setting value by key
 * @param {string} userId
 * @param {string} key
 * @returns {Promise<string|null>}
 */
export async function getUserSetting(userId, key) {
    const result = await getDb().execute({
        sql: 'SELECT value FROM user_settings WHERE user_id = ? AND key = ?',
        args: [userId, key]
    });
    return fromStored(userId, key, /** @type {string|null} */ (result.rows[0]?.value ?? null)) || null;
}

/**
 * Get multiple user settings by keys
 * @param {string} userId
 * @param {string[]} keys
 * @returns {Promise<Record<string, string>>}
 */
export async function getUserSettings(userId, keys) {
    if (keys.length === 0) return {};

    const placeholders = keys.map(() => '?').join(', ');
    const result = await getDb().execute({
        sql: `SELECT key, value FROM user_settings WHERE user_id = ? AND key IN (${placeholders})`,
        args: [userId, ...keys]
    });

    const settings = {};
    for (const row of result.rows) {
        const key = /** @type {string} */ (row.key);
        const value = fromStored(userId, key, /** @type {string|null} */ (row.value));
        if (value != null) settings[key] = value;
    }
    return settings;
}

/**
 * Set a user setting value
 * @param {string} userId
 * @param {string} key
 * @param {string} value
 */
export async function setUserSetting(userId, key, value) {
    await getDb().execute({
        sql: `INSERT INTO user_settings (user_id, key, value, updated_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)
              ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
        args: [userId, key, toStored(key, value)]
    });
}

/**
 * Set multiple user settings at once
 * @param {string} userId
 * @param {Record<string, string>} settings
 */
export async function setUserSettings(userId, settings) {
    const db = getDb();
    for (const [key, value] of Object.entries(settings)) {
        await db.execute({
            sql: `INSERT INTO user_settings (user_id, key, value, updated_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)
                  ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
            args: [userId, key, toStored(key, value)]
        });
    }
}

// Setting keys
export const SETTING_KEYS = {
    GITHUB_REPO_OWNER: 'github_repo_owner',
    GITHUB_REPO_NAME: 'github_repo_name',
    GITHUB_REPO_BRANCH: 'github_repo_branch',
    GITHUB_TOKEN: 'github_token',
    APPMIXER_BASE_URL: 'appmixer_base_url',
    APPMIXER_USERNAME: 'appmixer_username',
    APPMIXER_PASSWORD: 'appmixer_password',
    /** JSON list of the flows /ops shows next to the hub integrations: [{flowId, label, baseUrl, addedAt}] */
    OPS_WATCHED_FLOWS: 'ops_watched_flows'
};

/** Settings that hold a credential — stored encrypted */
const SECRET_KEYS = new Set([SETTING_KEYS.GITHUB_TOKEN, SETTING_KEYS.APPMIXER_PASSWORD]);
