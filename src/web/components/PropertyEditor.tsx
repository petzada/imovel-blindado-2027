import { useState } from "react"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog"
import { Button } from "./ui/button"
import { Input } from "./ui/input"
import { Label } from "./ui/label"
import { MoneyValue } from "./brand/MoneyValue"
import { TriggerSemaphore } from "./brand/TriggerSemaphore"
import { ApiError } from "@/lib/api/client"
import { deleteProperty, saveProperty } from "@/lib/api/portfolio"
import type { OwnershipMode, PropertyDTO, PropertyDraft, RentalType } from "@/lib/api/types"
import { parseCents, reais, simulatePortfolio } from "@/lib/fiscal-adapters"

export const rentals: Record<RentalType, string> = {
  SHORT_STAY: "Temporada", RESIDENTIAL_LONG: "Residencial de longa duração", COMMERCIAL: "Comercial",
}
const ownership = {
  INDIVIDUAL_PRIMARY: { label: "Titular", share: 1 },
  INDIVIDUAL_SPOUSE: { label: "Cônjuge", share: 0 },
  JOINT_50_50: { label: "Compartilhada (50% cada)", share: 0.5 },
}
const initial: PropertyDraft = {
  name: "", rentalType: "SHORT_STAY", ownershipMode: "INDIVIDUAL_PRIMARY", primarySharePct: 1,
  monthlyGrossCents: 0, monthlyCleaningFeeCents: 0, monthlyDeductibleCents: 0,
  monthlyNonDeductibleCents: 0, monthlyCbsCreditRegularCents: 0,
  monthlyCbsCreditSimplesCents: 0, marketValueCents: 0,
}
const amounts = {
  monthlyGrossCents: "Aluguel ou diárias por mês",
  monthlyCleaningFeeCents: "Limpeza cobrada por mês",
  monthlyDeductibleCents: "Despesas dedutíveis por mês",
  monthlyNonDeductibleCents: "Despesas não dedutíveis por mês",
  monthlyCbsCreditRegularCents: "Crédito CBS regular por mês",
  monthlyCbsCreditSimplesCents: "Crédito CBS do Simples por mês",
  marketValueCents: "Valor de mercado",
}
type AmountKey = keyof typeof amounts
const amountKeys = Object.keys(amounts) as AmountKey[]
const decimal = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const selectStyle = "min-h-11 w-full min-w-0 rounded-control border border-input bg-card px-2"

export type EditorAction = { mode: "create" } | { mode: "edit" | "delete"; property: PropertyDTO }
interface Props {
  action: EditorAction
  properties: PropertyDTO[]
  factor?: number
  isPro: boolean
  close: () => void
  upgrade: () => void
  saved: (properties: PropertyDTO[]) => void
  restoreFocus: () => void
}

