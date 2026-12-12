// Motiq: plans and billing (Supabase Edge Function named "billing"). OFF until Stripe is set up:
// with no STRIPE_SECRET_KEY it answers 503 and the app says billing isn't switched on.
// Turn "Verify JWT" OFF for this function (Stripe's webhook has no Supabase login); it checks callers itself.
//
// Routes (under /functions/v1/billing):
//   POST /checkout {team, plan, period}   signed-in coach (or solo athlete for "plus") -> { url } to Stripe Checkout
//   POST /portal {team}                   signed-in coach -> { url } to the Stripe customer portal (cancel, change card)
//   POST /pro/checkout {period, child?}   Motiq Pro for an athlete (Motiq 2.0). period: month | year | season.
//                                         Without child: the signed-in athlete buys for themselves (refused when a
//                                         parent manages them). With child (a parent code): that parent buys for
//                                         the athlete they manage.
//   POST /pro/portal {child?}             the payer -> { url } to the Stripe customer portal
//   POST /webhook                         Stripe events: keeps public.subscriptions and public.pro_memberships in step
//
// Secrets (Edge Functions -> Secrets):
//   STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET
//   STRIPE_PRICE_PRO_MONTH, STRIPE_PRICE_PRO_YEAR (recurring), STRIPE_PRICE_PRO_SEASON (one-time, 4 months)
//   STRIPE_PRICE_TEAM_MONTH, STRIPE_PRICE_TEAM_SEASON, STRIPE_PRICE_SCHOOL_YEAR (Stripe price ids)
//   APP_URL: where Stripe sends people back, e.g. https://getmotiq.app/
// Then set app_config.billing_enabled = true in the SQL editor to start enforcing plans.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import Stripe from 'npm:stripe@16.12.0';

const PRICES: Record<string, string | undefined> = {
  'plus:month': Deno.env.get('STRIPE_PRICE_PRO_MONTH') || Deno.env.get('STRIPE_PRICE_PLUS_MONTH'),
  'team:month': Deno.env.get('STRIPE_PRICE_TEAM_MONTH'),
  'team:season': Deno.env.get('STRIPE_PRICE_TEAM_SEASON'),
  'school:year': Deno.env.get('STRIPE_PRICE_SCHOOL_YEAR'),
};
const PRO_PRICES: Record<string, string | undefined> = {
  month: Deno.env.get('STRIPE_PRICE_PRO_MONTH'),
  year: Deno.env.get('STRIPE_PRICE_PRO_YEAR'),
  season: Deno.env.get('STRIPE_PRICE_PRO_SEASON'),
};
const SEASON_DAYS = 122; // the season pass: 4 months, paid once, no auto-renew

