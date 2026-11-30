-- Chat Simples — grupos: rodar UMA VEZ no editor SQL do banco (Lovable Cloud / Supabase).
-- Cria a tabela de grupos, semeia os 4 grupos iniciais e liga cada mensagem a
-- um grupo (o Geral). Acesso continua aberto, sem login — igual ao resto do app.
-- O código (src/App.tsx) usa exatamente estes nomes: groups (id, slug, name,
-- description, created_at) e messages.group_id. Não renomear.
-- Seguro para rodar mais de uma vez: tudo aqui é idempotente.

create table if not exists public.groups (
  id bigint generated always as identity primary key,
  slug text not null unique,
  name text not null,
  description text,
  created_at timestamptz not null default now()
);

insert into public.groups (slug, name, description) values
  ('geral', 'Geral', 'Conversa geral do chat.'),
  ('toptree', 'TopTree', 'TopTree — plantas adultas premium.'),
  ('bonelli-arquitetura', 'Bonelli Arquitetura', 'Bonelli Arquitetura.'),
  ('braba-lab', 'Braba Lab', 'Braba Lab — criação e automação com IA.')
on conflict (slug) do nothing;

alter table public.messages
  add column if not exists group_id bigint references public.groups (id);

-- Todas as mensagens existentes vão para o grupo Geral; a partir daí o grupo
-- passa a ser obrigatório, com o Geral como padrão para novos envios.
do $$
declare
  geral_id bigint;
begin
  select id into geral_id from public.groups where slug = 'geral';
  if geral_id is null then
    raise exception 'grupo Geral não encontrado';
  end if;

  update public.messages set group_id = geral_id where group_id is null;

  execute format(
    'alter table public.messages alter column group_id set default %s',
    geral_id
  );
  alter table public.messages alter column group_id set not null;
end $$;

alter table public.groups enable row level security;

drop policy if exists "groups_read_all" on public.groups;
create policy "groups_read_all"
  on public.groups for select
  using (true);

drop policy if exists "groups_insert_all" on public.groups;
create policy "groups_insert_all"
  on public.groups for insert
  with check (true);

-- Realtime: grupos novos e mensagens novas aparecem sem recarregar a página.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'groups'
  ) then
    alter publication supabase_realtime add table public.groups;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'messages'
  ) then
    alter publication supabase_realtime add table public.messages;
  end if;
end $$;
