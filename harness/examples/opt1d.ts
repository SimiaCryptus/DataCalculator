import { type Example } from './types';

export const OPT_1D_EXAMPLES: Example[] = [
  {
    id: 'opt1d-cash-reserve',
    title: 'Optimal Cash Reserve (Baumol-Tobin)',
    blurb:
      'Minimize combined treasury holding cost and replenishment transfer fees to find the optimal operating cash balance.',
    persona: 'finance',
    feature: '1d-opt',
    expectedProblemClass: '1d-opt',
    source: `variable cashReserve: money(USD) = 300000 in [25000, 1000000]
input annualOpportunityRate: percent = 5.5% { min: 0%, max: 25% }
input annualOutflow: money(USD) = 2400000 { min: 100000 }
input transferFee: money(USD) = 180 { min: 10 }

annualTransfers = annualOutflow / cashReserve
holdingCost: money(USD) = (cashReserve / 2) * annualOpportunityRate
replenishmentCost: money(USD) = annualTransfers * transferFee
totalTreasuryCost: money(USD) = holdingCost + replenishmentCost

goal minimize(totalTreasuryCost)
view form(cashReserve, annualOpportunityRate, annualOutflow, transferFee) -> holdingCost, replenishmentCost, totalTreasuryCost, annualTransfers
`,
    rows: '{}',
    checks: `totalTreasuryCost > 0
abs(totalTreasuryCost - 9690) < 0.01
`,
    watches: ['cashReserve', 'totalTreasuryCost'],
  },
  {
    id: 'opt1d-eoq',
    title: 'Economic Order Quantity (EOQ)',
    blurb:
      'Balance annual purchase-order setup fees against warehouse carrying costs to find the cost-minimizing lot size.',
    persona: 'operations',
    feature: '1d-opt',
    expectedProblemClass: '1d-opt',
    source: `variable orderQty: number = 1000 in [50, 5000]
input annualDemand: number = 24000 { min: 100 }
input orderCost: money(USD) = 125 { min: 1 }
input unitCost: money(USD) = 40 { min: 0.01 }
input carryingRate: percent = 22% { min: 1%, max: 100% }

holdingCostPerUnit: money(USD) = unitCost * carryingRate
ordersPerYear = annualDemand / orderQty
annualOrderingCost: money(USD) = ordersPerYear * orderCost
annualHoldingCost: money(USD) = (orderQty / 2) * holdingCostPerUnit
totalInventoryCost: money(USD) = annualOrderingCost + annualHoldingCost

goal minimize(totalInventoryCost)
view form(orderQty, annualDemand, orderCost, unitCost, carryingRate) -> annualOrderingCost, annualHoldingCost, totalInventoryCost, ordersPerYear
`,
    rows: '{}',
    checks: `totalInventoryCost > 0
abs(totalInventoryCost - 7400) < 0.01
`,
    watches: ['orderQty', 'totalInventoryCost'],
  },
  {
    id: 'opt1d-saas-pricing',
    title: 'SaaS Subscription Pricing',
    blurb:
      'Maximize monthly operating profit by choosing the subscription tier price along an elastic subscriber demand curve.',
    persona: 'product',
    feature: '1d-opt',
    expectedProblemClass: '1d-opt',
    source: `variable monthlyPrice: money(USD) = 29 in [10, 150]
input baseSubscribers: number = 5000 { min: 100 }
input priceSensitivity: number = 32 { min: 1 }
input unitServicingCost: money(USD) = 12 { min: 0 }
input fixedInfraCost: money(USD) = 18000 { min: 0 }

projectedSubscribers = baseSubscribers - priceSensitivity * monthlyPrice
monthlyRevenue: money(USD) = monthlyPrice * projectedSubscribers
monthlyProfit: money(USD) = (monthlyPrice - unitServicingCost) * projectedSubscribers - fixedInfraCost

goal maximize(monthlyProfit)
view form(monthlyPrice, baseSubscribers, priceSensitivity, unitServicingCost, fixedInfraCost) -> projectedSubscribers, monthlyRevenue, monthlyProfit
`,
    rows: '{}',
    checks: `projectedSubscribers > 0
abs(monthlyProfit - 51224) < 0.01
`,
    watches: ['monthlyPrice', 'monthlyProfit'],
  },
  {
    id: 'opt1d-clinic-slot',
    title: 'Clinic Appointment Slot Length',
    blurb:
      'Choose the appointment slot duration that maximizes daily visit revenue net of schedule-overrun overtime penalties.',
    persona: 'healthcare',
    feature: '1d-opt',
    expectedProblemClass: '1d-opt',
    source: `variable slotMinutes: number = 30 in [10, 60]
input clinicHours: number = 8 { min: 4, max: 14 }
input visitRevenue: money(USD) = 140 { min: 20 }
input targetConsultMinutes: number = 22 { min: 10, max: 45 }
input overtimePenaltyRate: money(USD) = 35 { min: 0 }

dailyVisits = (clinicHours * 60) / slotMinutes
grossRevenue: money(USD) = dailyVisits * visitRevenue
overtimeCost: money(USD) = overtimePenaltyRate * dailyVisits * (targetConsultMinutes / slotMinutes) ** 2
netDailyContribution: money(USD) = grossRevenue - overtimeCost

goal maximize(netDailyContribution)
view form(slotMinutes, clinicHours, visitRevenue, targetConsultMinutes, overtimePenaltyRate) -> dailyVisits, grossRevenue, overtimeCost, netDailyContribution
`,
    rows: '{}',
    checks: `dailyVisits == 16
netDailyContribution > 1900
`,
    watches: ['slotMinutes', 'netDailyContribution'],
  },
  {
    id: 'opt1d-batch-size',
    title: 'RPC Pipeline Batch Size',
    blurb:
      'Minimize effective per-item latency by trading off amortized RPC overhead against quadratic queueing delay.',
    persona: 'engineering',
    feature: '1d-opt',
    expectedProblemClass: '1d-opt',
    source: `variable batchSize: number = 128 in [4, 512]
input fixedOverheadMs: number = 48 { min: 0.1 }
input serializeMsPerItem: number = 0.15 { min: 0 }
input queueCoeffMs: number = 0.0004 { min: 0.0001 }

overheadPerItemMs = fixedOverheadMs / batchSize
queueLatencyMs = queueCoeffMs * batchSize ** 2
effectiveLatencyMs = overheadPerItemMs + serializeMsPerItem + queueLatencyMs

goal minimize(effectiveLatencyMs)
view form(batchSize, fixedOverheadMs, serializeMsPerItem, queueCoeffMs) -> overheadPerItemMs, queueLatencyMs, effectiveLatencyMs
`,
    rows: '{}',
    checks: `effectiveLatencyMs > 0
abs(effectiveLatencyMs - 7.0786) < 0.001
`,
    watches: ['batchSize', 'effectiveLatencyMs'],
  },
];
