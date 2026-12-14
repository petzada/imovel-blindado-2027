import type { ReactNode } from "react"
import { Link, useOutletContext } from "react-router-dom"
import type { MDXComponents } from "mdx/types"
import type { Me } from "@/lib/api/types"
import { SecureVideoPlayer } from "../SecureVideoPlayer"
import { LegalDisclaimer } from "../brand/LegalDisclaimer"
import { Button } from "../ui/button"

export function Callout({ children }: { children: ReactNode }) {
  return <aside className="rounded-control bg-warning-soft p-4 text-warning">{children}</aside>
}

export function LegalQuote({ source, children }: { source: string; children: ReactNode }) {
  return <aside className="space-y-2 border-l-4 border-accent bg-background p-4">
    <strong className="text-sm font-semibold text-accent">{source}</strong>{children}
  </aside>
}

export function UpgradeCallout({ feature }: { feature: string }) {
  const { entitlement } = useOutletContext<Me>()
  if (entitlement.tier !== "LITE") return null
  return <aside className="space-y-3 rounded-panel bg-pro-soft p-4 text-pro">
    <p>{feature}</p>
    <Button variant="pro" asChild><Link to="/app/conta?upgrade=GUIDE">Conhecer o plano Pro</Link></Button>
  </aside>
}

export function ComparisonTable({ caption, columns, rows }: {
  caption: string; columns: string[]; rows: string[][]
}) {
  return <div role="region" aria-label={caption} tabIndex={0} className="overflow-x-auto rounded-control border">
    <table className="fiscal-nums w-full text-left text-sm [&_th]:font-semibold [&_th]:p-3 [&_td]:p-3">
      <caption className="p-3 text-left font-semibold">{caption}</caption>
      <thead className="bg-muted"><tr>{columns.map((col, i) =>
        <th key={col} scope="col" className={i ? "text-right" : ""}>{col}</th>)}</tr></thead>
      <tbody>{rows.map(([label, ...cells]) => <tr key={label} className="border-t">
        <th scope="row">{label}</th>{cells.map((cell, i) =>
          <td key={i} className="text-right whitespace-nowrap">{cell}</td>)}
      </tr>)}</tbody>
    </table>
  </div>
}

export const guideComponents = {
  Callout, LegalQuote, UpgradeCallout, ComparisonTable, SecureVideoPlayer, LegalDisclaimer,
  h2: props => <h2 className="pt-4 text-lg font-semibold leading-[26px]" {...props} />,
  ul: props => <ul className="list-disc space-y-2 pl-6" {...props} />,
  ol: props => <ol className="list-decimal space-y-3 pl-6" {...props} />,
  a: props => <a className="text-accent underline underline-offset-4" {...props} />,
} satisfies MDXComponents
