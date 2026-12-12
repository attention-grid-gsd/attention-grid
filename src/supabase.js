// Supabase client. If the two environment variables are missing, the site runs in
// "local mode": everything works, but nothing is saved and the QR/results link is disabled.
import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const supabase = url && key
  ? createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  : null;

export const isLocalMode = !supabase;
