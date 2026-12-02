import { createClient } from '@supabase/supabase-js'

// Keys come from the environment, never from source. Copy .env.example to
// .env.local and fill in your project's values (Supabase dashboard →
// Project Settings → API). In CI/prod these are injected as build-time secrets.
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    'Missing Supabase configuration. Copy .env.example to .env.local and set ' +
    'VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.'
  )
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey)
