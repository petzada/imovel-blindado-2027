import { useEffect, useState } from "react"
import { maskCpf, validCpf } from "../PixAutoAddressForm"
import { Input } from "@/components/ui/input"
import { isValidFullName } from "../../../shared/customer-validation"

export type Contact = { name?: string; email?: string; taxId?: string }

export function ContactFields({ quiz, initial }: { quiz?: Contact; initial?: Contact }) {
  const [cpf, setCpf] = useState(initial?.taxId ?? "")
  const [contact, setContact] = useState<Contact>(initial ?? {})
  useEffect(() => {
    if (quiz) setContact((previous) => ({ name: previous.name ?? quiz.name, email: previous.email ?? quiz.email }))
  }, [quiz])

  return (
    <div className="grid gap-3.5 sm:grid-cols-2">
      <label className="grid gap-1.5 text-sm font-medium text-[#111827]" htmlFor="name">
        <span>Nome completo</span>
        <Input
          id="name"
          name="name"
          required
          pattern=".*\S+\s+\S+.*"
          title="Informe nome e sobrenome"
          autoComplete="name"
          placeholder="Seu nome e sobrenome"
          value={contact.name ?? ""}
          onChange={(e) => {
            setContact({ ...contact, name: e.target.value })
            e.target.setCustomValidity(isValidFullName(e.target.value) ? "" : "Informe nome e sobrenome.")
          }}
        />
      </label>

      <label className="grid gap-1.5 text-sm font-medium text-[#111827]">
        <span>CPF</span>
        <Input
          name="taxId"
          required
          inputMode="numeric"
          pattern="[0-9]{3}\.[0-9]{3}\.[0-9]{3}\x2D[0-9]{2}"
          placeholder="000.000.000-00"
          value={cpf}
          onChange={(e) => {
            const value = maskCpf(e.target.value)
            setCpf(value)
            e.target.setCustomValidity(validCpf(value) ? "" : "Confira os dígitos do CPF.")
          }}
        />
      </label>

      <label className="grid gap-1.5 text-sm font-medium text-[#111827] sm:col-span-2" htmlFor="email">
        <span>E-mail de acesso</span>
        <Input
          id="email"
          name="email"
          required
          type="email"
          autoComplete="email"
          placeholder="voce@exemplo.com.br"
          value={contact.email ?? ""}
          onChange={(e) => setContact({ ...contact, email: e.target.value })}
        />
        <span className="text-xs font-normal text-[#53635e]">
          Enviamos o link de acesso imediato e o recibo para este endereço.
        </span>
      </label>
    </div>
  )
}
