# ImóvelBlindado 2027 · Direção de interface

A primeira leitura deve responder a três perguntas. Qual é o período? Qual é o resultado estimado? Que premissas levam a ele? Mostre o ano ao lado do título, destaque um único valor e deixe a memória de cálculo ao alcance de um toque.

No quiz do Funil A, apresente uma pergunta por etapa e progresso real. Na calculadora do Funil B e no aplicativo, priorize o semáforo, as colunas de valores e capturas reais do produto. Use fundos planos e filetes discretos. Evite gradientes, brilho, emojis, contagem regressiva e linguagem de curso.

## Tokens no modo claro

O arquivo `src/web/styles/theme.css` define o tema Tailwind v4. Importe-o depois de Tailwind na folha de entrada. Use classes semânticas como `bg-card`, `text-foreground` e `border-input`.

| Token | Cor | Uso |
| --- | --- | --- |
| background / card | #F6F8FA / #FFFFFF | Página e superfície de leitura |
| foreground / muted-foreground | #14283D / #46596C | Texto principal e apoio |
| muted / border | #EAF0F4 / #D5DFE6 | Cabeçalhos e divisórias decorativas |
| input | #718293 | Contorno de controles |
| primary / primary-hover | #143B59 / #092A44 | Ação principal com texto branco |
| accent / ring | #006960 | Links sublinhados, seleção e foco |
| success / success-soft | #11613F / #E5F5EC | Resultado favorável |
| warning / warning-soft | #784700 / #FFF3D6 | Atenção |
| danger / danger-soft | #A22632 / #FFEBED | Gatilho atingido ou erro |
| pro / pro-soft | #674821 / #F6EFE2 | Acesso Pro, em bronze |

Nos pares com sufixo `soft`, use o primeiro token para texto e ícone sobre o segundo. Preserve contraste de 4,5:1 para texto normal e 3:1 para controles. Evite texto de apoio sobre fundos escuros.

## Composição

- Use `system-ui` com Segoe UI e sans-serif como alternativas locais. Sem download de fontes. Corpo e campos em 16/24 px, apoio em 14/21, títulos de painel em 18/26 e título de página em 24/32 no celular ou 32/40 em telas amplas. Use peso 600 para hierarquia e 700 para o total.
- A escala de 4 px organiza intervalos de 4, 8, 12, 16, 24, 32 e 48 px. Comece com uma coluna e margens de 16 px. Em 640 px, amplie para 24 px. A partir de 1024 px, permita duas colunas quando houver espaço para os números. Limite o conteúdo a 1200 px e a leitura a 65 caracteres por linha.
- Use `rounded-control` de 8 px e `rounded-panel` de 12 px. Reserve cápsulas para selos e chaves. Use `shadow-panel` em cartões e `shadow-overlay` em diálogos e listas suspensas.

## Interação e acessibilidade

| Estado | Comportamento |
| --- | --- |
| Hover | Escureça a ação ou realce a linha com fundo muted. Mantenha ações disponíveis ao toque. |
| Foco | Contorno verde-petróleo de 3 px com intervalo branco de 2 px. Reserve espaço para o contorno e alvos de pelo menos 44 × 44 px. |
| Desabilitado | Use disabled e explique o pré-requisito junto ao controle. |
| Carregamento | Use Button com loading e texto “Calculando…”. Em painéis, marque aria-busy e reserve a altura com Skeleton. Respeite prefers-reduced-motion. |
| Erro | Preserve os dados, indique o campo e a correção. Exemplo “Informe a receita em reais, com até duas casas decimais.” |
| Vazio | “Você ainda não cadastrou imóveis.” Ação “Cadastrar imóvel”. Diferencie dado ausente de R$ 0,00. |

Associe Label e campo por htmlFor e id. Inclua unidade e período no rótulo, por exemplo “Receita mensal (R$)”. Use inputMode decimal para moeda, aceite vírgula e formate ao sair. Ligue ajuda e erro por aria-describedby e marque aria-invalid quando houver erro. Nomeie botões de ícone, abas, progresso e cada cursor do Slider. Ofereça entrada numérica para ajustes finos. Use Tooltip apenas para informação complementar.

Em tabelas fiscais, inclua legenda com cenário e período, cabeçalhos com scope e total no rodapé. Alinhe rótulos à esquerda e valores à direita, sem quebra, com `fiscal-nums`. Exiba centavos e sinal negativo. Use MoneyValue em reais e formatPercent com frações decimais (0,063 resulta em 6,30%). Em telas estreitas, mantenha a rolagem na tabela.

## Gatilho do art. 251

TriggerSemaphore recebe o status do motor. A interface não recalcula limites. Passe o período em label e a justificativa do cálculo em description. A região de status anuncia a mudança com texto e ícone.

| Status | Ícone e mensagem | Próximo passo |
| --- | --- | --- |
| GREEN | Círculo com marca de verificação · Baixo risco | Mostrar margem até o limite |
| YELLOW | Triângulo de alerta · Atenção | Explicar qual condição merece acompanhamento |
| RED | Octógono de alerta · Gatilho atingido | Indicar período e sugerir validação profissional |

## Lite, Pro e aviso legal

Mantenha visíveis o diagnóstico Lite e a comparação básica de 2027. Use ProLock em prévias da projeção até 2033, do otimizador de cônjuges e do dossiê. Sobre a prévia desfocada e inerte, mostre cadeado, nome do recurso e “Conhecer o plano Pro”. O CTA abre a oferta do canal. Use dados ilustrativos e sem portais na prévia. Autorize os dados no servidor, pois o desfoque é visual.

Exiba LegalDisclaimer completo na página de oferta, no rodapé do app e na primeira página do PDF. Reutilize o texto exportado `legalDisclaimer` em outros renderizadores. A variante compact conserva todo o texto do Doc 00 §4 e reduz o espaço ocupado. Mantenha o aviso legível e aberto.

Escreva em português do Brasil, com frases diretas e verbos concretos. Prefira “Simular 2027”, “Comparar cenários” e “Leve a estimativa ao seu contador”. Identifique projeções, período e fonte. Evite prometer economia, isenção ou dispensa de orientação profissional.

## Decisions log

- 14/12/2026 · O quiz mostra o alerta após cinco perguntas. A prévia usa marcadores borrados sem valores reais. O e-mail libera a comparação e a projeção anual.
- 14/12/2026 · O checkout começa pela economia estimada, separa o kit opcional do produto principal e mostra o total a prazo junto da seleção de parcelas. A tabela de preços vem do servidor.
