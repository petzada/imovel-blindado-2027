import { loadScript } from "./upgrade/script"

interface Customer { name: string; email: string; taxId: string; cellphone: string }
interface Card {
  mount: (element: HTMLElement) => Promise<void>
  tokenize: (customer: Customer) => Promise<{ token: string }>
  destroy: () => void
}
declare global {
  interface Window {
    AbacatePay?: { create: (options: { publicKey: string; amount: number; locale: "pt" }) => Card }
  }
}

const publicKey = import.meta.env.VITE_ABACATEPAY_PUBLIC_KEY
export const simulated = import.meta.env.DEV && !publicKey

export async function mountCard(element: HTMLElement, amount: number, signal: AbortSignal) {
  if (simulated) return async (_customer: Customer) => "tok_dev_" + crypto.randomUUID()
  if (!publicKey) throw new Error("Chave pública ausente")
  if (!window.AbacatePay) await loadScript("https://abacatepay.com/abacatepay.js")
  signal.throwIfAborted()
  if (!window.AbacatePay) throw new Error("Cartão indisponível")
  const card = window.AbacatePay.create({ publicKey, amount, locale: "pt" })
  signal.addEventListener("abort", () => card.destroy(), { once: true })
  await card.mount(element)
  return async (customer: Customer) => {
    const { token } = await card.tokenize(customer)
    if (!token) throw new Error("Token inválido")
    return token
  }
}
