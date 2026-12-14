/** @jsxRuntime automatic @jsxImportSource hono/jsx */
import { Hono } from "hono"
import { raw } from "hono/html"
import { setCookie } from "hono/cookie"
import type { Env } from "../env"
import type { AppBindings } from "../middleware/require-auth"
import { simulateExpress } from "../../web/lib/fiscal-adapters"

const title = "ImóvelBlindado Pro | Simulador fiscal para locadores de 2027 a 2033"
const description = "Compare a carga fiscal dos aluguéis na pessoa física em 2027 e 2033. Simule imóveis de temporada e contratos residenciais de longa duração."
const faq = [
  ["Preciso cadastrar cada imóvel?", "Na calculadora gratuita, basta informar a receita total, a quantidade e o tipo de locação. No Pro, você pode detalhar cada imóvel e comparar PF e holding."],
  ["Como interpretar o semáforo?", "Ele indica o enquadramento estimado para IBS e CBS pelo art. 251. Mesmo fora do gatilho, pode haver imposto de renda."],
  ["Quais pagamentos renovam automaticamente?", "Cartão e Pix Automático renovam a assinatura até o cancelamento em Minha conta. O Pix anual à vista vale por um ano e tem renovação manual."],
  ["O kit faz parte da assinatura?", "O Kit Carnê-Leão e cláusulas para contratos acima de 90 dias é opcional. Custa R$ 47 uma única vez no cartão ou Pix à vista."],
] as const
const example = simulateExpress({ propertyCount: 4, rentalType: "SHORT_STAY", monthlyRevenueCents: 2400000 })
const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" })

function tracking(pixel: string, tag: string) {
  return `
try {
  const q=new URLSearchParams(location.search), utm={};
  const save=(name,value)=>{document.cookie=name+'='+encodeURIComponent(value)+'; Max-Age=7776000; Path=/; SameSite=Lax'+(location.protocol==='https:'?'; Secure':'')};
  for(const key of ['source','medium','campaign','content','term']){
    const v=q.get('utm_'+key); if(v) utm[key]=v.slice(0,200);
  }
  if(Object.keys(utm).length)save('ib_utm',JSON.stringify(utm));
  const read=name=>document.cookie.split('; ').find(item=>item.startsWith(name+'='))?.slice(name.length+1);
  const click=q.get('fbclid');
  if(click&&!decodeURIComponent(read('_fbc')||'').endsWith('.'+click))save('_fbc','fb.1.'+Date.now()+'.'+click.slice(0,180));
  if(!read('_fbp'))save('_fbp','fb.1.'+Date.now()+'.'+Math.floor(Math.random()*2147483647));
  if(q.get('gclid'))save('ib_gclid',q.get('gclid').slice(0,200));
} catch {}
${pixel ? `
!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};
if(!f._fbq)f._fbq=n;n.push=n;n.loaded=true;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=true;t.src=v;
s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');
fbq('init','${pixel}');fbq('track','PageView');` : ""}
${tag ? `
window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}
gtag('js',new Date());gtag('config','${tag}');` : ""}`
}

function tags(env: Partial<Env> = {}) {
  return {
    pixel: env.META_PIXEL_ID?.trim().match(/^\d{1,32}$/)?.[0] ?? "",
    tag: env.GOOGLE_ADS_TAG_ID?.trim().match(/^AW-\d+$/)?.[0] ?? "",
    pro: env.GOOGLE_ADS_CONVERSION_LABEL_PRO?.trim().match(/^[a-zA-Z0-9_-]+$/)?.[0] ?? "",
    lead: env.GOOGLE_ADS_CONVERSION_LABEL_LEAD?.trim().match(/^[a-zA-Z0-9_-]+$/)?.[0] ?? "",
  }
}

