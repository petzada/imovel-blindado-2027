/** @jsxRuntime automatic @jsxImportSource hono/jsx */
import { raw } from "hono/html"

const title = "ImóvelBlindado 2027 | Diagnóstico gratuito da reforma no seu aluguel"
const description =
  "Descubra em 45 segundos se os novos impostos de 2027 (IBS e CBS) podem atingir seus aluguéis de temporada ou longa duração e o que conferir antes de renovar um contrato."

const faq = [
  [
    "O diagnóstico pede e-mail ou cartão?",
    "Não. Você responde 5 perguntas rápidas e vê o diagnóstico completo na hora, sem cadastrar e-mail nem cartão.",
  ],
  [
    "Substitui meu contador ou advogado?",
    "Não. É uma ferramenta educacional e de simulação paramétrica baseada na LC 214/2025 e Lei 15.270/2025 para apoiar sua conversa com um profissional registrado no CRC ou na OAB.",
  ],
  [
    "Funciona para Airbnb, temporada e aluguel mensal?",
    "Sim. O diagnóstico compara locações de até 90 dias (regra de hotelaria, 6,30% em 2027) e contratos de 91 dias ou mais (3,15% com redutor social), além de carteiras mistas e PJ.",
  ],
] as const

const css = `
:root{--paper:#FAF9F6;--ink:#111827;--pine:#0F5132;--jade:#0D6B53;--quiet:#53635e;--line:#dce3dd;--mint:#e7f2eb;--amber:#935218;--white:#fff;--serif:Georgia,'Times New Roman',serif;--sans:'Segoe UI',system-ui,-apple-system,sans-serif;--radius:18px;--shadow:0 8px 30px #182f2510}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.5 var(--sans);font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased}
svg{display:block;flex-shrink:0}
a{text-decoration:none}
:focus-visible{outline:3px solid #ce8f34;outline-offset:3px}
.wrap{width:min(100% - 40px,1120px);margin-inline:auto}
.spread,.row,.brand,.tag,.seal,.btn{display:flex;align-items:center;gap:9px}
.spread{justify-content:space-between}
header{border-bottom:1px solid var(--line)}
header .wrap{height:68px}
.brand{gap:8px;font-weight:500;letter-spacing:-.04em;font-size:19px;color:var(--pine)}
.brand svg{width:29px;height:32px}
.brand b{font-weight:750}
.brand small{font-weight:600;border-left:1px solid #bcc9bf;padding-left:9px;letter-spacing:.02em;font-size:13px;color:var(--quiet)}
.seal{font-size:13px;color:var(--quiet);gap:6px}
.seal svg{width:16px;height:16px}
main{padding-block:34px 48px}
.stack{display:grid;align-content:start;gap:18px;min-width:0}
.tight{gap:10px}
.hero{display:grid;gap:28px;align-items:center}
.tag{font-size:11px;letter-spacing:.13em;font-weight:700;color:var(--jade);text-transform:uppercase;gap:10px}
.tag:before{content:'';width:24px;height:2px;background:currentColor}
h1,p,figure{margin:0}
h1{font:normal clamp(36px,9vw,60px)/1.05 var(--serif);letter-spacing:-.04em;text-wrap:balance;color:var(--ink)}
h1 em{color:var(--jade);font-style:italic;font-weight:400}
p{color:var(--quiet);line-height:1.58;max-width:44ch;text-wrap:pretty}
small{font-size:13px;color:var(--quiet);line-height:1.5}
strong{font-weight:650;color:var(--ink)}
.btn{background:var(--pine);color:var(--white);justify-content:center;padding:16px 20px;min-height:56px;border-radius:11px;line-height:1.35;width:100%;font-size:16px;font-weight:600;gap:12px;transition:background .15s,transform .15s}
.btn:hover{background:var(--jade)}
.btn:active{transform:scale(.988)}
.btn svg{width:20px;height:20px}
.meta{justify-content:center;flex-wrap:wrap;gap:6px;text-align:center}
.meta svg{width:16px;height:16px}
.panel{background:var(--white);border:1px solid var(--line);border-radius:var(--radius);overflow:hidden;box-shadow:var(--shadow)}
.art{background:#f1f6ee;width:100%;height:auto;display:block}
.proof{padding:18px 20px 20px}
.proof .spread{font-size:13px;color:var(--quiet);font-weight:600}
.duo{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.rate{display:grid;gap:3px;min-width:0}
.rate+.rate{border-left:1px solid var(--line);padding-left:14px}
.rate b{font-size:clamp(28px,7vw,38px);letter-spacing:-.045em;line-height:1.18;color:var(--jade);font-weight:650}
.rate:first-child b{color:var(--amber)}
.rate svg{width:100%;height:5px;margin-top:5px}
footer{border-top:1px solid var(--line);padding:20px 0 32px;font-size:12px;color:#62706b;line-height:1.6}
footer p{max-width:110ch;font-size:12px;color:#62706b}
@media(max-width:450px){.seal span{display:none}}
@media(min-width:640px){header .wrap{height:78px}.brand{font-size:21px}.wrap{width:min(100% - 72px,1120px)}main{padding-block:52px 72px}.hero p{font-size:18px}.cta{max-width:390px}.proof{padding:22px 26px}.rate+.rate{padding-left:22px}}
@media(min-width:960px){.hero{grid-template-columns:1.06fr 1fr;gap:clamp(40px,6vw,84px);padding-block:28px 40px}.btn{font-size:17px;min-height:60px}}
`

