# Turning on plans and billing

Billing is off. Until you switch it on, every athlete and team has every feature and nobody sees a checkout.

## What's built

**Athlete memberships (Motiq 2.0)**
- **Motiq Free:** 3 form checks a calendar month and 1 program the athlete builds themselves. Anything a coach assigns always works, and coaches are never limited.
- **Motiq Pro:** no limits. $9.99 a month, $79 a year, or $29 for a 4-month season pass that's paid once and doesn't renew (founding beta prices).
- Athletes on a team with a paid Team or School plan get Pro included.
- Athletes under 18 don't pay. Their upgrade screen shows their parent code. The parent signs in with their own account, and under **Your athletes** taps **Unlock Pro**. Once a parent manages an athlete, the server refuses a checkout from the athlete's own login.
- Database (`supabase/schema.sql`, "Motiq 2.0"): `pro_memberships` (one row per athlete login, with who paid), `feature_usage` (form checks counted per month by `use_feature`), `my_membership()`, `children_membership()`. The limits live in `app_config.free_form_checks` and `app_config.free_programs`.
- App: `src/membership.js` (the Membership card in athlete Settings, the upgrade sheet, the gates in the form checker and program builder) and the **Unlock Pro** line in the parent list.

**Team plans (Motiq 1.0)**
- `public.subscriptions` and `public.team_plan(team)`. The database enforces roster size (free 15, Team 40, School unlimited).
- Settings › Plan for coaches.

**Stripe** (`supabase/functions/billing`): Checkout, the customer portal and the webhook that updates both tables.

What isn't locked: form analysis runs on the phone, and live coaching sets aren't counted. People who aren't signed in aren't limited.

## Steps (when you're ready to charge)

Do everything in Stripe **test mode** first.

1. Create a Stripe account (an adult account holder; ideally your LLC and its bank account). Set the statement descriptor to MOTIQ and add the logo under Settings › Branding.
   In Settings › Public details, add the Terms of Service URL (https://getmotiq.app/terms.html) and Privacy URL. Checkout asks buyers to tick the terms box and shows the auto-renewal wording, and it refuses to open without that URL.
2. Create products and prices, and copy each price id (`price_...`):
   - Motiq Pro: $9.99 monthly (recurring), $79 yearly (recurring), $29 season pass (**one-time**)
   - Team: $69 monthly (recurring), $249 per season (recurring every 4 months, or one you renew by hand)
   - School: yearly (recurring)
3. Customer portal (Settings › Billing › Customer portal): allow cancelling, switching plans, updating the card and viewing invoices.
4. Customer emails (Settings › Customer emails): receipts, failed payments, upcoming renewals.
5. Promotion codes for founding members if you want them (checkout accepts codes).
6. Deploy the function: `supabase functions deploy billing --no-verify-jwt`.
7. Supabase › Edge Functions › Secrets: `STRIPE_SECRET_KEY`, `STRIPE_PRICE_PRO_MONTH`, `STRIPE_PRICE_PRO_YEAR`, `STRIPE_PRICE_PRO_SEASON`, `STRIPE_PRICE_TEAM_MONTH`, `STRIPE_PRICE_TEAM_SEASON`, `STRIPE_PRICE_SCHOOL_YEAR`, `APP_URL` (https://getmotiq.app/).
8. Stripe › Developers › Webhooks: add `https://<project>.supabase.co/functions/v1/billing/webhook` for the events `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted` and `checkout.session.completed`. Put its signing secret in `STRIPE_WEBHOOK_SECRET`.
9. Run `supabase/schema.sql` in the SQL editor (adds the membership tables).
10. Test with Stripe's test card 4242 4242 4242 4242: buy Pro as an adult athlete, unlock Pro as a parent, buy a season pass, then cancel from Manage billing.
11. Switch on: `update app_config set billing_enabled = true;`
12. Go live: repeat steps 2 to 8 in live mode with live keys.

To switch it off again: `update app_config set billing_enabled = false;`

To change the free limits: `update app_config set free_form_checks = 5, free_programs = 1;`
