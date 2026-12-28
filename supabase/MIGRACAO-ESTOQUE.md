# Painel, CAP-Refeições e Controle de Notas dentro do projeto Supabase do Estoque

Desde a virada, tudo roda no projeto **Estoque** (`qjmqburjyqlgwjihvlgp`), cada sistema na sua área:

| Sistema | Schema | Sessão no navegador |
|---|---|---|
| Estoque (almoxarifado) | `public` | `sb-<ref>-auth-token` |
| Painel de Suprimentos, Validador Email e Medição de Obras | `painel` (regras internas em `private`) | `sb-painel-auth-token` |
| CAP-Refeições | `medicoes` | `sb-medicoes-estoque-auth` |
| Controle de Notas (quadro e validador) | `controle_notas` | `sb-notas-auth-token` |

- **Os `.sql` desta pasta são de antes da mudança e citam `public.`** Para rodar algo de novo, troque `public.` por
  `painel.` e `search_path = public` por `search_path = painel`. Nunca rode como estão: criariam tabelas na área do Estoque.
- O login é um só por e-mail. Quem já tinha login no Estoque entra no Painel e no CAP-Refeições com a senha do Estoque.
- Cadastros feitos pelo Painel (`app: 'painel'`), pelo CAP-Refeições (`app: 'medicoes'`) ou pela central
  (`criado_pela_central`) não criam linha em `public.profiles`; e um cadastro do Estoque não cria perfil no Painel.
- "Sair" encerra só o sistema em que foi clicado (`signOut({ scope: 'local' })`).
- A Data API expõe `public, graphql_public, painel, medicoes, controle_notas` (`pgrst.db_schemas` do papel `authenticator` e
  *Project Settings › Data API › Exposed schemas*: mantenha os dois iguais).
- CAP-Refeições 3.3.6 não baixa mais tudo a cada 45 s: pergunta a `medicoes.marcas_dados()` o que mudou e lê só isso.
  Os contadores são mantidos pelos gatilhos `marca_alteracao` (tabela `medicoes.marcas`).
- Edge Functions no projeto: `central-acessos`, `compras-estoque-sync`, `status-solicitacoes`, `fotos-compactar`,
  `jarvis` (secrets `GROQ_API_KEY` e, de reserva, `ANTHROPIC_API_KEY`) e `notificar-contratos` (verify_jwt desligado; agenda
  `notificar-contratos-whatsapp`).

## Controle de Notas

- Repositório próprio (`ControleNotasFiscais`). As migrations de lá citam `public.`: troque por `controle_notas.` antes de rodar de novo.
- Arquivos nos buckets `notas-anexos` (era `anexos`) e `validador-relatorios`.
- Cadastro pela tela usa `app: 'notas'`. Quem já tem login em outro sistema entra com a mesma senha e fica pendente
  (`controle_notas.pedir_acesso`) até o administrador liberar. Não existe mais "o primeiro a entrar vira administrador".
- Edge Functions `receber-nota-estoque` e `importar-ambiente-nacional`, com verify_jwt desligado (cada uma confere o login).
  Agenda `importar-ambiente-nacional` (minuto 7 de cada hora; só age com a busca automática ligada).
- O certificado A1 e a senha dele não foram copiados: é preciso cadastrar de novo na tela.
- `ajustar_saldo` (Estoque) passou a exigir usuário ativo no Estoque.