function architectureSvg() {
  const repeat = (n: number, fn: (i: number) => string) =>
    Array.from({ length: n }, (_, i) => fn(i)).join("")
  const tree = (x: number, y: number, s: number) =>
    `<g transform="translate(${x} ${y}) scale(${s})" stroke="#386c59" stroke-width="1.2"><path d="M0 0v-74m0 47-16-17M0-18l12-15" stroke-width="2"/><path fill="#c9dfcb" d="M-2-23C-27-22-28-49-19-54Q-23-65-14-72C-12-98 8-98 11-76Q21-71 18-58C34-42 19-20-2-23Z"/><path fill="url(#hatch)" d="M-4-24Q19-46 1-90Q15-83 11-76Q21-71 18-58C34-42 19-20-4-24Z"/><path d="M0 0v-65m0 24-10-13M0-31l11-16" fill="none"/></g>`

  return `<svg class="art" viewBox="0 0 500 265" role="img" aria-label="Ilustração de um edifício residencial com varandas e árvores">
<defs><pattern id="hatch" width="4" height="4" patternUnits="userSpaceOnUse"><path d="M0 4 4 0" stroke="#4c8069" stroke-width=".7"/></pattern>
<pattern id="windows" width="10" height="14" patternUnits="userSpaceOnUse"><path d="M2 3h4v7H2z" fill="#ccdfd4"/></pattern></defs>
<path fill="#f1f6ee" d="M0 0h500v265H0z"/><circle cx="362" cy="106" r="70" fill="#f3d6a6"/>
<g fill="none" stroke="#abc6b6"><path d="M22 88h124M52 81h49M365 60h101m-80-6h49M421 121h66M16 221h463"/><path d="M66 55q5-4 10 1 2-6 9-6m5-15q5-4 10 1 2-6 9-6m-2 32q5-4 10 1 2-6 9-6" stroke="#467d65"/>
${([[0, 171, 48], [52, 145, 42], [98, 189, 52], [348, 175, 39], [398, 142, 39], [443, 178, 61]] as const)
  .map(([x, y, w]) => `<rect x="${x}" y="${y}" width="${w}" height="${240 - y}" fill="url(#windows)"/>`)
  .join("")}</g>
<g stroke="#225642" stroke-linejoin="round" stroke-width="1.35"><path fill="#a5c5b3" d="M128 239V94l75-28 59 21v152z"/>
<path fill="url(#hatch)" d="M128 239V94l42-15v160z"/>
<path fill="#fcfcf4" d="M169 239V62l108-38 75 33v182z"/>
<path fill="#c1d9c9" d="M277 24v215h75V57Z"/><path fill="url(#hatch)" d="M277 24v215h13V30z"/>
<path d="M158 64 277 21l82 35v7l-82-34-119 42Z" fill="#fdfdf6"/><path d="M277 21v8"/>
${repeat(
  5,
  (i) => `<g transform="translate(0 ${i * 33})">${repeat(
    4,
    (j) =>
      `<path fill="#255b4c" d="M${180 + j * 21} ${69 - j * 6.7 + i * 2}l15 -5v22l-15 5z"/><path stroke="#adcebb" d="M${187 + j * 21} ${68 - j * 6.7 + i * 2}v20"/>`,
  )}
<path fill="#d2e3d9" d="M156 ${86 + i * 2}l122 -36 22 9v13l-22-9-122 36Z"/>
<path fill="#fffffa" d="M154 ${99 + i * 2}l124 -36 25 10v6l-25-10-124 36Z"/>
<path fill="none" d="M278 50v19M164 ${87 + i * 2}l113-33"/>
${repeat(10, (j) => `<path d="M${166 + j * 11} ${84 - j * 3.2 + i * 2}v12" stroke-width=".8"/>`)}
<path fill="#215846" d="M308 51l13 5v22l-13-5zm20 8 13 5v22l-13-5z"/><path fill="#709985" d="M137 103l12-4v22l-12 4z"/>
</g>`,
)}
<path fill="#fafaf3" d="M126 233h228v10H126Z"/><path fill="#2e6350" d="M241 206l35-6v43h-35ZM184 224l37-9v28h-37Z"/><path stroke="#d4e4d9" d="M259 205v37m-55-20v20"/>
<path d="M19 243h464M81 249h320M130 255h116" stroke="#709985"/></g>
${tree(58, 242, 0.87)}${tree(102, 243, 1.39)}${tree(136, 243, 0.74)}${tree(357, 243, 0.82)}${tree(390, 243, 1.27)}${tree(438, 243, 0.7)}
</svg>`
}

