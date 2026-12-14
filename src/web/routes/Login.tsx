import { useState } from "react"
import { MailCheck } from "lucide-react"
import { Logo } from "@/components/brand/Logo"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { Input } from "@/components/ui/input"
import { authClient } from "@/lib/auth-client"

export default function Login() {
  const [email, setEmail] = useState("")
  const [state, setState] = useState<"idle" | "email" | "google" | "sent" | "error">("idle")
  const busy = state === "email" || state === "google"
  async function login(method: "email" | "google") {
    setState(method)
    try {
      const result = method === "email"
        ? await authClient.signIn.magicLink({ email: email.trim(), callbackURL: "/app" })
        : await authClient.signIn.social({ provider: "google", callbackURL: "/app" })
      if (result.error) throw result.error
      if (method === "email") setState("sent")
    } catch { setState("error") }
  }

  return <main className="grid min-h-dvh place-items-center p-4">
    <Card className="w-full max-w-sm space-y-6 p-6 sm:p-8">
      <Logo />
      {state === "sent" ? <div role="status" className="space-y-3">
        <MailCheck className="text-accent" aria-hidden />
        <h1 className="text-2xl font-semibold">Verifique seu e-mail</h1>
        <p className="wrap-anywhere">Abra o link enviado para {email} para entrar na sua conta.</p>
        <Button variant="link" onClick={() => setState("idle")}>Usar outro e-mail ou reenviar</Button>
      </div> : <>
        <h1 className="text-2xl font-semibold">Entre na sua conta</h1>
        <form className="grid gap-3" onSubmit={event => { event.preventDefault(); void login("email") }}>
          <Label htmlFor="email">E-mail</Label>
          <Input id="email" type="email" autoComplete="email" required disabled={busy}
            value={email} onChange={e => setEmail(e.target.value)} />
          <Button type="submit" disabled={busy} loading={state === "email"}>Receber link de acesso</Button>
          <Button variant="outline" disabled={busy} loading={state === "google"} onClick={() => login("google")}>Entrar com Google</Button>
          {state === "error" && <p role="alert" className="text-danger">Falha ao entrar. Confira os dados e tente novamente.</p>}
        </form>
      </>}
    </Card>
  </main>
}
