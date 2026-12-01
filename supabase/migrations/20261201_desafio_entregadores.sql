-- Desafio dos Entregadores (Lucas, 01/12/2026). Estrutura reutilizável: cada desafio tem período, pontos,
-- motivos de lançamento manual e categorias numa linha de `desafios`. Os pontos ficam num extrato próprio
-- (desafio_lancamentos), que não toca em saldo, repasse, saque nem ganho do motoboy.
--
-- Segurança: as tabelas têm RLS ligada e nenhuma policy, então a chave pública (anon) e o login do Supabase
-- não leem nem gravam nada. Só o servidor (service_role), pelas rotas /api que conferem a sessão do admin
-- ou do motoboy, acessa. A função de sincronização só pode ser chamada pelo servidor.
--
-- Integridade: o extrato não aceita apagar nem mudar pontos (trigger). Correção = estorno (linha negativa
-- ligada à original). Cada pedido gera no máximo um lançamento ativo por tipo e por motoboy (índice único),
-- então reprocessar, recarregar a página ou rodar a rotina de novo não duplica pontos.

create table if not exists public.desafios (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  nome text not null,
  inicio timestamptz not null,
  fim timestamptz not null,
  ativo boolean not null default true,
  -- regras: pontos automáticos, prazo depois da coleta, nota mínima, motivos manuais e categorias
  regras jsonb not null,
  status text not null default 'aberto' check (status in ('aberto','finalizado')),
  primeira_sincronizacao_em timestamptz,
  finalizado_em timestamptz,
  finalizado_por text,
  criado_em timestamptz not null default now(),
  check (fim > inicio)
);

create table if not exists public.desafio_participantes (
  desafio_id uuid not null references public.desafios(id) on delete restrict,
  motoboy_id uuid not null references public.motoboys(id) on delete restrict,
  desclassificado boolean not null default false,
  -- maior categoria já avisada ao motoboy (evita aviso repetido quando ele perde e recupera pontos)
  categoria_avisada text,
  -- resultado final, gravado quando a administração valida o desafio
  pontos_finais integer,
  categoria_final text,
  premio_final numeric(10,2),
  premio_validado_em timestamptz,
  premio_validado_por text,
  premio_pago_em timestamptz,
  premio_pago_por text,
  entrou_em timestamptz not null default now(),
  primary key (desafio_id, motoboy_id)
);

create table if not exists public.desafio_lancamentos (
  id uuid primary key default gen_random_uuid(),
  desafio_id uuid not null references public.desafios(id) on delete restrict,
  motoboy_id uuid not null references public.motoboys(id) on delete restrict,
  origem text not null check (origem in ('automatico','manual')),
  -- automáticos: entrega, pontualidade, avaliacao. Manuais: o código do motivo (turno_integral, atraso_entrega…)
  -- e 'estorno' para a linha que anula outra.
  tipo text not null,
  pontos integer not null check (pontos <> 0),
  pedido_id uuid references public.pedidos(id) on delete restrict,
  pedido_codigo text,
  ocorrido_em timestamptz not null,
  motivo text not null,
  justificativa text,
  admin_nome text,
  admin_email text,
  estorna_id uuid references public.desafio_lancamentos(id) on delete restrict,
  retroativo boolean not null default false,
  criado_em timestamptz not null default now(),
  check (tipo <> 'estorno' or estorna_id is not null),
  check (origem = 'automatico' or tipo = 'estorno' or (admin_nome is not null and length(btrim(admin_nome)) > 1))
);

-- Um lançamento ativo por pedido, tipo e motoboy (vale para o automático e para a pontualidade conferida à mão)
create unique index if not exists desafio_lanc_unico_pedido
  on public.desafio_lancamentos (desafio_id, pedido_id, tipo, motoboy_id)
  where pedido_id is not null and estorna_id is null and tipo in ('entrega','pontualidade','avaliacao');
-- Cada lançamento só pode ser estornado uma vez
create unique index if not exists desafio_lanc_unico_estorno on public.desafio_lancamentos (estorna_id) where estorna_id is not null;
create index if not exists desafio_lanc_motoboy on public.desafio_lancamentos (desafio_id, motoboy_id, ocorrido_em);