function cors(req: Request): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': req.headers.get('Origin') || '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, content-type, apikey',
    Vary: 'Origin',
  };
}
const json = (req: Request, status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  const key = Deno.env.get('STRIPE_SECRET_KEY');
  if (!key) return json(req, 503, { error: 'Billing isn’t switched on yet.' });
  const stripe = new Stripe(key, { apiVersion: '2024-06-20' });
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const path = new URL(req.url).pathname.replace(/^.*\/billing/, '');
  const appUrl = Deno.env.get('APP_URL') || req.headers.get('Origin') || '';

  if (path === '/webhook') {
    const sig = req.headers.get('stripe-signature') || '';
    let event: Stripe.Event;
    try {
      event = await stripe.webhooks.constructEventAsync(await req.text(), sig, Deno.env.get('STRIPE_WEBHOOK_SECRET')!);
    } catch {
      return json(req, 400, { error: 'Bad signature' });
    }
    if (event.type.startsWith('customer.subscription.') && (event.data.object as Stripe.Subscription).metadata.kind === 'pro') {
      // Motiq Pro monthly or yearly.
      const s = event.data.object as Stripe.Subscription;
      await admin.from('pro_memberships').upsert({
        user_id: s.metadata.user,
        plan: 'pro',
        period: s.metadata.period === 'year' ? 'year' : 'month',
        status: event.type === 'customer.subscription.deleted' ? 'canceled' : s.status,
        current_period_end: new Date(s.current_period_end * 1000).toISOString(),
        payer: s.metadata.payer || s.metadata.user,
        stripe_customer: String(s.customer),
        stripe_subscription: s.id,
        updated_at: new Date().toISOString(),
      });
    } else if (event.type === 'checkout.session.completed' && (event.data.object as Stripe.Checkout.Session).metadata?.kind === 'pro-season') {
      // The season pass is a one-time payment: 4 months from today, or added on to time already paid for.
      const cs = event.data.object as Stripe.Checkout.Session;
      const user = cs.metadata!.user;
      const { data: had } = await admin.from('pro_memberships').select('current_period_end, status').eq('user_id', user).maybeSingle();
      const from = had?.current_period_end && had.status !== 'canceled' && new Date(had.current_period_end) > new Date() ? new Date(had.current_period_end) : new Date();
      await admin.from('pro_memberships').upsert({
        user_id: user,
        plan: 'pro',
        period: 'season',
        status: 'active',
        current_period_end: new Date(from.getTime() + SEASON_DAYS * 86400000).toISOString(),
        payer: cs.metadata!.payer || user,
        stripe_customer: cs.customer ? String(cs.customer) : null,
        stripe_subscription: null,
        updated_at: new Date().toISOString(),
      });
    } else if (event.type.startsWith('customer.subscription.')) {
      const s = event.data.object as Stripe.Subscription;
      const team = s.metadata.team, plan = s.metadata.plan;
      if (team && plan) {
        await admin.from('subscriptions').upsert({
          team_id: team,
          plan,
          status: event.type === 'customer.subscription.deleted' ? 'canceled' : s.status,
          current_period_end: new Date(s.current_period_end * 1000).toISOString(),
          stripe_customer: String(s.customer),
          stripe_subscription: s.id,
          updated_at: new Date().toISOString(),
        });
      }
    }
    return json(req, 200, { received: true });
  }

  // Everything else needs a signed-in member of the team.
  const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: u } = await admin.auth.getUser(jwt);
  if (!u?.user) return json(req, 401, { error: 'Sign in first.' });
  const body = await req.json().catch(() => ({}));

  // ---- Motiq Pro (athlete memberships) ----
  if (path === '/pro/checkout' || path === '/pro/portal') {
    // Who the membership is for. A parent passes their athlete's parent code; an athlete buys for themselves.
    let user = u.user.id;
    if (body.child) {
      const { data: g } = await admin.from('guardian_links').select('team_id, athlete_id, guardian').eq('code', String(body.child).trim().toUpperCase()).maybeSingle();
      if (!g || g.guardian !== u.user.id) return json(req, 403, { error: 'Only the parent who manages this athlete can do that.' });
      const { data: tm } = await admin.from('team_members').select('user_id').eq('team_id', g.team_id).eq('athlete_id', g.athlete_id).eq('role', 'athlete').limit(1).maybeSingle();
      if (!tm) return json(req, 404, { error: 'That athlete hasn’t finished joining yet.' });
      user = tm.user_id;
    }
    if (path === '/pro/portal') {
      const { data: m } = await admin.from('pro_memberships').select('stripe_customer, payer').eq('user_id', user).maybeSingle();
      if (!m?.stripe_customer || (m.payer && m.payer !== u.user.id)) return json(req, 404, { error: 'No membership paid from this account.' });
      const p = await stripe.billingPortal.sessions.create({ customer: m.stripe_customer, return_url: `${appUrl}#settings` });
      return json(req, 200, { url: p.url });
    }
    if (!body.child) {
      // Under 18s don't pay themselves: once a parent manages them, the parent buys.
      const { data: links } = await admin.from('team_members').select('team_id, athlete_id').eq('user_id', user).not('athlete_id', 'is', null);
      for (const l of links || []) {
        const { data: g } = await admin.from('guardian_links').select('guardian').eq('team_id', l.team_id).eq('athlete_id', l.athlete_id).maybeSingle();
        if (g) return json(req, 403, { error: 'A parent or guardian buys Pro for you from their parent account.' });
      }
      if (body.minor) return json(req, 403, { error: 'A parent or guardian buys Pro for you from their parent account.' });
    }
    const period = ['month', 'year', 'season'].includes(body.period) ? body.period : 'month';
    const price = PRO_PRICES[period];
    if (!price) return json(req, 400, { error: 'That option isn’t available yet.' });
    const meta = { kind: period === 'season' ? 'pro-season' : 'pro', user, payer: u.user.id, period };
    const session = await stripe.checkout.sessions.create({
      mode: period === 'season' ? 'payment' : 'subscription',
      line_items: [{ price, quantity: 1 }],
      customer_email: u.user.email,
      allow_promotion_codes: true, // founding member codes
      metadata: meta,
      // Clear consent to the terms and to auto-renewal (needs a Terms of Service URL in Stripe › Settings › Public details).
      consent_collection: { terms_of_service: 'required' },
      custom_text: {
        submit: {
          message:
            period === 'season'
              ? 'One payment for 4 months of Motiq Pro. It does not renew.'
              : `Motiq Pro renews automatically every ${period} at this price until you cancel. Cancel any time in Motiq › Settings › Membership › Manage billing.`,
        },
      },
      ...(period === 'season' ? { customer_creation: 'always' as const } : { subscription_data: { metadata: meta } }),
      success_url: `${appUrl}#settings?billing=done`,
      cancel_url: `${appUrl}#settings`,
    });
    return json(req, 200, { url: session.url });
  }

  const { data: m } = await admin.from('team_members').select('role, teams(solo, name)').eq('team_id', body.team).eq('user_id', u.user.id).maybeSingle();
  const solo = !!(m as any)?.teams?.solo;
  if (!m || (m.role !== 'coach' && !(solo && body.plan === 'plus'))) return json(req, 403, { error: 'Only the team’s coach can manage its plan.' });

  if (path === '/checkout') {
    const price = PRICES[`${body.plan}:${body.period}`];
    if (!price) return json(req, 400, { error: 'That plan isn’t available.' });
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      line_items: [{ price, quantity: 1 }],
      customer_email: u.user.email,
      allow_promotion_codes: true, // founding-team codes
      consent_collection: { terms_of_service: 'required' },
      custom_text: { submit: { message: 'Your plan renews automatically at this price until you cancel. Cancel any time in Motiq › Settings › Plan › Manage billing.' } },
      subscription_data: { metadata: { team: body.team, plan: body.plan } },
      success_url: `${appUrl}#settings?billing=done`,
      cancel_url: `${appUrl}#settings`,
    });
    return json(req, 200, { url: session.url });
  }
  if (path === '/portal') {
    const { data: s } = await admin.from('subscriptions').select('stripe_customer').eq('team_id', body.team).maybeSingle();
    if (!s?.stripe_customer) return json(req, 404, { error: 'No paid plan on this team yet.' });
    const p = await stripe.billingPortal.sessions.create({ customer: s.stripe_customer, return_url: `${appUrl}#settings` });
    return json(req, 200, { url: p.url });
  }
  return json(req, 404, { error: 'Not found' });
});
