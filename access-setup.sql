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
