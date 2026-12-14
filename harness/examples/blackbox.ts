import { type Example } from './types';

export const BLACKBOX_EXAMPLES: Example[] = [
  {
    id: 'bb-tax-bracket',
    title: 'Tax-Bracket & Account Optimizer',
    blurb:
      'Choose an investment account type and continuous contribution across a piecewise marginal tax bracket and liquidity threshold via Black-Box Pattern Search.',
    persona: 'finance',
    feature: 'blackbox',
    expectedProblemClass: 'blackbox',
    source: `// Mixed discrete account selection + piecewise tax & liquidity brackets.
input grossIncome: money(USD) = 140000
input liquidityCap: money(USD) = 18000

variable accountType: enum("traditional", "roth", "brokerage") = "brokerage"
variable contribution: number = 5000 in [0, 23000]

taxableIncome: money(USD) = grossIncome - SWITCH(accountType, "traditional", contribution, "roth", 0, "brokerage", 0, 0)
currentTax: money(USD) = IF(taxableIncome > 125000, 27500 + (taxableIncome - 125000) * 0.32, taxableIncome * 0.22)
platformFee: money(USD) = SWITCH(accountType, "traditional", 120 + 0.002 * contribution, "roth", 60 + 0.0015 * contribution, "brokerage", 0.004 * contribution, 999)
rothExcessPenalty: money(USD) = IF(accountType == "roth", IF(contribution > 7000, (contribution - 7000) * 1.5, 0), 0)
liquidityPenalty: money(USD) = IF(contribution > liquidityCap, (contribution - liquidityCap) * 0.95, 0)
futureAfterTaxValue: money(USD) = SWITCH(accountType, "traditional", contribution * 1.85 * 0.76, "roth", contribution * 1.85, "brokerage", contribution * 1.85 * 0.85, 0)

netAfterTaxWealth: money(USD) = grossIncome - currentTax + futureAfterTaxValue - contribution - platformFee - rothExcessPenalty - liquidityPenalty

goal maximize(netAfterTaxWealth)

view form(grossIncome, liquidityCap, accountType, contribution) -> taxableIncome, currentTax, netAfterTaxWealth
`,
    rows: '',
    checks: `taxableIncome == 140000
currentTax > 30000
`,
    watches: ['accountType', 'round(netAfterTaxWealth, 2)'],
  },
  {
    id: 'bb-shipping-tier',
    title: 'Shipping-Tier & Warehouse Sizing',
    blurb:
      'Pick a carrier tier (parcel, LTL, or dedicated) and continuous replenishment order quantity with a piecewise target-stock deviation penalty.',
    persona: 'operations',
    feature: 'blackbox',
    expectedProblemClass: 'blackbox',
    source: `// Mixed carrier-tier selection + nonsmooth target-inventory penalty.
input targetStock: number = 420
input holdingCostPerUnit: money(USD) = 1.8
input stockDeviationRate: money(USD) = 6.5

variable carrierTier: enum("parcel", "ltl", "dedicated") = "parcel"
variable orderQty: number = 150 in [50, 800]

freightCost: money(USD) = SWITCH(carrierTier, "parcel", 45 + 3.4 * orderQty, "ltl", 320 + 1.45 * orderQty, "dedicated", 780 + 0.55 * orderQty, 9999)
stockDeviationPenalty: money(USD) = abs(orderQty - targetStock) * stockDeviationRate
warehouseHandling: money(USD) = orderQty * holdingCostPerUnit
totalLogisticsCost: money(USD) = freightCost + stockDeviationPenalty + warehouseHandling

goal minimize(totalLogisticsCost)

view form(targetStock, carrierTier, orderQty) -> freightCost, stockDeviationPenalty, totalLogisticsCost
`,
    rows: '',
    checks: `freightCost == 555
totalLogisticsCost > 2500
`,
    watches: ['carrierTier', 'round(totalLogisticsCost, 2)'],
  },
  {
    id: 'bb-saas-pricing',
    title: 'SaaS Tier & Discount Cliff Tuning',
    blurb:
      'Select a SaaS pricing structure and tune promotional discount percentage right up to a nonsmooth churn cliff to maximize monthly profit.',
    persona: 'product',
    feature: 'blackbox',
    expectedProblemClass: 'blackbox',
    source: `// Mixed plan-structure selection + discontinuous churn cliff above 20% discount.
input baseListPrice: money(USD) = 120
input leadsPerMonth: number = 500
input cogsPerSeat: money(USD) = 18

variable planStructure: enum("flat", "tiered", "usage") = "flat"
variable discountPct: number = 5 in [0, 40]

effectivePrice: money(USD) = baseListPrice * (1 - discountPct / 100)
conversionRate = SWITCH(planStructure, "flat", 0.08 + 0.0025 * discountPct, "tiered", 0.11 + 0.003 * discountPct, "usage", 0.14 + 0.002 * discountPct, 0.05)
churnRate = IF(discountPct > 20, 0.14 + 0.008 * (discountPct - 20), 0.05)
supportOverhead: money(USD) = SWITCH(planStructure, "flat", 400, "tiered", 900, "usage", 1900, 0)
retainedCustomers = leadsPerMonth * conversionRate * (1 - churnRate)
monthlyProfit: money(USD) = retainedCustomers * (effectivePrice - cogsPerSeat) - supportOverhead

goal maximize(monthlyProfit)

view form(baseListPrice, planStructure, discountPct) -> effectivePrice, retainedCustomers, monthlyProfit
`,
    rows: '',
    checks: `effectivePrice == 114
churnRate == 0.05
`,
    watches: ['planStructure', 'round(monthlyProfit, 2)'],
  },
  {
    id: 'bb-clinic-triage',
    title: 'Clinic Triage Capacity & Shift Mode',
    blurb:
      'Select a clinic staffing model and continuous buffer hours to hit target nurse utilization while minimizing total shift and overtime costs.',
    persona: 'healthcare',
    feature: 'blackbox',
    expectedProblemClass: 'blackbox',
    source: `// Mixed staffing-model selection + nonsmooth target utilization penalty.
input expectedPatientHours: number = 68
input targetUtilization: number = 0.85
input utilDeviationPenalty: money(USD) = 12000

variable staffingModel: enum("standard", "staggered", "extended") = "standard"
variable bufferHours: number = 4 in [0, 24]

baseCapacity = SWITCH(staffingModel, "standard", 64, "staggered", 72, "extended", 84, 60)
shiftBaseCost: money(USD) = SWITCH(staffingModel, "standard", 3200, "staggered", 3550, "extended", 4300, 9999)
overtimeRate: money(USD) = SWITCH(staffingModel, "standard", 95, "staggered", 75, "extended", 65, 120)

totalCapacity = baseCapacity + bufferHours
utilization = expectedPatientHours / totalCapacity
utilizationPenalty: money(USD) = abs(utilization - targetUtilization) * utilDeviationPenalty
totalShiftCost: money(USD) = shiftBaseCost + bufferHours * overtimeRate + utilizationPenalty

goal minimize(totalShiftCost)

view form(expectedPatientHours, staffingModel, bufferHours) -> totalCapacity, utilization, totalShiftCost
`,
    rows: '',
    checks: `totalCapacity == 68
abs(utilization - 1) < 0.001
`,
    watches: ['staffingModel', 'round(totalShiftCost, 2)'],
  },
  {
    id: 'bb-autoscaler-tuning',
    title: 'Autoscaler CPU Target & Instance Family',
    blurb:
      'Jointly select a cloud instance family and continuous autoscaler CPU utilization threshold to balance daily compute spend against an SLA latency penalty.',
    persona: 'engineering',
    feature: 'blackbox',
    expectedProblemClass: 'blackbox',
    source: `// Mixed instance-family selection + nonsmooth p99 latency SLA penalty.
input peakCpuCores: number = 48
input targetLatencyMs: number = 120
input slaPenaltyPerMs: money(USD) = 4

variable instanceFamily: enum("general", "compute", "memory") = "general"
variable cpuTarget: number = 40 in [35, 85]

nodeHourlyCost: money(USD) = SWITCH(instanceFamily, "general", 0.48, "compute", 0.72, "memory", 0.62, 1)
effectiveCores = SWITCH(instanceFamily, "general", 8, "compute", 16, "memory", 10, 8)
baseLatencyMs = SWITCH(instanceFamily, "general", 42, "compute", 30, "memory", 38, 50)

requiredNodes = peakCpuCores / (effectiveCores * (cpuTarget / 100))
dailyComputeCost: money(USD) = requiredNodes * nodeHourlyCost * 24
p99LatencyMs = baseLatencyMs + 60 * (cpuTarget / (100 - cpuTarget))
slaPenalty: money(USD) = abs(p99LatencyMs - targetLatencyMs) * slaPenaltyPerMs
totalDailyCost: money(USD) = dailyComputeCost + slaPenalty

goal minimize(totalDailyCost)

view form(peakCpuCores, instanceFamily, cpuTarget) -> requiredNodes, p99LatencyMs, totalDailyCost
`,
    rows: '',
    checks: `requiredNodes == 15
p99LatencyMs == 82
`,
    watches: ['instanceFamily', 'round(totalDailyCost, 2)'],
  },
];
