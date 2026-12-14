export type Tier = "FREE" | "LITE" | "PRO"
export type RentalType = "SHORT_STAY" | "RESIDENTIAL_LONG" | "COMMERCIAL"
export type OwnershipMode = "INDIVIDUAL_PRIMARY" | "INDIVIDUAL_SPOUSE" | "JOINT_50_50"

export interface PropertyDTO {
  id: string
  name: string
  rentalType: RentalType
  ownershipMode: OwnershipMode
  primarySharePct: number
  monthlyGrossCents: number
  monthlyCleaningFeeCents: number
  monthlyDeductibleCents: number
  monthlyNonDeductibleCents: number
  monthlyCbsCreditRegularCents: number
  monthlyCbsCreditSimplesCents: number
  marketValueCents: number
  createdAt: number
  updatedAt: number
}

export type PropertyDraft = Omit<PropertyDTO, "id" | "createdAt" | "updatedAt">
export type PropertyInput = Pick<PropertyDraft, "name" | "rentalType"> & Partial<PropertyDraft>
export interface Portfolio { properties: PropertyDTO[]; limit: number | null }
export interface Me {
  user: { id: string; email: string; name: string | null }
  entitlement: { tier: Tier; isProActive: boolean; proExpiresAt: number | null; hasBumpKit: boolean }
}
export interface Ipca {
  referenceMonth: string
  cumulativeFactor: number
  pfThresholdBrl: number
  pfSurgeThresholdBrl: number
  socialReducerBrl: number
}
export interface LedgerSummary {
  year: number
  ytdGrossCents: number
  months: {
    yearMonth: string
    grossRentCents: number
    cleaningFeeCents: number
    platformFeeCents: number
    deductibleExpensesCents: number
    nonDeductibleExpensesCents: number
    nightsCount: number
    staysOver90d: number
  }[]
}
