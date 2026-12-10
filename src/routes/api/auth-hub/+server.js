import { json } from '@sveltejs/kit';
import { authHubFetch, resolveAuthHubFromUrl } from '$lib/server/authhub/hub.js';
import { configKeysOf } from '$lib/authhub-config.js';

/**
 * GET — list all connectors (service configs) of the `?env=` Auth Hub.
 *
 * SECURITY: any signed-in user can call this, and the upstream objects carry
 * clientSecret — answer only each connector's id and the *names* of its config
 * keys. Values are read one connector at a time through the admin-only
 * GET /api/auth-hub/service-config.
 *
 * Answers `[{serviceId, configKeys}]`.
 */
export async function GET({ url }) {
    const { hub, error, status } = resolveAuthHubFromUrl(url);
    if (!hub) {
        return json({ error }, { status });
    }

    try {
        const res = await authHubFetch(hub, '/service-config');

        if (!res.ok) {
            const text = await res.text();
            return json({ error: `Auth Hub API error: ${res.status} ${text}` }, { status: res.status });
        }

        const data = await res.json();
        /** @type {Array<Record<string, unknown>>} */
        let list = [];
        if (Array.isArray(data)) {
            list = data;
        } else if (data && typeof data === 'object') {
            list = Object.entries(data).map(([key, value]) => ({
                service: key,
                .../** @type {any} */ (value)
            }));
        }

        return json(
            list.map((c) => ({ serviceId: c?.serviceId, configKeys: configKeysOf(c) }))
        );
    } catch (err) {
        return json({ error: `Failed to connect to Auth Hub: ${err.message}` }, { status: 500 });
    }
}