function tracking(pixel?: string) {
  return `
for(const a of document.querySelectorAll('a[href="/quiz"]')) a.search=location.search;
try {
  const query=new URLSearchParams(location.search), utm={};
  const save=(name,value)=>{document.cookie=name+'='+encodeURIComponent(value)+'; Max-Age=7776000; Path=/; SameSite=Lax'+(location.protocol==='https:'?'; Secure':'')};
  for(const key of ['source','medium','campaign','content','term']){
    const value=query.get('utm_'+key);
    if(value) utm[key]=value.slice(0,200);
  }
  const jar=String(document.cookie||''), read=name=>{for(const c of jar.split(';')){const i=c.indexOf('=');if(c.slice(0,i).trim()===name)return c.slice(i+1)}};
  if(Object.keys(utm).length) save('ib_utm',JSON.stringify(utm));
  const click=query.get('fbclid'), prev=read('_fbc');
  if(click && !(prev && decodeURIComponent(prev).endsWith('.'+click))) save('_fbc','fb.1.'+Date.now()+'.'+click.slice(0,180));
  if(!read('_fbp')) save('_fbp','fb.1.'+Date.now()+'.'+Math.floor(Math.random()*2147483647));
  if(query.get('gclid')) save('ib_gclid',query.get('gclid').slice(0,200));
} catch {}
${pixel && /^\d+$/.test(pixel) ? `
!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};
if(!f._fbq)f._fbq=n;n.push=n;n.loaded=true;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=true;t.src=v;
s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');
fbq('init','${pixel}');fbq('track','PageView');` : ""}
`
}

