// Configuração do app — dados do projeto Supabase (Painel Supabase › Project Settings › API).
// A chave anon é pública por natureza; a segurança fica nas políticas do banco
// (banco/sismed-painel-suprimentos.sql).
// Projeto: Estoque — o Medições usa o schema próprio "medicoes" (o Painel usa o "painel" e o Estoque, o "public").
window.APP_CONFIG = {
  SUPABASE_URL: "https://qjmqburjyqlgwjihvlgp.supabase.co",
  SUPABASE_ANON_KEY: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFqbXFidXJqeXFsZ3dqaWh2bGdwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODg4NzU0NzIsImV4cCI6MjEwNDQ1MTQ3Mn0.cOdmVw3W0HCilACqZIVFMCwsr6zxA0g_3CreKIuk9kw",
  DB_SCHEMA: "medicoes",                  // tabelas e funções do Medições
  AUTH_STORAGE_KEY: "sb-medicoes-estoque-auth",   // sessão separada da do Painel no mesmo navegador
  EMAIL_DOMAIN: "rafinfraestrutura.com.br",   // logins viram login@rafinfraestrutura.com.br internamente (nenhum e-mail é enviado com "Confirm email" desligado)
  DIAS_HISTORICO: 400              // quantos dias de registros o app carrega
};
