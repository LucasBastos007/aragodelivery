-- Editar e excluir pedido avulso no painel do lojista (Lucas, 01/12/2026).
-- Vale só para pedidos tipo 'loja' (código AV, lançados pela tela "Entrega avulsa"). Pedido do app não muda.
--
-- 1) pedidos.avulsa_form: os campos do formulário como o lojista digitou (endereço, bairro, cidade, referência,
--    observação, zona rural, quem paga a entrega), para a edição abrir tudo preenchido. Pedido antigo sem esse
--    campo abre pelo endereço gravado.
-- 2) pedidos.excluido_pela_loja_em: a exclusão é um cancelamento com essa marca. O registro nunca é apagado.
-- 3) pedidos_loja_historico: quem, quando, o que mudou (antes e depois). Não aceita apagar nem alterar.
-- 4) pedido_loja_editar / pedido_loja_excluir: gravam o pedido, os itens e o histórico numa única transação,
--    só se o pedido ainda for da loja, for avulso e estiver num status que permite a mudança.
-- Nenhuma cobrança online existe nesses pedidos (dinheiro, maquininha ou Pix direto na loja), então editar
-- não cria nem estorna cobrança.

alter table public.pedidos add column if not exists avulsa_form jsonb;
alter table public.pedidos add column if not exists excluido_pela_loja_em timestamptz;

create table if not exists public.pedidos_loja_historico (
  id uuid primary key default gen_random_uuid(),
  pedido_id uuid not null references public.pedidos(id) on delete restrict,
  loja_id uuid not null,
  acao text not null check (acao in ('editado','excluido')),
  responsavel text not null,
  status_no_momento text,
  motoboy_id uuid,
  alteracoes text[] not null default '{}',
  antes jsonb,
  depois jsonb,
  dispositivo text,
  criado_em timestamptz not null default now()
);
create index if not exists pedidos_loja_historico_pedido on public.pedidos_loja_historico (pedido_id, criado_em);
alter table public.pedidos_loja_historico enable row level security;
revoke all on public.pedidos_loja_historico from anon, authenticated;

create or replace function public.pedidos_loja_historico_imutavel() returns trigger language plpgsql as $$
begin raise exception 'O histórico do pedido não pode ser apagado nem alterado.'; end $$;
drop trigger if exists pedidos_loja_historico_imutavel on public.pedidos_loja_historico;
create trigger pedidos_loja_historico_imutavel before update or delete on public.pedidos_loja_historico
  for each row execute function public.pedidos_loja_historico_imutavel();

