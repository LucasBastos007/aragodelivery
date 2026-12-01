// Regras para editar e excluir pedido avulso (tipo "loja") no painel do lojista (Lucas, 01/12/2026).
// Serve para o servidor e para a tela, assim os botões mostram exatamente o que a rota vai aceitar.

export type FormAvulsa = { endereco: string; bairro: string; cidade: string; referencia: string; observacao: string; zona_rural: boolean; detalhe_rural: string; frete_pago_por: "cliente" | "loja" }

// Ninguém aceitou ainda: pode tudo
const LIVRE = ["pendente", "aceito", "preparando", "pronto", "aguardando_aceite"]
// Motoboy aceitou e ainda não saiu da loja: pode tudo (ele recebe aviso do que mudou)
const ACEITO = ["indo_para_loja", "na_loja"]
// Já saiu com o pedido: só nome, telefone, referência e observação; não exclui por aqui
const EM_ROTA = ["em_rota", "coletado"]

export type Regra = { editar: "tudo" | "parcial" | "nao"; status: string[]; motivo: string; excluir: boolean; statusExcluir: string[]; motivoExcluir: string; aviso: string }

export function REGRA_AVULSA(status: string): Regra {
  const statusExcluir = [...LIVRE, ...ACEITO]
  if (LIVRE.includes(status)) return { editar: "tudo", status: [...LIVRE, ...ACEITO], motivo: "", excluir: true, statusExcluir, motivoExcluir: "", aviso: status === "aguardando_aceite" ? "Os motoboys estão sendo chamados. Se excluir, a chamada sai da lista deles." : "" }
  if (ACEITO.includes(status)) return { editar: "tudo", status: ACEITO, motivo: "", excluir: true, statusExcluir, motivoExcluir: "", aviso: "Um motoboy já aceitou. Ele recebe um aviso com o que mudou." }
  if (EM_ROTA.includes(status)) return { editar: "parcial", status: EM_ROTA, motivo: "", excluir: false, statusExcluir, motivoExcluir: "O motoboy já saiu com o pedido. Para cancelar agora, fale com a equipe Chegô.", aviso: "O motoboy já saiu com o pedido. Dá para mudar só o nome, o telefone, a referência e a observação." }
  const fim = status === "entregue" ? "Pedido entregue não pode ser alterado." : status === "cancelado" ? "Pedido cancelado não pode ser alterado." : "Este pedido não pode ser alterado nesta etapa."
  return { editar: "nao", status: [], motivo: fim, excluir: false, statusExcluir, motivoExcluir: fim, aviso: "" }
}

/** Campos do formulário a partir do pedido gravado. Pedido antigo (sem avulsa_form) é separado pelo texto do endereço. */
export function formDoPedido(p: { avulsa_form?: FormAvulsa | null; endereco_entrega?: string | null; observacao?: string | null; zona_rural?: boolean | null; frete_gratis?: boolean | null; frete_absorvido_por?: string | null }): FormAvulsa {
  if (p.avulsa_form && typeof p.avulsa_form === "object") return { ...p.avulsa_form }
  const [antes, ref = ""] = String(p.endereco_entrega ?? "").split(" — Ref: ")
  const partes = antes.split(", ").map(s => s.trim()).filter(Boolean)
  const cidade = partes.length > 1 ? partes.pop()! : ""
  const obsPartes = String(p.observacao ?? "").split(" | ")
  const rural = obsPartes.find(x => x.startsWith("🚜"))
  const livre = obsPartes.filter(x => !/^(Cliente:|Tel:|💰|💳|✅|🛵|🚜)/.test(x)).join(" | ")
  return {
    endereco: partes.join(", "), bairro: "", cidade, referencia: ref.trim(), observacao: livre,
    zona_rural: !!p.zona_rural, detalhe_rural: rural ? rural.split("Como chegar:")[1]?.trim() ?? "" : "",
    frete_pago_por: p.frete_gratis && p.frete_absorvido_por === "loja" ? "loja" : "cliente",
  }
}
