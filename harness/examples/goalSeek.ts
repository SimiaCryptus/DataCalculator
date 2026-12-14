import { type Example } from './types';

export const GOAL_SEEK_EXAMPLES: Example[] = [
  {
    id: 'root-mortgage-affordability',
    title: 'Mortgage Affordability Goal Seek',
    blurb:
      'Solve for the maximum home purchase price that keeps total monthly housing costs (P&I, property tax, and insurance) at a $2,800 budget.',
    persona: 'finance',
    feature: '1d-root',
    expectedProblemClass: '1d-root',
    source: `variable homePrice: money(USD) = 400000 in [100000, 1500000]
input downPaymentPct: percent = 20% { min: 0%, max: 80% }
input annualRate: percent = 6.5% { min: 0%, max: 30% }
input years: integer = 30 { min: 1, max: 50 }
input propertyTaxRate: percent = 1.2% { min: 0%, max: 5% }
input monthlyInsurance: money(USD) = 180 { min: 0 }

loanPrincipal: money(USD) = homePrice * (1 - downPaymentPct)
monthlyPI: money(USD) = PMT(annualRate / 12, years * 12, -loanPrincipal)
monthlyTax: money(USD) = homePrice * propertyTaxRate / 12
totalMonthly: money(USD) = monthlyPI + monthlyTax + monthlyInsurance

goal target(totalMonthly, 2800)
view form(homePrice, downPaymentPct, annualRate, years, propertyTaxRate, monthlyInsurance) -> loanPrincipal, monthlyPI, totalMonthly
`,
    rows: '{}',
    checks: `totalMonthly > 0
loanPrincipal == homePrice * (1 - downPaymentPct)
`,
    watches: ['round(homePrice, 0)', 'round(totalMonthly, 2)'],
  },
  {
    id: 'root-batch-unit-cost',
    title: 'Production Batch Size for Target Unit Cost',
    blurb:
      'Find the manufacturing batch size needed to amortize machine setup costs down to a $28.00 fully-loaded unit cost.',
    persona: 'operations',
    feature: '1d-root',
    expectedProblemClass: '1d-root',
    source: `variable batchSize: number = 250 in [50, 5000]
input setupCost: money(USD) = 4200 { min: 0 }
input materialCost: money(USD) = 14.5 { min: 0 }
input laborCost: money(USD) = 8.25 { min: 0 }
input qaOverheadRate: percent = 6% { min: 0%, max: 50% }

amortizedSetup: money(USD) = setupCost / batchSize
baseUnitCost: money(USD) = amortizedSetup + materialCost + laborCost
unitCost: money(USD) = baseUnitCost * (1 + qaOverheadRate)

goal target(unitCost, 28)
view form(batchSize, setupCost, materialCost, laborCost, qaOverheadRate) -> amortizedSetup, unitCost
`,
    rows: '{}',
    checks: `unitCost > materialCost + laborCost
amortizedSetup > 0
`,
    watches: ['round(batchSize, 1)', 'round(unitCost, 2)'],
  },
  {
    id: 'root-saas-arr-conversion',
    title: 'SaaS Trial Conversion for $5M ARR',
    blurb:
      'Determine the trial-to-paid conversion rate required for a self-serve SaaS funnel to reach $5,000,000 in steady-state ARR.',
    persona: 'product',
    feature: '1d-root',
    expectedProblemClass: '1d-root',
    source: `variable trialToPaid: percent = 8% { min: 1%, max: 40% }
input monthlyVisitors: number = 45000 { min: 100 }
input visitorToTrial: percent = 4.5% { min: 0.1%, max: 50% }
input monthlyArpu: money(USD) = 79 { min: 1 }
input avgLifespanMonths: number = 18 { min: 1, max: 120 }

monthlyTrials = monthlyVisitors * visitorToTrial
newPaidMonthly = monthlyTrials * trialToPaid
steadyStateCustomers = newPaidMonthly * avgLifespanMonths
mrr: money(USD) = steadyStateCustomers * monthlyArpu
arr: money(USD) = mrr * 12

goal target(arr, 5000000)
view form(trialToPaid, monthlyVisitors, visitorToTrial, monthlyArpu, avgLifespanMonths) -> monthlyTrials, mrr, arr
`,
    rows: '{}',
    checks: `arr > 0
monthlyTrials == 2025
`,
    watches: ['round(trialToPaid * 100, 2)', 'round(arr, 0)'],
  },
  {
    id: 'root-infusion-flow-rate',
    title: 'IV Infusion Rate for Target Plasma Level',
    blurb:
      'Compute the continuous IV infusion flow rate (mL/hr) to reach a 18 mg/L therapeutic plasma concentration after 6 hours.',
    persona: 'healthcare',
    feature: '1d-root',
    expectedProblemClass: '1d-root',
    source: `variable flowRateMlHr: number = 25 in [5, 150]
input drugConcMgMl: number = 2.0 { min: 0.1, max: 20 }
input patientWeightKg: number = 72 { min: 20, max: 200 }
input clearanceMlHrKg: number = 45 { min: 5, max: 200 }
input eliminationRate: number = 0.22 { min: 0.05, max: 2 }
input infusionHours: number = 6 { min: 0.5, max: 48 }

doseRateMgHr = flowRateMlHr * drugConcMgMl
totalClearanceLHr = clearanceMlHrKg * patientWeightKg / 1000
steadyStateConcMgL = doseRateMgHr / totalClearanceLHr
plasmaConcMgL = steadyStateConcMgL * (1 - exp(-eliminationRate * infusionHours))

goal target(plasmaConcMgL, 18)
view form(flowRateMlHr, drugConcMgMl, patientWeightKg, clearanceMlHrKg, infusionHours) -> doseRateMgHr, steadyStateConcMgL, plasmaConcMgL
`,
    rows: '{}',
    checks: `plasmaConcMgL > 0
plasmaConcMgL < steadyStateConcMgL
`,
    watches: ['round(flowRateMlHr, 2)', 'round(plasmaConcMgL, 2)'],
  },
  {
    id: 'root-cache-latency-sizing',
    title: 'Cache Sizing for 25ms Latency Budget',
    blurb:
      'Size an in-memory cache cluster (GB) under a power-law miss curve to hit a 25 ms effective API latency target.',
    persona: 'engineering',
    feature: '1d-root',
    expectedProblemClass: '1d-root',
    source: `variable cacheSizeGb: number = 16 in [1, 256]
input halfHitSizeGb: number = 12 { min: 1, max: 200 }
input zipfExponent: number = 0.85 { min: 0.2, max: 2 }
input cacheHitLatencyMs: number = 4 { min: 0.5, max: 50 }
input dbMissLatencyMs: number = 95 { min: 5, max: 1000 }
input networkOverheadMs: number = 6 { min: 0, max: 100 }

missRate: percent = 1 / (1 + (cacheSizeGb / halfHitSizeGb) ** zipfExponent)
hitRate: percent = 1 - missRate
effectiveLatencyMs = networkOverheadMs + hitRate * cacheHitLatencyMs + missRate * dbMissLatencyMs

goal target(effectiveLatencyMs, 25)
view form(cacheSizeGb, halfHitSizeGb, zipfExponent, cacheHitLatencyMs, dbMissLatencyMs) -> hitRate, effectiveLatencyMs
`,
    rows: '{}',
    checks: `effectiveLatencyMs > networkOverheadMs + cacheHitLatencyMs
hitRate > 0
`,
    watches: ['round(cacheSizeGb, 1)', 'round(hitRate * 100, 1)'],
  },
];