export function createLpFunilBRoutes(): Hono<AppBindings> {
  const routes = new Hono<AppBindings>()
  routes.get("/saas", async c => {
    // O checkout é uma SPA estática. A mesma rota SSR expõe apenas os IDs públicos.
    if (c.req.query("config") === "tracking") return c.json(tags(c.env))
    const url = new URL("/saas", c.req.url).href
    const { pixel, tag, lead } = tags(c.env)
    const nonce = c.get("cspNonce") || undefined
    const click = c.req.query("gclid")
    if (click) setCookie(c, "ib_gclid", click.slice(0, 200), {
      path: "/", maxAge: 7776000, sameSite: "Lax", secure: url.startsWith("https:"),
    })
    const schemas = [
      { "@context": "https://schema.org", "@type": "Product", name: "ImóvelBlindado Pro", description, url,
        offers: [397, 49].map((price, i) => ({ "@type": "Offer", price, priceCurrency: "BRL",
          name: i ? "Pro mensal" : "Pro anual", url: url + "/checkout?plan=" + (i ? "monthly" : "annual") })) },
      { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: faq.map(([name, text]) => ({
        "@type": "Question", name, acceptedAnswer: { "@type": "Answer", text },
      })) },
    ]
    let script: string | undefined
    let manifestError: Record<string, unknown> | null = null
    try {
      const manifest = await c.env.ASSETS.fetch(new URL("/express-manifest.json", c.req.url))
      if (manifest.ok) {
        const entries = await manifest.json<Record<string, { file: string }>>().catch(() => null)
        script = entries?.["src/web/entries/express.tsx"]?.file
        if (!script) {
          manifestError = { reason: "entry_missing" }
        }
      } else {
        manifestError = { reason: "http_error", status: manifest.status }
      }
    } catch (error) {
      manifestError = {
        reason: "fetch_failed",
        error: error instanceof Error ? error.message : String(error),
      }
    }
    if (!script) {
      console.error(
        "[lp-funil-b] express-manifest.json indisponível; renderizando LP sem calculadora",
        manifestError
      )
    }
    const page = <html lang="pt-BR"><head>
      <meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>{title}</title><meta name="description" content={description} /><link rel="canonical" href={url} />
      <meta property="og:title" content={title} /><meta property="og:description" content={description} />
      <meta property="og:image" content={new URL("/og/funil-a.png", url).href} />
      <meta property="og:locale" content="pt_BR" />
      <meta property="og:type" content="website" /><meta property="og:url" content={url} />
      <link rel="stylesheet" href="/saas.css" />
      {schemas.map(schema => <script type="application/ld+json">{raw(JSON.stringify(schema).replaceAll("<", "\\u003c"))}</script>)}
      {tag && <script async nonce={nonce} src={"https://www.googletagmanager.com/gtag/js?id=" + tag} />}
      <script nonce={nonce}>{raw(tracking(pixel, tag))}</script>
    </head><body>
      <header><strong><svg aria-hidden="true" viewBox="0 0 32 36" width="28" height="32" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round">
        <path d="M16 2 29 7v10c0 8-6 13-13 17C9 30 3 25 3 17V7Z" /><path d="m8 16 8-7 8 7M11 14v8h10v-8M16 22v-5" />
      </svg> ImóvelBlindado <small>PRO</small></strong><a href="#planos">Ver planos</a></header>
      <main>
        <section class="hero">
          <div><small>PLANEJAMENTO PATRIMONIAL · 2027–2033</small>
            <h1>Quanto dos seus aluguéis vai para impostos?</h1>
            <p>Compare 2027 e 2033 no seu CPF. No Pro, acompanhe o limite corrigido pelo IPCA, importe reservas e leve a comparação entre PF e holding ao contador em PDF.</p>
          </div>
          <div class="panel" id="calculadora"><h2>Calculadora Express</h2>
            {script ? (
              <div id="express-calculator" data-tag={tag} data-lead={lead}><p>Simulação gratuita em cerca de 60 segundos.</p>
                <noscript>Ative o JavaScript para calcular sua estimativa.</noscript></div>
            ) : (
              <div><p>Compare sua carga fiscal completa em 2027 e 2033 diretamente no ImóvelBlindado Pro.</p>
                <a class="cta" href="#planos">Ver planos Pro</a></div>
            )}
          </div>
        </section>
        <section><small>EXEMPLO DO SIMULADOR</small><h2>Quatro imóveis de temporada no mesmo CPF</h2>
          <p>Receita bruta de R$ 24.000 por mês, dividida igualmente. Sem outras rendas, despesas ou créditos. Cenário-base com IPCA de referência de dezembro de 2026.</p>
          <div class="scroll"><table><caption>Carga estimada da pessoa física</caption>
            <thead><tr><th scope="col">Ano</th><th scope="col">Por mês</th><th scope="col">Por ano</th></tr></thead>
            <tbody>{[example.year2027, example.year2033].map(({ year, pf }) =>
              <tr><th scope="row">{year}</th><td>{money.format(pf.totalCostMonthly)}</td><td>{money.format(pf.totalCostAnnual)}</td></tr>)}</tbody>
          </table></div><a href={script ? "#calculadora" : "#planos"}>{script ? "Simular minha carteira" : "Ver planos Pro"}</a>
        </section>
        <section id="planos"><h2>Escolha seu plano Pro</h2>
          <div class="plans">
            <article class="panel recommended"><small>ANUAL · ECONOMIZE R$ 191 EM 12 MESES</small>
              <h3>R$ 397/ano</h3><p>Cartão em até 12x com acréscimo, Pix anual à vista ou Pix Automático.</p>
              <a class="cta" href="/saas/checkout?plan=annual">Escolher anual</a></article>
            <article class="panel"><small>MENSAL</small><h3>R$ 49/mês</h3><p>Cartão recorrente ou Pix Automático. Cancele em Minha conta.</p>
              <a class="cta secondary" href="/saas/checkout?plan=monthly">Escolher mensal</a></article>
          </div><p>Opcional por R$ 47 em pagamento único no cartão ou Pix à vista. Inclui o Kit Carnê-Leão e cláusulas para contratos acima de 90 dias.</p>
        </section>
        <section><h2>Perguntas frequentes</h2>{faq.map(([q, a]) => <details><summary>{q}</summary><p>{a}</p></details>)}</section>
      </main>
      <footer>Simulação educacional. As estimativas não substituem a apuração por contador ou a revisão de um advogado.</footer>
      {script && <script type="module" nonce={nonce} src={"/" + script} />}
    </body></html>
    // HTML com nonce CSP por requisição: não pode ser reaproveitado por caches compartilhados.
    c.header("Cache-Control", "private, no-cache")
    return c.html("<!doctype html>" + page.toString())
  })
  return routes
}