export function PropertyEditor({ action, properties, factor, isPro, close, upgrade, saved, restoreFocus }: Props) {
  const current = action.mode === "create" ? undefined : action.property
  const [draft, setDraft] = useState<PropertyDraft>(() => {
    if (!current) return initial
    const { id, createdAt, updatedAt, ...input } = current
    return input
  })
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(amountKeys.map(key => [key, draft[key] ? decimal.format(reais(draft[key])) : ""])))
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")
  const deleting = action.mode === "delete"
  const others = properties.filter(p => p.id !== current?.id)
  const valid = amountKeys.every(key => parseCents(values[key] ?? "") !== null)
  const preview = factor && valid && !deleting ? simulatePortfolio([...others, draft], factor) : null

  async function submit() {
    if (pending || !valid) return
    if (!deleting && !draft.name.trim()) {
      document.getElementById("name")?.focus()
      setError("Informe um nome para o imóvel.")
      return
    }
    setPending(true)
    setError("")
    try {
      if (action.mode === "delete") {
        await deleteProperty(action.property.id)
        saved(others)
      } else {
        const { property } = await saveProperty({ ...draft, name: draft.name.trim() }, current?.id)
        saved(current ? properties.map(p => p.id === current.id ? property : p) : [...properties, property])
      }
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 403 && cause.code === "LIMIT_4_PROPERTIES") {
        upgrade()
        return
      }
      setPending(false)
      setError(cause instanceof ApiError && cause.issues.length ? cause.issues.join(" ") :
        "Não foi possível concluir a alteração. Confira os dados e tente novamente.")
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !pending) close() }}>
    <DialogContent className="max-w-2xl scroll-pb-36" onCloseAutoFocus={event => { event.preventDefault(); restoreFocus() }}>
      <DialogHeader>
        <DialogTitle>{deleting ? "Excluir imóvel?" : current ? "Editar imóvel" : "Cadastrar imóvel"}</DialogTitle>
        <DialogDescription className="wrap-anywhere">
          {deleting ? "O imóvel “" + current?.name + "” será removido permanentemente." :
            "Informe os valores integrais do imóvel em reais. Separe a limpeza do aluguel e exclua IPTU e condomínio pagos pelo inquilino."}
        </DialogDescription>
      </DialogHeader>
      <form className="min-w-0 space-y-4" onSubmit={event => { event.preventDefault(); void submit() }}>
        {!deleting && <>
          <fieldset disabled={pending} className="grid min-w-0 gap-4 sm:grid-cols-2">
            <div className="grid gap-1 sm:col-span-2">
              <Label htmlFor="name">Nome do imóvel</Label>
              <Input required id="name" maxLength={80} value={draft.name} placeholder="Ex. Studio Centro"
                onChange={e => setDraft({ ...draft, name: e.target.value })} />
            </div>
            <div className="grid min-w-0 gap-1">
              <Label htmlFor="rental">Tipo de locação</Label>
              <select id="rental" className={selectStyle} value={draft.rentalType} onChange={event => {
                const rentalType = event.target.value as RentalType
                setDraft({ ...draft, rentalType, monthlyCleaningFeeCents: rentalType === "SHORT_STAY" ? draft.monthlyCleaningFeeCents : 0 })
                if (rentalType !== "SHORT_STAY") setValues({ ...values, monthlyCleaningFeeCents: "" })
              }}>
                {Object.entries(rentals).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </div>
            <div className="grid min-w-0 gap-1">
              <Label htmlFor="owner">Titularidade</Label>
              <select id="owner" className={selectStyle} value={draft.ownershipMode} onChange={event => {
                const ownershipMode = event.target.value as OwnershipMode
                setDraft({ ...draft, ownershipMode, primarySharePct: ownership[ownershipMode].share })
              }}>
                {Object.entries(ownership).map(([id, item]) => <option key={id} value={id}>{item.label}</option>)}
              </select>
            </div>
            {amountKeys.map(key => {
              if (key === "monthlyCleaningFeeCents" && draft.rentalType !== "SHORT_STAY") return null
              if (!isPro && key.startsWith("monthlyCbsCredit")) return null
              const raw = values[key] ?? ""
              const invalid = parseCents(raw) === null
              return <div key={key} className="grid min-w-0 gap-1">
                <Label htmlFor={key}>{amounts[key]} (R$)</Label>
                <Input id={key} inputMode="decimal" className="fiscal-nums text-right" placeholder="0,00"
                  aria-invalid={invalid} aria-describedby={invalid ? key + "-error" : undefined}
                  value={raw} onChange={event => {
                    const text = event.target.value
                    setValues({ ...values, [key]: text })
                    const cents = parseCents(text)
                    if (cents !== null) setDraft({ ...draft, [key]: cents })
                  }}
                  onBlur={() => {
                    if (!invalid && raw) setValues({ ...values, [key]: decimal.format(reais(draft[key])) })
                  }} />
                {invalid && <p id={key + "-error"} className="text-sm text-danger">Use um valor positivo ou zero, com até duas casas decimais. Ex. 1.250,50.</p>}
              </div>
            })}
          </fieldset>
          {preview && <div className="space-y-2 border-t bg-card py-2 [@media(min-height:540px)]:sticky bottom-0">
            <TriggerSemaphore className="p-2 text-sm" status={preview.trigger.status} label="CPF do titular · 2027" />
            <p aria-live="polite" aria-atomic="true" className="overflow-x-auto text-sm">
              Receita anual estimada <MoneyValue value={preview.annual} /><br />
              CBS e IBS anuais <MoneyValue className="font-bold" value={preview.tax.totalNetTaxAnnual} />
            </p>
          </div>}
          {!factor && <p className="text-sm">A simulação depende do IPCA. Você pode salvar o cadastro.</p>}
        </>}
        {error && <p role="alert" className="text-danger">{error}</p>}
        <DialogFooter>
          <Button disabled={pending} variant="outline" onClick={close}>Cancelar</Button>
          <Button disabled={!valid} loading={pending} type="submit" variant={deleting ? "destructive" : "default"}>
            {deleting ? "Excluir imóvel" : "Salvar imóvel"}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}
