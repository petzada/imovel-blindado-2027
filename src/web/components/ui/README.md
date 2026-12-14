# Componentes de interface

Importe pelo arquivo em `@/components/ui`, por exemplo `import { Button } from "@/components/ui/button"`. As exportações são nomeadas e aceitam className.

- Ações e formulários — Button, Input, Label, Checkbox, Switch, Select e Slider.
- Estrutura e navegação — Card, Dialog, Tabs, Table e Separator.
- Estado e ajuda — Alert, Badge, Progress, Skeleton e Tooltip.

Use os subcomponentes do mesmo arquivo, como DialogTitle, SelectItem e TableCell. Inclua TooltipProvider acima dos tooltips. Use Button com type="submit" para enviar formulários. Reserve asChild para links ativos. Dê nomes acessíveis aos controles e use thumbLabels para intervalos.

Em `@/components/brand`, importe Logo, MoneyValue, LegalDisclaimer, TriggerSemaphore e ProLock pelo nome do componente. Consulte [DESIGN.md](../../../../DESIGN.md) para os padrões de uso.
