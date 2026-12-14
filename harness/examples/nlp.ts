import { rows, type Example } from './types';

export const NLP_EXAMPLES: Example[] = [
  {
    id: 'nlp-portfolio',
    title: 'Mean-Variance Portfolio',
    blurb:
      'Maximize risk-adjusted portfolio utility across asset classes summing to 100% using smooth quadratic variance penalties.',
    persona: 'finance',
    feature: 'nlp-smooth',
    expectedProblemClass: 'nlp-smooth',
    source: `input riskAversion: number = 2.5 { min: 0.2, max: 20 }

sheet Assets {
  key ticker: string
  expectedReturn: percent
  volatility: percent
  maxWeight: percent = 60%
  variable weight: percent = 25% { min: 0%, max: maxWeight }
  weightedReturn: percent = weight * expectedReturn
  varianceContrib = (weight * volatility) ** 2
}

portfolioReturn: percent = SUM(Assets.weightedReturn)
portfolioVariance = SUM(Assets.varianceContrib)
utility = portfolioReturn - riskAversion * portfolioVariance

constraint SUM(Assets.weight) == 1
goal maximize(utility)

view form(riskAversion) -> portfolioReturn, portfolioVariance, utility
view table(Assets: ticker, expectedReturn, volatility, maxWeight, weight, weightedReturn)
`,
    rows: rows({
      Assets: [
        { ticker: 'VTI', expectedReturn: 0.095, volatility: 0.16, maxWeight: 0.6, weight: 0.25 },
        { ticker: 'VXUS', expectedReturn: 0.08, volatility: 0.18, maxWeight: 0.5, weight: 0.25 },
        { ticker: 'BND', expectedReturn: 0.042, volatility: 0.055, maxWeight: 0.6, weight: 0.25 },
        { ticker: 'GLD', expectedReturn: 0.06, volatility: 0.13, maxWeight: 0.4, weight: 0.25 },
      ],
    }),
    checks: `SUM(Assets.weight) == 1
portfolioReturn > 0
`,
    watches: ['portfolioReturn', 'utility'],
  },
  {
    id: 'nlp-plant-dispatch',
    title: 'Multi-Plant Quadratic Dispatch',
    blurb:
      'Minimize convex quadratic production costs across manufacturing plants while exactly meeting regional demand.',
    persona: 'operations',
    feature: 'nlp-smooth',
    expectedProblemClass: 'nlp-smooth',
    source: `input demand: number = 24 { min: 5, max: 40 }

sheet Plants {
  key id: string
  fixedCost: number { min: 0 }
  linearCost: number { min: 0 }
  quadCost: number { min: 0 }
  capacity: number { min: 1 }
  variable output: number = 6 { min: 1, max: capacity }
  plantCost = fixedCost + linearCost * output + quadCost * (output ** 2)
}

totalOutput = SUM(Plants.output)
totalCost = SUM(Plants.plantCost)

constraint totalOutput == demand
goal minimize(totalCost)

view form(demand) -> totalOutput, totalCost
view table(Plants: id, linearCost, quadCost, capacity, output, plantCost)
`,
    rows: rows({
      Plants: [
        { id: 'Detroit', fixedCost: 20, linearCost: 8, quadCost: 0.9, capacity: 10, output: 6 },
        { id: 'Austin', fixedCost: 25, linearCost: 6, quadCost: 0.7, capacity: 12, output: 6 },
        { id: 'Monterrey', fixedCost: 15, linearCost: 10, quadCost: 0.5, capacity: 10, output: 6 },
        { id: 'Columbus', fixedCost: 18, linearCost: 7, quadCost: 1.1, capacity: 10, output: 6 },
      ],
    }),
    checks: `totalOutput == demand
totalCost > 0
`,
    watches: ['totalCost', 'AVG(Plants.plantCost)'],
  },
  {
    id: 'nlp-marketing-mix',
    title: 'Diminishing-Returns Ad Budget',
    blurb:
      'Split a fixed marketing budget across acquisition channels with logarithmic diminishing returns to maximize conversions.',
    persona: 'product',
    feature: 'nlp-smooth',
    expectedProblemClass: 'nlp-smooth',
    source: `input budget: number = 100 { min: 20, max: 200 }

sheet Channels {
  key channel: string
  efficiency: number { min: 0 }
  scale: number { min: 0.5 }
  minSpend: number { min: 1 }
  maxSpend: number { min: 5 }
  variable spend: number = 25 { min: minSpend, max: maxSpend }
  conversions = efficiency * ln(1 + spend / scale)
}

totalSpend = SUM(Channels.spend)
totalConversions = SUM(Channels.conversions)

constraint totalSpend <= budget
goal maximize(totalConversions)

view form(budget) -> totalSpend, totalConversions
view table(Channels: channel, efficiency, scale, spend, conversions)
`,
    rows: rows({
      Channels: [
        { channel: 'Search', efficiency: 420, scale: 12, minSpend: 5, maxSpend: 60, spend: 25 },
        { channel: 'Paid Social', efficiency: 360, scale: 18, minSpend: 5, maxSpend: 60, spend: 25 },
        { channel: 'Content', efficiency: 290, scale: 10, minSpend: 5, maxSpend: 50, spend: 25 },
        { channel: 'Partnerships', efficiency: 240, scale: 8, minSpend: 5, maxSpend: 45, spend: 25 },
      ],
    }),
    checks: `totalSpend <= budget
totalConversions > 0
`,
    watches: ['totalConversions', 'totalSpend'],
  },
  {
    id: 'nlp-clinic-staffing',
    title: 'Multi-Clinic Staffing Allocation',
    blurb:
      'Allocate clinicians across outpatient clinics to minimize quadratic patient wait-time penalties within a staffing budget.',
    persona: 'healthcare',
    feature: 'nlp-smooth',
    expectedProblemClass: 'nlp-smooth',
    source: `input staffBudget: number = 32 { min: 12, max: 60 }

sheet Clinics {
  key clinic: string
  hourlyDemand: number { min: 1 }
  acuityWeight: number { min: 0.5 }
  costPerStaff: number { min: 0.5 }
  minStaff: number { min: 1 }
  maxStaff: number { min: 2 }
  variable staff: number = 6 { min: minStaff, max: maxStaff }
  waitPenalty = acuityWeight * ((hourlyDemand / staff) ** 2)
  staffCost = staff * costPerStaff
}

totalStaffCost = SUM(Clinics.staffCost)
totalWaitPenalty = SUM(Clinics.waitPenalty)

constraint totalStaffCost <= staffBudget
goal minimize(totalWaitPenalty)

view form(staffBudget) -> totalStaffCost, totalWaitPenalty
view table(Clinics: clinic, hourlyDemand, acuityWeight, costPerStaff, staff, waitPenalty)
`,
    rows: rows({
      Clinics: [
        {
          clinic: 'Urgent Care',
          hourlyDemand: 48,
          acuityWeight: 1.6,
          costPerStaff: 1.3,
          minStaff: 3,
          maxStaff: 16,
          staff: 7,
        },
        {
          clinic: 'Primary Care',
          hourlyDemand: 36,
          acuityWeight: 1.0,
          costPerStaff: 1.0,
          minStaff: 2,
          maxStaff: 16,
          staff: 7,
        },
        {
          clinic: 'Pediatrics',
          hourlyDemand: 28,
          acuityWeight: 1.2,
          costPerStaff: 1.1,
          minStaff: 2,
          maxStaff: 14,
          staff: 6,
        },
        {
          clinic: 'Cardiology',
          hourlyDemand: 22,
          acuityWeight: 1.5,
          costPerStaff: 1.4,
          minStaff: 2,
          maxStaff: 12,
          staff: 6,
        },
      ],
    }),
    checks: `totalStaffCost <= staffBudget
totalWaitPenalty > 0
`,
    watches: ['totalWaitPenalty', 'totalStaffCost'],
  },
  {
    id: 'nlp-cache-ram',
    title: 'Distributed Cache RAM Allocation',
    blurb:
      'Partition cluster RAM across microservices where cache miss rate decays with sqrt(memGb) to minimize weighted read latency.',
    persona: 'engineering',
    feature: 'nlp-smooth',
    expectedProblemClass: 'nlp-smooth',
    source: `input totalRam: number = 64 { min: 16, max: 256 }

sheet Services {
  key service: string
  qpsShare: number { min: 0.01 }
  baseMiss: number { min: 0.05 }
  missPenaltyMs: number { min: 1 }
  hitLatencyMs: number { min: 0.1 }
  minGb: number { min: 1 }
  maxGb: number { min: 4 }
  variable memGb: number = 16 { min: minGb, max: maxGb }
  missRate = baseMiss / sqrt(memGb)
  avgLatencyMs = hitLatencyMs + missRate * missPenaltyMs
  weightedLatency = qpsShare * avgLatencyMs
}

allocatedRam = SUM(Services.memGb)
totalLatencyMs = SUM(Services.weightedLatency)

constraint allocatedRam <= totalRam
goal minimize(totalLatencyMs)

view form(totalRam) -> allocatedRam, totalLatencyMs
view table(Services: service, qpsShare, memGb, missRate, avgLatencyMs)
`,
    rows: rows({
      Services: [
        {
          service: 'Catalog',
          qpsShare: 0.35,
          baseMiss: 0.55,
          missPenaltyMs: 45,
          hitLatencyMs: 1.2,
          minGb: 4,
          maxGb: 40,
          memGb: 16,
        },
        {
          service: 'Sessions',
          qpsShare: 0.3,
          baseMiss: 0.35,
          missPenaltyMs: 25,
          hitLatencyMs: 0.8,
          minGb: 2,
          maxGb: 32,
          memGb: 16,
        },
        {
          service: 'Search',
          qpsShare: 0.2,
          baseMiss: 0.7,
          missPenaltyMs: 60,
          hitLatencyMs: 1.5,
          minGb: 4,
          maxGb: 40,
          memGb: 16,
        },
        {
          service: 'Recommendations',
          qpsShare: 0.15,
          baseMiss: 0.8,
          missPenaltyMs: 50,
          hitLatencyMs: 1.8,
          minGb: 2,
          maxGb: 32,
          memGb: 16,
        },
      ],
    }),
    checks: `allocatedRam <= totalRam
totalLatencyMs > 0
`,
    watches: ['totalLatencyMs', 'allocatedRam'],
  },
];
