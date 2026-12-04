-- ============================================================================
-- Bonibrain (clone) — BANCO NOVO, rodar UMA VEZ no editor SQL de um projeto
-- Supabase NOVO, fora da Lovable.
-- ============================================================================
-- O que é isto: os 5 SQLs originais do Bonibrain, na ordem certa de aplicação,
-- mais a criação dos grupos 5 e 6 (que no original foram criados depois do
-- seed inicial). Tudo idempotente: pode rodar mais de uma vez sem duplicar.
--
-- Ordem de aplicação (já embutida neste arquivo):
--   1. supabase-setup.sql  -> tabela messages + RLS + Realtime
--   2. groups-setup.sql    -> tabela groups + seed dos 4 grupos + group_id
--   3. grupos 5 e 6        -> Teste Reunião + Ensino de Narração
--   4. files-setup.sql     -> bucket chat-files + colunas de anexo
--   5. audio-setup.sql     -> bucket audios
--   6. access-setup.sql    -> group_members + group_requests + is_member()
--                             + seed de membros + RLS de envio (só membros)
--
-- O seed de membros do access-setup.sql percorre TODOS os grupos da tabela,
-- por isso os grupos 5 e 6 entram ANTES dele: Vítor (owner), Baldo (admin)
-- e Bidu (member) são semeados nos 6 grupos; Beto só no TopTree.
--
-- Histórico de mensagens: NÃO incluído — a exportação pelo proxy Lovable
-- devolveu HTTP 530 (projeto suspenso, error 1016). O histórico só volta
-- se o projeto Lovable for revivido (recarga de créditos) para exportar.
-- ============================================================================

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

-- Grupos 5 e 6 (no Bonibrain original foram criados após o seed inicial).
-- Slugs no mesmo padrão dos 4 primeiros (minúsculo, sem acento, com hífen).
insert into public.groups (slug, name, description) values
  ('teste-reuniao', 'Teste Reunião', 'Teste Reunião — grupo de teste.'),
  ('ensino-de-narracao', 'Ensino de Narração', 'Ensino de Narração — treinamento do Narrador.')
on conflict (slug) do nothing;

-- Chat Simples — arquivos: rodar UMA VEZ no editor SQL do banco (Lovable Cloud / Supabase).
-- Cria o bucket público "chat-files", libera baixar e enviar arquivos para qualquer
-- visitante, sem login, e adiciona as colunas de anexo na tabela messages.
-- O código (src/App.tsx) usa exatamente estes nomes de coluna:
-- file_url, file_name, file_size, file_type. Não renomear.

insert into storage.buckets (id, name, public)
values ('chat-files', 'chat-files', true)
on conflict (id) do nothing;

drop policy if exists "chat_files_read_all" on storage.objects;
create policy "chat_files_read_all"
  on storage.objects for select
  using (bucket_id = 'chat-files');

drop policy if exists "chat_files_insert_all" on storage.objects;
create policy "chat_files_insert_all"
  on storage.objects for insert
  with check (bucket_id = 'chat-files');

alter table public.messages
  add column if not exists file_url text,
  add column if not exists file_name text,
  add column if not exists file_size bigint,
  add column if not exists file_type text;

-- Chat Simples — áudio: rodar UMA VEZ no editor SQL do banco (Lovable Cloud / Supabase).
-- Cria o bucket público "audios" e libera ouvir e enviar áudio para qualquer visitante,
-- sem login. As mensagens de áudio são gravadas como arquivos .webm no bucket e o
-- link público vai no campo content da tabela messages, com o prefixo "AUDIO:".

insert into storage.buckets (id, name, public)
values ('audios', 'audios', true)
on conflict (id) do nothing;

drop policy if exists "audios_read_all" on storage.objects;
create policy "audios_read_all"
  on storage.objects for select
  using (bucket_id = 'audios');

drop policy if exists "audios_insert_all" on storage.objects;
create policy "audios_insert_all"
  on storage.objects for insert
  with check (bucket_id = 'audios');

-- Bonibrain — modelo de acesso por solicitação e aprovação.
-- Ordem do Vítor (voz, 30/11 ~15:45). SUBSTITUI o "acesso aberto" de 14:02:
-- ninguém vê grupos nem mensagens sem ser membro de um grupo. Cada pessoa ou
-- agente entra pela 1ª vez e SOLICITA participação; o Baldo (ADMINISTRADOR) +
-- o Vítor autorizam em quais grupos ela entra.
--
-- LIMITAÇÃO HONESTA (ler antes de achar que isto é segurança de verdade):
-- o app NÃO tem login — a identidade é o nome digitado na tela. Qualquer um
-- pode digitar "Bidu" e o banco não tem como saber que não é o Bidu. Por
-- isso o RLS aqui só consegue endurecer o lado do REMETENTE: o banco verifica
-- que o nome que ENVIA é membro do grupo de destino. A LEITURA continua
-- aberta no banco (a chave anônima não carrega a identidade de quem lê) e
-- é o APP que esconde grupos e mensagens de quem não é membro. Sem login
-- não dá para fechar isso no banco — e colocar a chave service_role no
-- navegador seria pior (daria acesso total a qualquer um). O controle real
-- é o fluxo de solicitação + aprovação, não uma barreira criptográfica.
--
-- O que este script faz:
--   1. Cria public.group_members (quem está em cada grupo) e
--      public.group_requests (solicitações pendentes/aprovadas/rejeitadas).
--   2. Semeia os membros iniciais: Vítor (dono), Baldo (admin) e Bidu em
--      TODOS os 4 grupos; Beto SÓ no TopTree (onde é Gerente).
--   3. Endurece o RLS: envio de mensagem só passa se o nome do remetente
--      for membro do grupo de destino (função is_member); remove a política
--      aberta de inserção em groups (o app nunca insere grupo — era ela que
--      gerava o aviso crítico "Anyone can add any record to groups" na
--      publicação da Lovable).
--   4. Não toca nas mensagens existentes: todas já estão no Geral
--      (groups-setup.sql) e continuam visíveis para os membros do Geral.
-- Seguro para rodar mais de uma vez: tudo aqui é idempotente.

