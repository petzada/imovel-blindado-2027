import { createRoot } from "react-dom/client"
import { ExpressCalculator } from "@/components/ExpressCalculator"

const root = document.getElementById("express-calculator")
if (root) createRoot(root).render(<ExpressCalculator tag={root.dataset.tag} label={root.dataset.lead} />)
