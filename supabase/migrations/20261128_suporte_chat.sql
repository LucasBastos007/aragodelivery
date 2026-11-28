-- Chat de suporte dentro do app (pedido do Lucas, 28/11/2026): o cliente conversa com o robô do
-- Chegô e com a equipe sem sair pro WhatsApp. Só tabelas novas (aditivo). Acesso só pelo servidor
-- (service role): RLS ligado e sem política nenhuma = navegador não lê nem grava direto.

create table if not exists public.suporte_conversas (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid not null,
  pedido_id uuid references public.pedidos(id) on delete set null,
  assunto text,
  etapa text,
  dados jsonb not null default '{}'::jsonb,
  estado text not null default 'robo' check (estado in ('robo', 'equipe', 'encerrada')),
  nao_lidas_equipe int not null default 0,
  nao_lidas_cliente int not null default 0,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists suporte_conversas_cliente_idx on public.suporte_conversas (cliente_id, atualizado_em desc);
create index if not exists suporte_conversas_estado_idx on public.suporte_conversas (estado, atualizado_em desc);
create index if not exists suporte_conversas_pedido_idx on public.suporte_conversas (pedido_id);

create table if not exists public.suporte_mensagens (
  id bigint generated always as identity primary key,
  conversa_id uuid not null references public.suporte_conversas(id) on delete cascade,
  autor text not null check (autor in ('cliente', 'robo', 'equipe', 'loja', 'sistema')),
  texto text not null,
  botoes jsonb,
  criado_em timestamptz not null default now()
);
create index if not exists suporte_mensagens_conversa_idx on public.suporte_mensagens (conversa_id, id);

-- Pedido de mudança no pedido que vai pra loja decidir (acrescentar, tirar, trocar, observação)
create table if not exists public.suporte_alteracoes (
  id uuid primary key default gen_random_uuid(),
  conversa_id uuid references public.suporte_conversas(id) on delete cascade,
  pedido_id uuid not null references public.pedidos(id) on delete cascade,
  loja_id uuid not null,
  tipo text not null check (tipo in ('acrescentar', 'remover', 'trocar', 'observacao')),
  descricao text not null,
  produto_id uuid,
  quantidade int not null default 1,
  valor numeric(10,2) not null default 0,
  status text not null default 'aguardando_loja' check (status in ('aguardando_loja', 'aceita', 'recusada', 'expirada')),
  respondida_em timestamptz,
  criado_em timestamptz not null default now()
);
create index if not exists suporte_alteracoes_loja_idx on public.suporte_alteracoes (loja_id, status, criado_em desc);

alter table public.suporte_conversas enable row level security;
alter table public.suporte_mensagens enable row level security;
alter table public.suporte_alteracoes enable row level security;
