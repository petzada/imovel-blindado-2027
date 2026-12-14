import { Page } from "@/components/checkout/Page"

export default function CheckEmail() {
  return <Page step="Pagamento confirmado" title="Verifique seu e-mail para entrar">
    <p>Enviamos um link de acesso ao e-mail da compra. Abra a mensagem do ImóvelBlindado e toque no link para entrar na sua conta sem senha.</p>
    <p>Se a mensagem não aparecer em alguns minutos, confira a pasta de spam ou <a className="underline" href="/login">solicite outro link</a>.</p>
  </Page>
}
