# Bonibrain — clone fora da Lovable (branch `bonibrain-clone`)

Réplica do Bonibrain (chat por grupos, o cérebro central) a partir do
**código-fonte real** — esta branch parte do commit `f575a3d` da `main`,
sem nenhuma alteração no app. Nada aqui depende da Lovable: o único
backend é um projeto Supabase externo.

## O que esta branch acrescenta sobre a main

- `docs/deploy-pages.yml` — workflow de deploy manual para o GitHub Pages
  (workflow_dispatch; o build usa os secrets `VITE_SUPABASE_URL` e
  `VITE_SUPABASE_PUBLISHABLE_KEY`). Para ativar: mover este arquivo para
  `.github/workflows/deploy-pages.yml` pela interface web do GitHub (o
  token de CLI não tem o scope `workflow` e o push direto é recusado).
- `bonibrain-seed.sql` — os 5 SQLs originais, na ordem certa, mais os
  grupos 5 (Teste Reunião) e 6 (Ensino de Narração). Idempotente.

## Para colocar o clone no ar (passo a passo)

1. **Criar o projeto Supabase** (fora da Lovable): em supabase.com, novo
   projeto (free tier basta). Anotar a URL (`https://<ref>.supabase.co`)
   e a chave publishable (`sb_publishable_...`, em Settings → API).
2. **Rodar o `bonibrain-seed.sql`** no SQL Editor do projeto novo (uma
   vez; pode repetir sem duplicar). Isso cria `messages`, `groups`,
   `group_members`, `group_requests`, a função `is_member()`, as policies
   RLS, o Realtime e os buckets públicos `chat-files` e `audios`, e semeia
   os 6 grupos + membros (Vítor owner, Baldo admin, Bidu em todos os
   grupos, Beto só no TopTree).
3. **Habilitar o GitHub Pages** no repo (Settings → Pages → Build and
   deployment → GitHub Actions).
4. **Configurar os secrets** no repo (Settings → Secrets → Actions):
   `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` com os valores
   do passo 1.
5. **Rodar o workflow** (Actions → Deploy Bonibrain clone to GitHub
   Pages → Run workflow). O site sobe em
   `https://bonicripto.github.io/chat-simples/`.
6. **Verificar**: entrar digitando o nome, cair nos grupos certos, postar
   mensagem, enviar arquivo e áudio.

## Histórico de mensagens

Não incluído: a exportação pelo proxy Lovable Cloud devolveu HTTP 530
(`error code: 1016`, projeto suspenso). O histórico só volta se o projeto
Lovable for revivido (recarga de créditos) para exportar — ver
`~/workspace/your_files/bonibrain-export/relatorio-exportacao.md`.

## Modelo de acesso (preservado)

Identidade por nome digitado, sem login. Geral: todos leem, só Boni e
Baldo postam. Só Boni e Baldo criam grupos. Apagar grupo não apaga o
conhecimento (arquivar). Entrada por solicitação + aprovação do admin.
