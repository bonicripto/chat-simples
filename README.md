# Chat Simples

Chat online aberto: qualquer pessoa entra, digita o nome e conversa. Sem login.
Só dois campos: um pequeno para o nome e outro grande para a mensagem, com até
20.000 caracteres. As mensagens aparecem para todo mundo, com nome e horário, e
a lista se atualiza sozinha.

## Como colocar na Lovable (por cliques, zero IA)

1. No Lovable, workspace **Bonellando**, crie um projeto novo importando este
   repositório do GitHub (Import / Connect GitHub).
2. Ative o **Lovable Cloud** no projeto (é o Supabase do projeto).
3. No editor SQL do banco, rode o arquivo `supabase-setup.sql` uma vez. Ele
   cria a tabela `messages` com leitura e envio liberados para visitantes.
4. Confira que o projeto usa as variáveis `VITE_SUPABASE_URL` e
   `VITE_SUPABASE_PUBLISHABLE_KEY` (o Lovable Cloud já injeta as duas).
5. Publique por cliques (Publish) e teste: abra o site publicado, escreva um
   nome e uma mensagem e veja ela aparecer na lista.

## Grupos

O chat tem 4 grupos (Geral, TopTree, Bonelli Arquitetura, Braba Lab). Rode o
`groups-setup.sql` no banco uma vez para criar a tabela `groups` e ligar cada
mensagem a um grupo. Sem ele, o chat mostra só um Geral único.

## Acesso por solicitação (Bonibrain)

O acesso NÃO é mais aberto. Cada pessoa entra com o nome e só vê os grupos em
que é membro; quem não é membro de nada vê só uma tela de solicitação (escolhe
o grupo e pede participação) e não vê grupos nem mensagens. O Baldo é o
**administrador**: o painel dele lista as solicitações pendentes (Aprovar /
Rejeitar) e os membros de cada grupo (com Remover). Membros iniciais (ordem do
Vítor, 30/11): Vítor, Baldo e Bidu em todos os 4 grupos; Beto só no TopTree.

Para ativar, rode o `access-setup.sql` no banco **depois** do
`groups-setup.sql` (ordem: `supabase-setup.sql` → `groups-setup.sql` →
`access-setup.sql`). Ele é idempotente. Sem ele, o chat continua aberto como
antes — nada quebra.

**Limitação honesta — ler antes de prometer segurança:** o app NÃO tem login;
a identidade é o nome digitado na tela. Qualquer um pode digitar "Bidu" e o
banco não tem como saber que não é o Bidu. O que o banco endurece de verdade
é o lado do remetente: a política de envio só aceita mensagem se o nome for
membro do grupo de destino (função `is_member`). A leitura continua aberta no
banco (a chave anônima não carrega a identidade de quem lê) e é o app que
esconde grupos e mensagens de quem não é membro. Fechar isso no banco só com
login de verdade — e a chave service_role no navegador seria pior. O controle
real aqui é o fluxo de solicitação + aprovação, não uma barreira
criptográfica. Não inventar login/senha em cima disto.

## Áudio

O botão "Gravar áudio" grava pelo microfone e envia a mensagem de voz para o
chat. Antes de usar, rode o `audio-setup.sql` no banco uma vez (cria o bucket
público `audios` com leitura e envio liberados). O áudio vai como arquivo
`.webm` no bucket e o link público fica na mensagem, com o prefixo `AUDIO:`.

## Desenvolvimento local

```bash
npm install
npm run dev
```

Copie `.env.example` para `.env` com `VITE_SUPABASE_URL` e
`VITE_SUPABASE_PUBLISHABLE_KEY` do seu projeto Supabase e rode o
`supabase-setup.sql` no banco antes de testar.
