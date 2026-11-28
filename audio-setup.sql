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
