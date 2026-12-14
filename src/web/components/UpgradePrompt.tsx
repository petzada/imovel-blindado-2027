import { Link } from "react-router-dom"
import { Button } from "./ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog"

export function UpgradePrompt({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Quer adicionar o quinto imóvel?</DialogTitle>
        <DialogDescription>O Lite permite até quatro imóveis. Com o Pro, você pode cadastrar quantos precisar.</DialogDescription>
      </DialogHeader>
      <Button asChild variant="pro"><Link to="/app/conta?upgrade=5TH_PROPERTY">Conhecer o plano Pro</Link></Button>
    </DialogContent>
  </Dialog>
}
