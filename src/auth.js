import { SvelteKitAuth } from '@auth/sveltekit';
import Google from '@auth/sveltekit/providers/google';
import { env } from '$env/dynamic/private';

export const { handle, signIn, signOut } = SvelteKitAuth(async (event) => {
	return {
		providers: [
			Google({
				clientId: env.GOOGLE_CLIENT_ID,
				clientSecret: env.GOOGLE_CLIENT_SECRET,
				// Always show Google's account chooser, filtered to the appmixer.ai
				// Workspace: with one signed-in Google account (a phone), Google would
				// otherwise pick it silently and a personal account ends in "Access Denied"
				authorization: { params: { prompt: 'select_account', hd: 'appmixer.ai' } }
			})
		],
		secret: env.AUTH_SECRET,
		trustHost: true,
		callbacks: {
			async signIn({ user, profile }) {
				// Only allow verified accounts of the appmixer.ai Google Workspace.
				// `hd` in the authorization params above only filters the account
				// chooser; the ID token's `hd` claim is what Google vouches for.
				const email = (profile?.email || user.email || '').toLowerCase();
				return (
					profile?.hd === 'appmixer.ai' &&
					profile?.email_verified === true &&
					email.endsWith('@appmixer.ai')
				);
			},
			async session({ session, token }) {
				// Include email in session
				if (session.user && token.email) {
					session.user.email = token.email;
				}
				return session;
			},
			async jwt({ token, user }) {
				if (user) {
					token.email = user.email;
				}
				return token;
			}
		}
	};
});