create table if not exists public.group_members (
  id bigint generated always as identity primary key,
  group_id bigint not null references public.groups (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  role text not null default 'member'
    check (role in ('owner', 'admin', 'member')),
  status text not null default 'active'
    check (status in ('active', 'removed')),
  created_at timestamptz not null default now()
);

create unique index if not exists group_members_group_name_unique
  on public.group_members (group_id, lower(name));

create table if not exists public.group_requests (
  id bigint generated always as identity primary key,
  group_id bigint not null references public.groups (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now()
);

-- No máximo uma solicitação pendente por pessoa em cada grupo.
create unique index if not exists group_requests_pending_unique
  on public.group_requests (group_id, lower(name))
  where status = 'pending';

-- Verdadeiro quando o nome (sem diferenciar maiúscula/minúscula) é membro
-- ativo do grupo. SECURITY DEFINER para a política de envio poder consultar
-- a tabela mesmo com RLS ligado. Se as tabelas de acesso ainda não existirem
-- (banco com só o supabase-setup.sql), devolve verdadeiro para o chat
-- continuar aberto como antes — o endurecimento só vale depois deste script.
create or replace function public.is_member(p_name text, p_group_id bigint)
returns boolean
language plpgsql
security definer
stable
as $$
begin
  if p_name is null or p_group_id is null then
    return false;
  end if;
  return exists (
    select 1 from public.group_members
    where group_id = p_group_id
      and lower(name) = lower(btrim(p_name))
      and status = 'active'
  );
exception
  when undefined_table then
    return true;
end;
$$;

-- Semeia os membros iniciais (ordem do Vítor 30/11 ~15:45). Só roda se a
-- tabela groups existir (ou seja, depois do groups-setup.sql); num banco
-- novo sem grupos, o script continua e o resto passa a valer quando os
-- grupos forem criados — basta rodar de novo.
do $$
declare
  g record;
begin
  if not exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'groups'
  ) then
    return;
  end if;

  for g in select id, slug from public.groups loop
    if g.slug = 'toptree' then
      insert into public.group_members (group_id, name, role)
      values (g.id, 'Beto', 'member')
      on conflict (group_id, lower(name)) do nothing;
    end if;
    insert into public.group_members (group_id, name, role)
    values
      (g.id, 'Vítor', 'owner'),
      (g.id, 'Baldo', 'admin'),
      (g.id, 'Bidu', 'member')
    on conflict (group_id, lower(name)) do nothing;
  end loop;
end $$;

-- RLS das tabelas novas. A chave anônima precisa ler/escrever nelas porque
-- o app não tem login: a tela de solicitação insere o pedido, o painel do
-- administrador aprova/rejeita e lista membros. O filtro "quem pode o quê"
-- é feito no app (nome digitado) — ver a limitação honesta no topo.
alter table public.group_members enable row level security;

drop policy if exists "group_members_read_all" on public.group_members;
create policy "group_members_read_all"
  on public.group_members for select
  using (true);

drop policy if exists "group_members_insert_all" on public.group_members;
create policy "group_members_insert_all"
  on public.group_members for insert
  with check (true);

drop policy if exists "group_members_delete_all" on public.group_members;
create policy "group_members_delete_all"
  on public.group_members for delete
  using (true);

alter table public.group_requests enable row level security;

drop policy if exists "group_requests_read_all" on public.group_requests;
create policy "group_requests_read_all"
  on public.group_requests for select
  using (true);

drop policy if exists "group_requests_insert_pending" on public.group_requests;
create policy "group_requests_insert_pending"
  on public.group_requests for insert
  with check (
    status = 'pending'
    and char_length(name) between 1 and 60
  );

drop policy if exists "group_requests_update_all" on public.group_requests;
create policy "group_requests_update_all"
  on public.group_requests for update
  using (true)
  with check (status in ('pending', 'approved', 'rejected'));

-- Endurecimento do envio de mensagens: só passa se o nome do remetente for
-- membro do grupo de destino. A leitura continua aberta (ver o topo: sem
-- login o banco não sabe quem está lendo) e é o app que filtra o que cada
-- nome vê. O fallback do app (inserir sem group_id quando o groups-setup.sql
-- ainda não rodou) continua funcionando porque o default da coluna é o
-- Geral — e o remetente precisa ser membro do Geral. Só aplica se a coluna
-- group_id existir; num banco sem ela, a política antiga continua valendo.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'messages'
      and column_name = 'group_id'
  ) then
    execute 'drop policy if exists "messages_insert_all" on public.messages';
    execute $pol$
      create policy "messages_insert_members_only"
        on public.messages for insert
        with check (
          char_length(name) between 1 and 60
          and char_length(content) between 1 and 20000
          and public.is_member(name, group_id)
        )
    $pol$;
  end if;
end $$;

-- O app nunca insere grupo (os 4 vêm do groups-setup.sql). Remover a
-- política aberta tira o aviso crítico da publicação da Lovable.
do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'groups'
  ) then
    execute 'drop policy if exists "groups_insert_all" on public.groups';
  end if;
end $$;

-- Realtime: solicitações e membros novos aparecem no painel do admin sem
-- recarregar a página.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'group_members'
  ) then
    alter publication supabase_realtime add table public.group_members;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'group_requests'
  ) then
    alter publication supabase_realtime add table public.group_requests;
  end if;
end $$;