// Publicar /og/funil-a.png junto aos assets estáticos da SPA.
export function renderLpFunilA({
  origin,
  metaPixelId,
  nonce,
}: {
  origin: string
  metaPixelId?: string
  nonce?: string
}) {
  const url = new URL("/", origin).href
  const schemas = [
    {
      "@context": "https://schema.org",
      "@type": "Course",
      name: title,
      description,
      url,
      provider: { "@type": "Organization", name: "ImóvelBlindado", url },
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: faq.map(([name, text]) => ({
        "@type": "Question",
        name,
        acceptedAnswer: { "@type": "Answer", text },
      })),
    },
  ]

  const page = (
    <html lang="pt-BR">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>{title}</title>
        <meta name="description" content={description} />
        <link rel="canonical" href={url} />
        <meta property="og:title" content={title} />
        <meta property="og:description" content={description} />
        <meta property="og:image" content={url + "og/funil-a.png"} />
        <meta property="og:url" content={url} />
        {schemas.map((schema) => (
          <script type="application/ld+json">
            {raw(JSON.stringify(schema).replaceAll("<", "\\u003c"))}
          </script>
        ))}
        <style>{raw(css)}</style>
      </head>
      <body>
        <header>
          <div class="wrap spread">
            <a class="brand" href="/">
              <svg viewBox="0 0 36 40" fill="none" aria-hidden="true">
                <path d="M18 2 33 8v11q0 11-15 19Q3 30 3 19V8Z" fill="currentColor" />
                <path
                  d="m9 19 9-8 9 8M12 17v9h12v-9M18 25v-6"
                  stroke="#fff"
                  stroke-width="2"
                  stroke-linejoin="round"
                />
              </svg>
              <span>
                Imóvel<b>Blindado</b>
              </span>
              <small>2027</small>
            </a>
            <div class="seal" aria-label="Simulação privada">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                <path d="M5 10h14v11H5ZM8 10V7a4 4 0 0 1 8 0v3m-4 5v2" />
              </svg>
              <span>Simulação privada</span>
            </div>
          </div>
        </header>

        <main class="wrap">
          <section class="hero">
            <div class="stack">
              <div class="tag">Reforma tributária · 2027</div>
              <h1>
                Como a reforma muda o imposto do <em>seu aluguel?</em>
              </h1>
              <p>
                Descubra se os novos impostos podem atingir seus aluguéis e o que vale conferir antes
                de renovar um contrato.
              </p>
              <div class="stack tight cta">
                <a class="btn" href="/quiz">
                  Iniciar diagnóstico gratuito
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M4 12h16m-7-7 7 7-7 7" />
                  </svg>
                </a>
                <small class="row meta">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                    <path d="M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l4 2" />
                  </svg>
                  5 perguntas · cerca de 45 segundos · sem pedir e-mail
                </small>
              </div>
            </div>

            <figure class="panel">
              {raw(architectureSvg())}
              <figcaption class="proof stack tight">
                <div class="spread">
                  <strong>Aluguel residencial</strong>
                  <span>IBS + CBS · 2027</span>
                </div>
                <div class="duo">
                  <div class="rate">
                    <small>Até 90 dias</small>
                    <b>6,30%</b>
                    <svg aria-hidden="true" viewBox="0 0 100 5" preserveAspectRatio="none">
                      <rect width="100" height="5" rx="2" fill="#edf0ec" />
                      <rect width="100" height="5" rx="2" fill="#bc7842" />
                    </svg>
                  </div>
                  <div class="rate">
                    <small>91 dias ou mais</small>
                    <b>3,15%</b>
                    <svg aria-hidden="true" viewBox="0 0 100 5" preserveAspectRatio="none">
                      <rect width="100" height="5" rx="2" fill="#edf0ec" />
                      <rect width="50" height="5" rx="2" fill="#0D6B53" />
                    </svg>
                  </div>
                </div>
                <small>
                  Alíquotas simuladas para contribuintes do regime regular, antes de redutores e créditos.
                </small>
              </figcaption>
            </figure>
          </section>
        </main>

        <footer>
          <div class="wrap">
            <p>
              O ImóvelBlindado 2027 é uma plataforma educacional e de simulação matemática paramétrica
              baseada na legislação pública vigente (LC nº 214/2025, LC nº 227/2026, Lei nº 15.270/2025
              e IN RFB nº 1.500/2014). Os resultados não constituem parecer jurídico, consultoria
              tributária individualizada nem substituem a apuração oficial realizada por contador
              registrado no CRC ou advogado tributarista registrado na OAB.
            </p>
          </div>
        </footer>

        <script nonce={nonce || undefined}>{raw(tracking(metaPixelId?.trim()))}</script>
      </body>
    </html>
  )

  return "<!doctype html>" + page.toString()
}
