import { createClient } from "@supabase/supabase-js";

// Lovable Cloud injeta estas variáveis no projeto. Também aceita a chave
// anônima com o nome antigo, caso o projeto já use esse padrão.
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  import.meta.env.VITE_SUPABASE_ANON_KEY) as string | undefined;

export const supabaseConfigured = Boolean(url && key);

export const supabase = supabaseConfigured
  ? createClient(url!, key!)
  : null;