-- Ações administrativas que não são pontos: desclassificar, reverter, validar, marcar como pago, conferências
create table if not exists public.desafio_eventos (
  id uuid primary key default gen_random_uuid(),
  desafio_id uuid not null references public.desafios(id) on delete restrict,
  motoboy_id uuid references public.motoboys(id) on delete restrict,
  acao text not null,
  justificativa text,
  dados jsonb,
  admin_nome text,
  admin_email text,
  criado_em timestamptz not null default now()
);

-- Avisos do desafio no app do motoboy. `chave` única impede aviso repetido (ex.: categoria:ouro, lancamento:<id>)
create table if not exists public.desafio_avisos (
  id uuid primary key default gen_random_uuid(),
  desafio_id uuid not null references public.desafios(id) on delete restrict,
  motoboy_id uuid not null references public.motoboys(id) on delete restrict,
  chave text not null,
  titulo text not null,
  corpo text not null,
  push_enviado_em timestamptz,
  lido_em timestamptz,
  criado_em timestamptz not null default now(),
  unique (desafio_id, motoboy_id, chave)
);

alter table public.desafios enable row level security;
alter table public.desafio_participantes enable row level security;
alter table public.desafio_lancamentos enable row level security;
alter table public.desafio_eventos enable row level security;
alter table public.desafio_avisos enable row level security;
revoke all on public.desafios, public.desafio_participantes, public.desafio_lancamentos, public.desafio_eventos, public.desafio_avisos from anon, authenticated;

-- Extrato e registros administrativos não se apagam e não mudam de valor
create or replace function public.desafio_bloqueia_alteracao() returns trigger language plpgsql as $$
begin
  raise exception 'O histórico do desafio não pode ser apagado nem alterado. Use um estorno.';
end $$;
drop trigger if exists desafio_lanc_imutavel on public.desafio_lancamentos;
create trigger desafio_lanc_imutavel before update or delete on public.desafio_lancamentos for each row execute function public.desafio_bloqueia_alteracao();
drop trigger if exists desafio_eventos_imutavel on public.desafio_eventos;
create trigger desafio_eventos_imutavel before update or delete on public.desafio_eventos for each row execute function public.desafio_bloqueia_alteracao();

