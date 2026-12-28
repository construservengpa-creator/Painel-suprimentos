# Painel e CAP-Refeições dentro do projeto Supabase do Estoque

Desde a virada, tudo roda no projeto **Estoque** (`qjmqburjyqlgwjihvlgp`), cada sistema na sua área:

| Sistema | Schema | Sessão no navegador |
|---|---|---|
| Estoque (almoxarifado) | `public` | `sb-<ref>-auth-token` |
| Painel de Suprimentos, Validador Email e Medição de Obras | `painel` (regras internas em `private`) | `sb-painel-auth-token` |
| CAP-Refeições | `medicoes` | `sb-medicoes-estoque-auth` |

- **Os `.sql` desta pasta são de antes da mudança e citam `public.`** Para rodar algo de novo, troque `public.` por
  `painel.` e `search_path = public` por `search_path = painel`. Nunca rode como estão: criariam tabelas na área do Estoque.
- O login é um só por e-mail. Quem já tinha login no Estoque entra no Painel e no CAP-Refeições com a senha do Estoque.
- Cadastros feitos pelo Painel (`app: 'painel'`), pelo CAP-Refeições (`app: 'medicoes'`) ou pela central
  (`criado_pela_central`) não criam linha em `public.profiles`; e um cadastro do Estoque não cria perfil no Painel.
- "Sair" encerra só o sistema em que foi clicado (`signOut({ scope: 'local' })`).
- A Data API expõe `public, graphql_public, painel, medicoes` (`pgrst.db_schemas` do papel `authenticator` e
  *Project Settings › Data API › Exposed schemas*: mantenha os dois iguais).
- CAP-Refeições 3.3.6 não baixa mais tudo a cada 45 s: pergunta a `medicoes.marcas_dados()` o que mudou e lê só isso.
  Os contadores são mantidos pelos gatilhos `marca_alteracao` (tabela `medicoes.marcas`).
- Edge Functions no projeto: `central-acessos`, `compras-estoque-sync`, `status-solicitacoes`, `fotos-compactar`,
  `jarvis` (secrets `GROQ_API_KEY` e, de reserva, `ANTHROPIC_API_KEY`) e `notificar-contratos` (verify_jwt desligado; agenda
  `notificar-contratos-whatsapp`).