-- p_campos: colunas do pedido já validadas e calculadas no servidor. p_itens: null = itens não mudaram.
create or replace function public.pedido_loja_editar(p_pedido uuid, p_loja uuid, p_status text[], p_campos jsonb, p_itens jsonb, p_hist jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.pedidos;
begin
  select * into v from public.pedidos where id = p_pedido and loja_id = p_loja and tipo = 'loja' for update;
  if v.id is null then return jsonb_build_object('ok', false, 'erro', 'nao_encontrado'); end if;
  if not (v.status = any(p_status)) then return jsonb_build_object('ok', false, 'erro', 'status', 'status', v.status); end if;
  update public.pedidos set
    subtotal = (p_campos->>'subtotal')::numeric,
    taxa_entrega = (p_campos->>'taxa_entrega')::numeric,
    total = (p_campos->>'total')::numeric,
    forma_pagamento = p_campos->>'forma_pagamento',
    forma_pagamento_2 = p_campos->>'forma_pagamento_2',
    valor_pagamento_1 = (p_campos->>'valor_pagamento_1')::numeric,
    valor_pagamento_2 = (p_campos->>'valor_pagamento_2')::numeric,
    tipo_cartao_entrega = p_campos->>'tipo_cartao_entrega',
    troco_para = (p_campos->>'troco_para')::numeric,
    frete_gratis = coalesce((p_campos->>'frete_gratis')::boolean, false),
    frete_absorvido_por = p_campos->>'frete_absorvido_por',
    endereco_entrega = p_campos->>'endereco_entrega',
    lat_entrega = (p_campos->>'lat_entrega')::numeric,
    lng_entrega = (p_campos->>'lng_entrega')::numeric,
    zona_rural = coalesce((p_campos->>'zona_rural')::boolean, false),
    observacao = p_campos->>'observacao',
    nome_cliente = p_campos->>'nome_cliente',
    telefone_cliente = p_campos->>'telefone_cliente',
    avulsa_form = p_campos->'avulsa_form',
    atualizado_em = now()
  where id = v.id;
  if p_itens is not null then
    if jsonb_array_length(p_itens) = 0 then raise exception 'Pedido sem itens'; end if;
    delete from public.itens_pedido where pedido_id = v.id;
    insert into public.itens_pedido (pedido_id, produto_id, nome, preco, quantidade, observacao, adicionais)
    select v.id, (i->>'produto_id')::uuid, i->>'nome', (i->>'preco')::numeric, (i->>'quantidade')::int, coalesce(i->>'observacao',''), coalesce(i->'adicionais','[]'::jsonb)
    from jsonb_array_elements(p_itens) i;
  end if;
  insert into public.pedidos_loja_historico (pedido_id, loja_id, acao, responsavel, status_no_momento, motoboy_id, alteracoes, antes, depois, dispositivo)
  values (v.id, p_loja, 'editado', coalesce(p_hist->>'responsavel','Loja'), v.status, v.motoboy_id,
    coalesce(array(select jsonb_array_elements_text(p_hist->'alteracoes')), '{}'), p_hist->'antes', p_hist->'depois', p_hist->>'dispositivo');
  return jsonb_build_object('ok', true, 'status', v.status, 'motoboy_id', v.motoboy_id, 'codigo', v.codigo);
end $$;

-- Exclusão = cancelamento pela loja (mesmos campos do cancelamento que a loja já faz no painel) + marca de excluído.
create or replace function public.pedido_loja_excluir(p_pedido uuid, p_loja uuid, p_status text[], p_hist jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.pedidos;
begin
  select * into v from public.pedidos where id = p_pedido and loja_id = p_loja and tipo = 'loja' for update;
  if v.id is null then return jsonb_build_object('ok', false, 'erro', 'nao_encontrado'); end if;
  if not (v.status = any(p_status)) then return jsonb_build_object('ok', false, 'erro', 'status', 'status', v.status); end if;
  if v.asaas_payment_id is not null or v.asaas_payment_id_2 is not null then return jsonb_build_object('ok', false, 'erro', 'pagamento_online'); end if;
  update public.pedidos set status = 'cancelado', cancelado_em = now(), cancelado_por = 'loja', motivo_cancelamento = 'outro',
    motivo_outro = 'Pedido avulso excluído pela loja', excluido_pela_loja_em = now(), atualizado_em = now()
  where id = v.id;
  insert into public.pedidos_loja_historico (pedido_id, loja_id, acao, responsavel, status_no_momento, motoboy_id, alteracoes, antes, dispositivo)
  values (v.id, p_loja, 'excluido', coalesce(p_hist->>'responsavel','Loja'), v.status, v.motoboy_id, '{pedido excluído}', p_hist->'antes', p_hist->>'dispositivo');
  return jsonb_build_object('ok', true, 'status', v.status, 'motoboy_id', v.motoboy_id, 'codigo', v.codigo);
end $$;

revoke all on function public.pedido_loja_editar(uuid, uuid, text[], jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.pedido_loja_excluir(uuid, uuid, text[], jsonb) from public, anon, authenticated;
grant execute on function public.pedido_loja_editar(uuid, uuid, text[], jsonb, jsonb, jsonb) to service_role;
grant execute on function public.pedido_loja_excluir(uuid, uuid, text[], jsonb) to service_role;