-- Sincronização dos pontos automáticos. Idempotente: pode rodar quantas vezes for preciso.
-- 1) entrega concluída: pedido 'entregue', com motoboy, entregue dentro do período, motoboy que não é conta de teste
-- 2) pontualidade: da coleta na loja até a entrega em no máximo regras.prazo_apos_coleta_min minutos.
--    Sem horário de coleta, não ganha nem perde: o pedido fica na lista "a conferir" do admin.
-- 3) avaliação positiva: nota do motoboy >= regras.nota_minima_positiva, enviada até o fim do desafio,
--    uma por pedido, para o motoboy que fez a entrega.
-- 4) estorno: lançamento automático cujo motivo deixou de valer (pedido cancelado, trocou de motoboy,
--    avaliação apagada ou nota rebaixada) recebe uma linha negativa; o histórico fica preservado.
create or replace function public.desafio_sincronizar(p_desafio uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.desafios;
  v_retro boolean;
  v_entrega int; v_pont int; v_aval int; v_prazo int; v_nota int;
  n_ent int := 0; n_pont int := 0; n_aval int := 0; n_est int := 0;
begin
  select * into d from public.desafios where id = p_desafio for update;
  if d.id is null then raise exception 'Desafio não encontrado'; end if;
  if d.status = 'finalizado' or not d.ativo then return jsonb_build_object('ignorado', true); end if;
  v_retro := d.primeira_sincronizacao_em is null;
  v_entrega := coalesce((d.regras->'pontos'->>'entrega')::int, 10);
  v_pont    := coalesce((d.regras->'pontos'->>'pontualidade')::int, 10);
  v_aval    := coalesce((d.regras->'pontos'->>'avaliacao')::int, 20);
  v_prazo   := coalesce((d.regras->>'prazo_apos_coleta_min')::int, 20);
  v_nota    := coalesce((d.regras->>'nota_minima_positiva')::int, 4);

  -- participantes: motoboys ativos que não são conta de teste
  insert into public.desafio_participantes (desafio_id, motoboy_id)
  select d.id, m.id from public.motoboys m
  where m.status = 'ativo' and not coalesce(m.conta_teste, false)
  on conflict do nothing;

  -- estornos primeiro, para liberar o pedido caso tenha trocado de motoboy
  with invalidos as (
    select l.* from public.desafio_lancamentos l
    left join public.pedidos p on p.id = l.pedido_id
    where l.desafio_id = d.id and l.origem = 'automatico' and l.estorna_id is null and l.tipo in ('entrega','pontualidade','avaliacao')
      and not exists (select 1 from public.desafio_lancamentos e where e.estorna_id = l.id)
      and (
        p.id is null or p.status <> 'entregue' or p.motoboy_id is distinct from l.motoboy_id
        or (l.tipo = 'avaliacao' and not exists (
              select 1 from public.avaliacoes a where a.pedido_id = l.pedido_id and a.nota_motoboy >= v_nota and a.criado_em <= d.fim))
      )
  ), ins as (
    insert into public.desafio_lancamentos (desafio_id, motoboy_id, origem, tipo, pontos, pedido_id, pedido_codigo, ocorrido_em, motivo, justificativa, estorna_id)
    select d.id, i.motoboy_id, 'automatico', 'estorno', -i.pontos, i.pedido_id, i.pedido_codigo, now(),
      'Estorno: ' || i.motivo,
      case when p.id is null then 'Pedido não existe mais'
           when p.status <> 'entregue' then 'Pedido ficou com status "' || p.status || '"'
           when p.motoboy_id is distinct from i.motoboy_id then 'Entrega passou para outro motoboy'
           else 'A avaliação positiva deixou de existir' end,
      i.id
    from invalidos i left join public.pedidos p on p.id = i.pedido_id
    returning 1
  ) select count(*) into n_est from ins;

  -- entregas concluídas
  with ins as (
    insert into public.desafio_lancamentos (desafio_id, motoboy_id, origem, tipo, pontos, pedido_id, pedido_codigo, ocorrido_em, motivo, retroativo)
    select d.id, p.motoboy_id, 'automatico', 'entrega', v_entrega, p.id, p.codigo, p.entregue_em, 'Entrega concluída', v_retro
    from public.pedidos p join public.motoboys m on m.id = p.motoboy_id
    where p.status = 'entregue' and p.entregue_em >= d.inicio and p.entregue_em <= d.fim and not coalesce(m.conta_teste, false)
    on conflict do nothing
    returning 1
  ) select count(*) into n_ent from ins;

  -- bônus de pontualidade (prazo contado a partir da coleta, para não pesar o atraso da loja)
  with ins as (
    insert into public.desafio_lancamentos (desafio_id, motoboy_id, origem, tipo, pontos, pedido_id, pedido_codigo, ocorrido_em, motivo, retroativo)
    select d.id, p.motoboy_id, 'automatico', 'pontualidade', v_pont, p.id, p.codigo, p.entregue_em,
      'Bônus de pontualidade (' || greatest(1, round(extract(epoch from (p.entregue_em - p.coletado_em)) / 60))::int || ' min da coleta à entrega)', v_retro
    from public.pedidos p join public.motoboys m on m.id = p.motoboy_id
    where p.status = 'entregue' and p.entregue_em >= d.inicio and p.entregue_em <= d.fim and not coalesce(m.conta_teste, false)
      and p.coletado_em is not null and p.entregue_em > p.coletado_em
      and p.entregue_em - p.coletado_em <= make_interval(mins => v_prazo)
    on conflict do nothing
    returning 1
  ) select count(*) into n_pont from ins;

  -- avaliação positiva do motoboy (uma por pedido; vai para quem fez a entrega)
  with av as (
    select distinct on (a.pedido_id) a.pedido_id, a.criado_em, a.nota_motoboy
    from public.avaliacoes a
    where a.nota_motoboy >= v_nota and a.criado_em <= d.fim
    order by a.pedido_id, a.criado_em
  ), ins as (
    insert into public.desafio_lancamentos (desafio_id, motoboy_id, origem, tipo, pontos, pedido_id, pedido_codigo, ocorrido_em, motivo, retroativo)
    select d.id, p.motoboy_id, 'automatico', 'avaliacao', v_aval, p.id, p.codigo, av.criado_em,
      'Avaliação positiva (' || av.nota_motoboy || ' estrelas)', v_retro
    from av join public.pedidos p on p.id = av.pedido_id join public.motoboys m on m.id = p.motoboy_id
    where p.status = 'entregue' and p.entregue_em >= d.inicio and p.entregue_em <= d.fim and not coalesce(m.conta_teste, false)
    on conflict do nothing
    returning 1
  ) select count(*) into n_aval from ins;

  -- quem pontuou entra como participante mesmo que hoje esteja suspenso
  insert into public.desafio_participantes (desafio_id, motoboy_id)
  select distinct d.id, l.motoboy_id from public.desafio_lancamentos l where l.desafio_id = d.id
  on conflict do nothing;

  if v_retro then update public.desafios set primeira_sincronizacao_em = now() where id = d.id; end if;
  return jsonb_build_object('retroativo', v_retro, 'entregas', n_ent, 'pontualidade', n_pont, 'avaliacoes', n_aval, 'estornos', n_est);
end $$;

revoke all on function public.desafio_sincronizar(uuid) from public, anon, authenticated;
grant execute on function public.desafio_sincronizar(uuid) to service_role;

-- O Desafio de Dezembro de 2026 (horário de Brasília). Único desafio ativo por enquanto.
insert into public.desafios (slug, nome, inicio, fim, regras) values (
  'dezembro-2026', 'Desafio de Dezembro',
  '2026-12-01 00:00:00-03', '2026-12-31 23:59:59.999-03',
  '{
    "pontos": {"entrega": 10, "pontualidade": 10, "avaliacao": 20},
    "prazo_apos_coleta_min": 20,
    "nota_minima_positiva": 4,
    "categorias": [
      {"codigo": "bronze", "nome": "Bronze", "meta": 3000, "premio": 100},
      {"codigo": "prata", "nome": "Prata", "meta": 4000, "premio": 250},
      {"codigo": "ouro", "nome": "Ouro", "meta": 5000, "premio": 500},
      {"codigo": "diamante", "nome": "Diamante", "meta": 10000, "premio": 1000}
    ],
    "positivos": [
      {"codigo": "turno_integral", "nome": "Cumprimento integral do turno combinado", "pontos": 30},
      {"codigo": "indicacao_loja", "nome": "Indicação de nova loja cadastrada e ativada no Chegô", "pontos": 100},
      {"codigo": "sexta_noite", "nome": "Trabalho na sexta-feira à noite, além do turno combinado", "pontos": 30},
      {"codigo": "sabado_noite", "nome": "Trabalho no sábado à noite, além do turno combinado", "pontos": 30},
      {"codigo": "outro_positivo", "nome": "Outro ajuste administrativo", "pontos": null}
    ],
    "negativos": [
      {"codigo": "atraso_entrega", "nome": "Atraso injustificado na entrega", "pontos": -10},
      {"codigo": "atraso_turno", "nome": "Atraso injustificado no início do turno", "pontos": -20},
      {"codigo": "avaliacao_negativa", "nome": "Avaliação negativa procedente do cliente", "pontos": -30},
      {"codigo": "recusa_entrega", "nome": "Recusa injustificada de entrega durante o turno combinado", "pontos": -30},
      {"codigo": "saida_antecipada", "nome": "Encerramento antecipado do turno sem autorização", "pontos": -50},
      {"codigo": "ausencia_turno", "nome": "Ausência no turno combinado sem aviso ou justificativa", "pontos": -100},
      {"codigo": "cancelamento_culpa", "nome": "Cancelamento de pedido por responsabilidade do entregador", "pontos": -100},
      {"codigo": "desrespeito", "nome": "Tratamento desrespeitoso com clientes, lojistas ou equipe Chegô", "pontos": -150},
      {"codigo": "entrega_falsa", "nome": "Marcar pedido como entregue sem realizar a entrega", "pontos": -200},
      {"codigo": "outro_negativo", "nome": "Outro ajuste administrativo", "pontos": null}
    ]
  }'::jsonb
) on conflict (slug) do nothing;
