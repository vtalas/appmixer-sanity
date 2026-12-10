import { json } from '@sveltejs/kit';
import { getUserSettings, setUserSettings, SETTING_KEYS } from '$lib/db/settings.js';
import { APPMIXER_BASE_URL, APPMIXER_USERNAME, APPMIXER_PASSWORD } from '$env/static/private';
import { isEnvAccount } from '$lib/api/appmixer.js';

/** @type {import('./$types').RequestHandler} */
export async function GET({ locals }) {
    const session = await locals.auth();
    if (!session?.user?.email) {
        return json({ error: 'Unauthorized' }, { status: 401 });
    }

    const userId = session.user.email;
    const settings = await getUserSettings(userId, [
        SETTING_KEYS.APPMIXER_BASE_URL,
        SETTING_KEYS.APPMIXER_USERNAME,
        SETTING_KEYS.APPMIXER_PASSWORD
    ]);

    // Check if custom credentials are set (don't expose actual password)
    const hasEnvCredentials = !!(APPMIXER_BASE_URL && APPMIXER_USERNAME && APPMIXER_PASSWORD);
    const hasCustomCredentials = !!(settings[SETTING_KEYS.APPMIXER_BASE_URL] && settings[SETTING_KEYS.APPMIXER_USERNAME] && settings[SETTING_KEYS.APPMIXER_PASSWORD]);

    return json({
        baseUrl: settings[SETTING_KEYS.APPMIXER_BASE_URL] || APPMIXER_BASE_URL || '',
        username: settings[SETTING_KEYS.APPMIXER_USERNAME] || APPMIXER_USERNAME || '',
        hasEnvCredentials,
        hasCustomCredentials,
        defaults: {
            baseUrl: APPMIXER_BASE_URL || '',
            username: APPMIXER_USERNAME || ''
        }
    });
}

/** @type {import('./$types').RequestHandler} */
export async function POST({ request, locals }) {
    const session = await locals.auth();
    if (!session?.user?.email) {
        return json({ error: 'Unauthorized' }, { status: 401 });
    }

    const userId = session.user.email;
    const { baseUrl, username, password, clearCredentials } = await request.json();

    if (clearCredentials) {
        // Clear custom credentials by setting empty values
        await setUserSettings(userId, {
            [SETTING_KEYS.APPMIXER_BASE_URL]: '',
            [SETTING_KEYS.APPMIXER_USERNAME]: '',
            [SETTING_KEYS.APPMIXER_PASSWORD]: ''
        });
        return json({ success: true });
    }

    if (typeof baseUrl !== 'string' || typeof username !== 'string' || !baseUrl.trim() || !username.trim()) {
        return json({ error: 'Base URL and username are required' }, { status: 400 });
    }

    let parsed;
    try {
        parsed = new URL(baseUrl.trim());
    } catch {
        return json({ error: 'Base URL is not a valid URL' }, { status: 400 });
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return json({ error: 'Base URL must be an http(s) URL' }, { status: 400 });
    }

    const settingsToSave = {
        [SETTING_KEYS.APPMIXER_BASE_URL]: baseUrl.trim(),
        [SETTING_KEYS.APPMIXER_USERNAME]: username.trim()
    };

    // Only update password if provided
    if (typeof password === 'string' && password.trim()) {
        settingsToSave[SETTING_KEYS.APPMIXER_PASSWORD] = password.trim();
    } else if (!isEnvAccount(baseUrl, username)) {
        // The env password is used for the env instance and account only, so
        // another instance or account needs its own
        const stored = await getUserSettings(userId, [SETTING_KEYS.APPMIXER_PASSWORD]);
        if (!stored[SETTING_KEYS.APPMIXER_PASSWORD]) {
            return json(
                { error: 'Password is required for an instance or account other than the default one' },
                { status: 400 }
            );
        }
    }

    await setUserSettings(userId, settingsToSave);

    return json({ success: true });
}
