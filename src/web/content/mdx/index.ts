import { lazy } from "react"

export const modules = [
  { slug: "modulo-01", title: "O que muda na temporada em 2027", minutes: 7, Content: lazy(() => import("./modulo-01.mdx")) },
  { slug: "modulo-02", title: "Os dois gatilhos da pessoa física", minutes: 3, Content: lazy(() => import("./modulo-02.mdx")) },
  { slug: "modulo-03", title: "Taxa de limpeza e Carnê-Leão", minutes: 4, Content: lazy(() => import("./modulo-03.mdx")) },
  { slug: "modulo-04", title: "Pessoa física ou holding patrimonial?", minutes: 4, Content: lazy(() => import("./modulo-04.mdx")) },
  { slug: "modulo-05", title: "90 ou 91 dias? Prazo e copropriedade", minutes: 4, Content: lazy(() => import("./modulo-05.mdx")) },
  { slug: "modulo-06", title: "Documentos e obrigações de 2027", minutes: 3, Content: lazy(() => import("./modulo-06.mdx")) },
]

export const kit = [
  { slug: "kit-bump-carne-leao", title: "Carnê-Leão e extratos de reservas", minutes: 5, Content: lazy(() => import("./kit-bump-carne-leao.mdx")) },
  { slug: "kit-bump-clausulas-91d", title: "Cláusulas para contratos acima de 90 dias", minutes: 5, Content: lazy(() => import("./kit-bump-clausulas-91d.mdx")) },
]
