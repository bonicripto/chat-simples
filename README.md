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
