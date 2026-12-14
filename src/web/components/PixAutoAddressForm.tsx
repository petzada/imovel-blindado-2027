import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react"
import { useOutletContext } from "react-router-dom"
import type { PixDetails } from "@/lib/api/pix-auto"
import type { Me } from "@/lib/api/types"
import { Input } from "./ui/input"

const fields = {
  name: ["Nome completo", "name"], email: ["E-mail de acesso", "email"],
  taxId: ["CPF", "off"], phone: ["Telefone com DDD", "tel-national"],
  zipcode: ["CEP", "postal-code"], street: ["Logradouro", "address-line1"],
  number: ["Número", "off"], complement: ["Complemento (opcional)", "address-line2"],
  neighborhood: ["Bairro", "address-level3"], city: ["Cidade", "address-level2"], state: ["UF", "address-level1"],
} as const
type Field = keyof typeof fields
type Values = Record<Field, string>
const digits = (value: string) => value.replace(/\D/g, "")
export function maskCpf(value: string) {
  return digits(value).slice(0, 11).replace(/^(\d{3})(\d)/, "$1.$2")
    .replace(/^(\d{3}\.\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d{1,2})$/, "$1-$2")
}
export function validCpf(value: string) {
  const cpf = digits(value)
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1+$/.test(cpf)) return false
  for (const length of [9, 10]) {
    let sum = 0
    for (let i = 0; i < length; i++) sum += Number(cpf[i]) * (length + 1 - i)
    if ((sum * 10 % 11) % 10 !== Number(cpf[length])) return false
  }
  return true
}

function validate(key: Field, value: string) {
  if (key !== "complement" && !value.trim()) return "Preencha este campo."
  if (key === "taxId" && !validCpf(value)) return "Confira os dígitos do CPF."
  if (key === "zipcode" && digits(value).length !== 8) return "Informe os oito dígitos do CEP."
  if (key === "phone" && (!/^[\d ()-]+$/.test(value) || !/^\d{10,11}$/.test(digits(value)))) return "Informe o DDD e o telefone com 10 ou 11 dígitos."
  if (key === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())) return "Informe um e-mail válido."
  if (key === "state" && !/^(AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)$/.test(value)) return "Informe a sigla do estado."
}

const keys = Object.keys(fields) as Field[]
const blank = { street: "", neighborhood: "", city: "", state: "" }
type Props = { busy: boolean; onSubmit: (data: PixDetails) => void; children: ReactNode }

export function PixAutoAddressForm({ busy, onSubmit, children }: Props) {
  const me = useOutletContext<Me | null>()
  const id = useId()
  const [values, set] = useState<Values>({ name: me?.user.name ?? "", email: me?.user.email ?? "",
    taxId: "", phone: "", zipcode: "", number: "", complement: "", ...blank })
  const [touched, touch] = useState<Partial<Record<Field, boolean>>>({})
  const [lookup, message] = useState("")
  const edited = useRef(new Set<Field>())
  const cep = digits(values.zipcode)
  useEffect(() => {
    if (cep.length !== 8) { message(""); return }
    const controller = new AbortController()
    let disposed = false
    const timeout = window.setTimeout(() => controller.abort(), 5000)
    message("Consultando o CEP… Você também pode preencher o endereço.")
    async function search() {
      try {
        const response = await fetch("https://viacep.com.br/ws/" + cep + "/json/", { signal: controller.signal, referrerPolicy: "no-referrer" })
        if (!response.ok) throw new Error()
        const data = await response.json()
        if (disposed) return
        if (data.erro) { message("CEP não encontrado. Confira o CEP ou preencha o endereço manualmente."); return }
        const found = { street: data.logradouro, neighborhood: data.bairro, city: data.localidade, state: data.uf }
        const patch = Object.fromEntries(Object.entries(found).filter(([key, value]) => typeof value === "string" && !edited.current.has(key as Field)))
        set(old => ({ ...old, ...patch }))
        message("Confira o endereço e complete os campos que faltam.")
      } catch {
        if (!disposed) message("Não foi possível consultar o CEP. Preencha o endereço manualmente.")
      } finally { clearTimeout(timeout) }
    }
    void search()
    return () => { disposed = true; controller.abort(); clearTimeout(timeout) }
  }, [cep])

  function update(key: Field, value: string) {
    if (key === "zipcode") {
      const zipcode = digits(value).slice(0, 8).replace(/^(\d{5})(\d)/, "$1-$2")
      if (zipcode === values.zipcode) return
      edited.current.clear()
      set({ ...values, ...blank, zipcode })
      return
    }
    edited.current.add(key)
    set({ ...values, [key]: key === "taxId" ? maskCpf(value) : key === "state" ? value.toUpperCase().slice(0, 2) : value })
  }
  function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    const invalid = keys.find(key => validate(key, values[key]))
    if (invalid) {
      touch(Object.fromEntries(keys.map(key => [key, true])))
      document.getElementById(id + invalid)?.focus()
      return
    }
    const { name, email, taxId, phone, street, number, complement, neighborhood, city, state } = values
    onSubmit({
      customer: { name: name.trim(), email: email.trim(), taxId: digits(taxId), phone: digits(phone) },
      address: { zipcode: cep, street: street.trim(), number: number.trim(), complement: complement.trim() || undefined,
        neighborhood: neighborhood.trim(), city: city.trim(), state },
    })
  }
  return <form className="grid min-w-0 gap-3" noValidate onSubmit={submit}>
    <fieldset disabled={busy} className="grid min-w-0 gap-3 sm:grid-cols-2">
      <legend className="mb-2 font-semibold">Dados do pagador e endereço</legend>
      {keys.map(key => {
        const [label, autoComplete] = fields[key]
        const error = touched[key] && validate(key, values[key])
        const fieldId = id + key
        return <div key={key} className="min-w-0">
          <label htmlFor={fieldId}>{label}</label>
          <Input id={fieldId} name={key} autoComplete={autoComplete} required={key !== "complement"}
            type={key === "phone" ? "tel" : key === "email" ? "email" : "text"}
            inputMode={key === "taxId" || key === "zipcode" ? "numeric" : undefined}
            value={values[key]} onChange={e => update(key, e.target.value)} onBlur={() => touch(old => ({ ...old, [key]: true }))}
            aria-invalid={!!error} aria-describedby={[error && fieldId + "-error", key === "zipcode" && id + "lookup"].filter(Boolean).join(" ") || undefined} />
          {error && <p id={fieldId + "-error"} className="text-sm text-danger">{error}</p>}
          {key === "zipcode" && <p id={id + "lookup"} role="status" className="text-sm text-muted-foreground">{lookup}</p>}
        </div>
      })}
    </fieldset>
    {children}
  </form>
}
