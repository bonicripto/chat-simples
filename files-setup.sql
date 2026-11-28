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
