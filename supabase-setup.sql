-- Chat Simples — rodar UMA VEZ no editor SQL do banco (Lovable Cloud / Supabase).
-- Cria a tabela de mensagens e libera leitura e envio para qualquer visitante,
-- sem login. Não há edição nem exclusão por visitante.

create table if not exists public.messages (
  id bigint generated always as identity primary key,
  name text not null,
  content text not null check (char_length(content) <= 20000),
  created_at timestamptz not null default now()
);

alter table public.messages enable row level security;

drop policy if exists "messages_read_all" on public.messages;
create policy "messages_read_all"
  on public.messages for select
  using (true);

drop policy if exists "messages_insert_all" on public.messages;
create policy "messages_insert_all"
  on public.messages for insert
  with check (char_length(name) between 1 and 60 and char_length(content) between 1 and 20000);

-- Realtime: mensagens novas aparecem sem recarregar a página.
alter publication supabase_realtime add table public.messages;
