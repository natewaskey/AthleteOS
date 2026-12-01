# Motiq's address: getmotiq.app

Motiq lives at **https://getmotiq.app/**. The domain is registered with Cloudflare, its DNS records are
set to **DNS only** (grey cloud) and point at GitHub Pages, and the repo's `CNAME` file holds `getmotiq.app`.
The old address `https://natewaskey.github.io/AthleteOS/` redirects to it automatically.

- `https://getmotiq.app/` always shows the landing page (with the full demo). Sign-in, password-reset
  and invite links, links to a screen (`#route`), and the installed home-screen app open the app directly.
- `https://getmotiq.app/?start` always opens the app (the landing page's buttons use it).
- `https://getmotiq.app/welcome.html` is the landing page itself.

The app works on any address: links, sign-in redirects, the 404 page and the home-screen app all use
whatever address the app is opened from.

## DNS records (Cloudflare, DNS only)

| Type | Name | Value |
|---|---|---|
| A | `@` | `185.199.108.153` |
| A | `@` | `185.199.109.153` |
| A | `@` | `185.199.110.153` |
| A | `@` | `185.199.111.153` |
| CNAME | `www` | `natewaskey.github.io` |

Then **GitHub → repo Settings → Pages → Custom domain** shows `getmotiq.app` with a green check. When the
certificate is ready, tick **Enforce HTTPS** (it can take up to an hour or two after DNS is set). If the
box is greyed out, remove the domain, Save, add it back, Save, and wait again.

## Sign-in on the new address

- **Supabase → Authentication → URL Configuration** (project `rpvwbmuwchhihosryhjn`):
  - **Site URL**: `https://getmotiq.app/`
  - **Redirect URLs**: add `https://getmotiq.app/**` and `https://www.getmotiq.app/**`. Keep
    `https://natewaskey.github.io/AthleteOS/**` for a while so old links and installed apps still work.
- **Google Cloud console → APIs & Services → Credentials → your OAuth 2.0 Client ID**:
  - **Authorized JavaScript origins**: add `https://getmotiq.app` and `https://www.getmotiq.app`
    (no trailing slash). Keep `https://natewaskey.github.io`.
  - **Authorized redirect URIs**: no change (it is the Supabase callback,
    `https://rpvwbmuwchhihosryhjn.supabase.co/auth/v1/callback`).
- **Google Cloud console → OAuth consent screen → Branding**: set the home page, privacy policy and terms
  links to `https://getmotiq.app/welcome.html`, `/privacy.html` and `/terms.html`, and add `getmotiq.app`
  under **Authorized domains**.
- **Supabase → Edge Functions → Secrets**: if `APP_URL` is set, change it to `https://getmotiq.app/`.

## Moving people over

- Anyone signed in just signs in again at the new address; their data comes down from the cloud.
- Data kept only on a device (people who chose "Continue without an account") stays with the old
  address, because browsers keep each address's data separately. Ask them to export it
  (Settings → Advanced → Export) and import it at the new address, or to sign in first.
- People who added the old address to their home screen should add the new one and delete the old icon.
