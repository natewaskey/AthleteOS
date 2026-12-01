// Motiq: Google Sheets live link (Supabase Edge Function named "sheet"). Turn "Verify JWT" OFF for this
// function: Google Sheets fetches it without a login. It only answers for a valid token, and only with the
// snapshot a coach published (training data, never wellness, pain or body weight).
//   GET /functions/v1/sheet?t=<token>  ->  text/csv
// Deploy: supabase functions deploy sheet --no-verify-jwt
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

Deno.serve(async (req) => {
  if (req.method !== 'GET') return new Response('Method not allowed', { status: 405 });
  const t = new URL(req.url).searchParams.get('t') || '';
  if (!/^[0-9a-f]{48}$/.test(t)) return new Response('Link not found', { status: 404 });
  const { data, error } = await admin.from('sheet_links').select('csv').eq('token', t).maybeSingle();
  if (error || !data) return new Response('This link was turned off or never existed.', { status: 404 });
  return new Response(data.csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
});
