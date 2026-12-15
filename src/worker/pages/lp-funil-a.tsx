/** @jsxRuntime automatic @jsxImportSource hono/jsx */
import { raw } from "hono/html"

const title = "ImóvelBlindado 2027 | Guia e simulador para locadores"
const description = "Descubra o impacto da reforma tributária no Airbnb e compare PF, Holding e locações acima de 90 dias."
const faq = [
  [
    "Substitui meu contador?",
    "Não. Ele é sua ferramenta de pré-decisão e educação matemática baseada na LC 214/2025 e Lei 15.270/2025 para você chegar na reunião com seu contador com números exatos na mão e não tomar decisões no escuro."
  ],
  [
    "Funciona no celular?",
    "Sim. 100% Web App responsivo, nada de planilha de Excel travada."
  ],
  [
    "Garantia:",
    "7 dias incondicionais. Se você abrir o Web App e o Guia e achar que não pagou 10x o valor em clareza, devolvemos 100% no Pix/Cartão."
  ]
] as const

const css = `
*{box-sizing:border-box}
body{margin:0;font:16px/1.5 system-ui,"Segoe UI",sans-serif;color:#14283d;background:#f6f8fa}
header,section,footer{max-width:1080px;margin:auto;padding:24px 16px}
header{display:flex;align-items:center;gap:8px;font-size:20px;color:#143b59}
header small{margin-left:auto}
.hero{background:white;border-block:1px solid #d5dfe6}
h1,h2{font-size:24px;line-height:1.3;font-weight:600;letter-spacing:-.02em;margin:16px 0;text-wrap:balance}
h2{font-size:21px;margin-top:0}
p,li{max-width:65ch}
.tag{font-weight:700;color:#006960;font-size:14px;letter-spacing:.04em}
a{display:inline-block;background:#143b59;border-radius:8px;color:white;padding:16px;text-align:center;font-weight:600;text-decoration:none}
a:hover{background:#092a44}
:focus-visible{outline:3px solid #006960;outline-offset:3px}
small,footer{display:block;font-size:14px;color:#46596c}
small{padding:8px 0}
ul,ol{padding-left:24px}
li{padding:8px 0 8px 4px}
li::marker{color:#006960;font-weight:bold}
.offer,details{background:white;border:1px solid #d5dfe6;border-radius:12px;padding:16px;margin-bottom:8px}
summary{cursor:pointer;font-weight:600;min-height:44px;padding-block:10px}
summary:hover{color:#006960}
aside{border-left:4px solid #674821;padding:16px;background:#f6efe2}
@media(min-width:640px){section,footer{padding:32px 24px}header{padding:16px 24px}h1{font-size:32px}h2{font-size:24px}}
@media(min-width:1024px){.split{display:grid;grid-template-columns:1.25fr 1fr;gap:48px;align-items:center}.hero section{padding-block:48px}ol{display:grid;grid-template-columns:1fr 1fr;column-gap:48px}}
`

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
  origin: string;
  metaPixelId?: string;
  nonce?: string;
}) {
  const url = new URL("/", origin).href
  const schemas = [
    { "@context": "https://schema.org", "@type": "Course", name: title, description, url,
      provider: { "@type": "Organization", name: "ImóvelBlindado", url } },
    { "@context": "https://schema.org", "@type": "FAQPage",
      mainEntity: faq.map(([name, text]) => ({ "@type": "Question", name, acceptedAnswer: { "@type": "Answer", text } })) },
  ]
  const cta = <a href="/quiz">LIBERAR MEU ACESSO VITALÍCIO POR R$ 97,00</a>
  const page = <html lang="pt-BR">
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
      {schemas.map(schema => <script type="application/ld+json">{raw(JSON.stringify(schema).replaceAll("<", "\\u003c"))}</script>)}
      <style>{raw(css)}</style>
    </head>
    <body>
      <header>
        <svg aria-hidden="true" width="28" height="32" viewBox="0 0 32 36" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round">
          <path d="M16 2 29 7v10c0 8-6 13-13 17C9 30 3 25 3 17V7Z" />
          <path d="m8 16 8-7 8 7M11 14v8h10v-8M16 22v-5" />
        </svg>
        <span>Imóvel<strong>Blindado</strong></span><small>2027</small>
      </header>
      <main>
        <div class="hero"><section class="split">
          <div><div class="tag">REFORMA TRIBUTÁRIA 2027 • SHORT-STAY, AIRBNB & LOCADORES PF</div>
            <h1>A partir de 1º de janeiro de 2027, o Airbnb paga o DOBRO de CBS/IBS do aluguel comum — e abrir uma Holding no susto pode fazer você perder mais de R$ 100.000,00.</h1>
          </div>
          <div><p>Acesse agora o Guia Interativo ImóvelBlindado 2027 + Web App Simulador (Licença Lite Vitalícia) e descubra em 10 minutos, com matemática exata da LC 214/2025 e da Lei 15.270/2025, qual o seu imposto real em 2027 e como blindar sua margem antes da virada.</p>
            {cta}<small>(Acesso imediato no navegador • Sem Excel quebrado • Garantia de 7 dias)</small>
          </div>
        </section></div>
        <section>
          <h2>Os 4 Choques que Ninguém Explicou para Quem Aluga por Temporada</h2>
          <ol>
          <li><strong>Regra dos 90 dias (Art. 253):</strong> locações por temporada de até 90 dias ininterruptos usam 60% da alíquota padrão (<strong>6,30%</strong> em 2027 → <strong>~16,50%</strong> em 2033) e <strong>perdem o Redutor Social</strong> de ~R$ 653,00/mês por imóvel.</li>
          <li><strong>O Duplo Golpe da Taxa de Limpeza:</strong> tudo o que o hóspede paga (diária + limpeza) soma para estourar o gatilho PF (<strong>4+ imóveis e &gt; R$ 240.000,00 + IPCA ≈ R$ 261.000,00</strong>) e entra no Carnê-Leão — mas a diarista avulsa <strong>não deduz</strong> no Carnê-Leão PF.</li>
          <li><strong>A Falsa Promessa da Holding Patrimonial:</strong> na PJ você paga CBS/IBS <strong>desde o 1º imóvel</strong> (mesmo tendo só 2 ou 3!), paga ITBI na integralização (Tema 796 STF) e agora entra na <strong>Lei 15.270/2025</strong> (10% de IRRF se sacar &gt; R$ 50.000,00/mês + IRPFM acima de R$ 600.000,00/ano). Quem tem 3 studios na PF pode <strong>perder dinheiro</strong> abrindo Holding!</li>
          <li><strong>O Gatilho Oculto dos +20% (Art. 251 §2º):</strong> mesmo sem ter estourado em 2026, se você passar de ~R$ 313.000,00 com 4+ imóveis <strong>durante 2027</strong>, vira contribuinte imediatamente no próprio ano (com CNPJ Técnico + NFS-e Nacional).</li>
          </ol>
        </section>
        <section class="split">
          <div class="offer">
            <h2>O Que Você Recebe Hoje por R$ 97,00 (Pagamento Único, Acesso Vitalício)</h2>
            <ul>
          <li><strong>Web App ImóvelBlindado Lite (Vitalício — sem Excel/planilha):</strong> cadastre até <strong>4 imóveis</strong>, rode o diagnóstico completo do gatilho PF 2027, simule <strong>PF × Holding 2027 básico</strong> e teste o <strong>Simulador 90d vs. 91d</strong> (veja o impacto de migrar 1 unidade para média duração).</li>
          <li><strong>Guia Interativo em 6 Módulos Diretos (MDX com Tabelas, Exemplos Reais + Vídeo-Tour Guiado + Atualizações em Vídeo Inclusas):</strong> sem enrolação jurídica — tudo sobre Regra dos 90 dias, Taxa de Limpeza, Carnê-Leão, Holding pós-Lei 15.270, CNPJ Técnico e CIB.</li>
          <li><strong>Acesso imediato sem burocracia:</strong> pagou no Pix ou Cartão, entra automaticamente já logado com os dados do seu quiz carregados.</li>
            </ul>
            {cta}
          </div>
          <aside>
            <p class="tag">Opcional no checkout</p>
            <h2>SIM! Quero adicionar o Kit Blindagem Carnê-Leão Airbnb + Cláusulas de Contrato &gt; 90 Dias por apenas + R$ 47,00 (de R$ 147,00)</h2>
            <ul>
          <li><strong>Checklist Verde/Amarelo/Vermelho de Deduções no Carnê-Leão (DARF 0190):</strong> saiba exatamente quais comprovantes guardar (IPTU, condomínio, comissão Airbnb, contas) e o que nunca lançar para evitar malha fina.</li>
          <li><strong>Guia Visual do Extrato Airbnb/Booking:</strong> como separar diária, limpeza e comissão em 5 minutos.</li>
          <li><strong>Minuta Comentada de Cláusulas para Média Duração (&gt; 90 dias):</strong> cláusulas de prazo ininterrupto e segregação expressa de IPTU/condomínio (Art. 255 §2º) para levar ao seu advogado.</li>
            </ul>
          </aside>
        </section>
        <section>
          <h2>Perguntas frequentes</h2>
          {faq.map(([question, answer]) => <details><summary>{question}</summary><p>{answer}</p></details>)}
        </section>
      </main>
      <footer>Simulação educacional. As estimativas não garantem economia nem substituem a apuração oficial por contador registrado no CRC ou parecer de advogado registrado na OAB.</footer>
      <script nonce={nonce || undefined}>{raw(tracking(metaPixelId?.trim()))}</script>
    </body>
  </html>
  return "<!doctype html>" + page.toString()
}
