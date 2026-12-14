import { rows, type Example } from './types';

export const LP_EXAMPLES: Example[] = [
  {
    id: 'lp-bond-ladder',
    title: 'Fixed-Income Bond Ladder',
    blurb:
      'Allocate capital across fixed-income asset classes to maximize expected return under portfolio duration, liquidity, and concentration caps.',
    persona: 'finance',
    feature: 'lp',
    expectedProblemClass: 'lp',
    source: `input totalCapital: money(USD) = 1000000 { min: 0 }
input maxAvgDuration: number = 4.5 { min: 0.5, max: 20 }
input minLiquidShare: percent = 20% { min: 0%, max: 100% }

sheet Assets {
  key id: string
  name: string
  annualYield: percent
  duration: number { min: 0 }
  isLiquid: number { min: 0, max: 1 }
  maxShare: percent { min: 0%, max: 100% }
  maxAlloc: money(USD) = totalCapital * maxShare
  variable allocation: money(USD) = 0 { min: 0, max: maxAlloc }
  expectedReturn: money(USD) = allocation * annualYield
  weightedDuration = allocation * duration
  liquidAmount: money(USD) = allocation * isLiquid
}

totalAllocated: money(USD) = SUM(Assets.allocation)
totalReturn: money(USD) = SUM(Assets.expectedReturn)
totalWeightedDuration = SUM(Assets.weightedDuration)
totalLiquid: money(USD) = SUM(Assets.liquidAmount)

constraint totalAllocated <= totalCapital
constraint totalWeightedDuration <= totalCapital * maxAvgDuration
constraint totalLiquid >= totalCapital * minLiquidShare

goal maximize(totalReturn)
`,
    rows: rows({
      Assets: [
        {
          id: 'TBILL',
          name: '3M Treasury Bill',
          annualYield: 0.048,
          duration: 0.25,
          isLiquid: 1,
          maxShare: 0.5,
          allocation: 0,
        },
        {
          id: 'TNOTE',
          name: '2Y Treasury Note',
          annualYield: 0.045,
          duration: 1.9,
          isLiquid: 1,
          maxShare: 0.5,
          allocation: 0,
        },
        {
          id: 'IGCORP',
          name: 'Inv-Grade Corporate',
          annualYield: 0.056,
          duration: 5.2,
          isLiquid: 0,
          maxShare: 0.45,
          allocation: 0,
        },
        {
          id: 'MUNI',
          name: '7Y Municipal Bond',
          annualYield: 0.052,
          duration: 6.1,
          isLiquid: 0,
          maxShare: 0.4,
          allocation: 0,
        },
        {
          id: 'HYBOND',
          name: 'High-Yield Corporate',
          annualYield: 0.072,
          duration: 7.8,
          isLiquid: 0,
          maxShare: 0.25,
          allocation: 0,
        },
      ],
    }),
    checks: `COUNT(Assets) == 5
totalCapital > 0
`,
    watches: ['totalReturn', 'totalWeightedDuration / totalCapital'],
  },
  {
    id: 'lp-production-mix',
    title: 'Multi-Product Manufacturing Mix',
    blurb:
      'Maximize factory profit across products sharing CNC, assembly, and raw-material capacity using a relational bill of materials.',
    persona: 'operations',
    feature: 'lp',
    expectedProblemClass: 'lp',
    source: `sheet Resources {
  key id: string
  capacity: number { min: 0 }
  used = SUM(Recipe[resource == this].totalRequired)
  constraint used <= capacity
}

sheet Products {
  key id: string
  margin: money(USD)
  minCommitment: number = 0 { min: 0 }
  maxDemand: number { min: 0 }
  variable units: number = 0 { min: minCommitment, max: maxDemand }
  profit: money(USD) = units * margin
}

sheet Recipe {
  product: ref Products
  resource: ref Resources
  perUnit: number { min: 0 }
  totalRequired = product.units * perUnit
}

totalProfit: money(USD) = SUM(Products.profit)
totalUnits = SUM(Products.units)

goal maximize(totalProfit)
`,
    rows: rows({
      Resources: [
        { id: 'CNC-Hours', capacity: 240 },
        { id: 'Assembly-Hours', capacity: 180 },
        { id: 'Aluminum-Kg', capacity: 500 },
      ],
      Products: [
        { id: 'Brackets', margin: 35, minCommitment: 10, maxDemand: 120, units: 0 },
        { id: 'Housings', margin: 85, minCommitment: 5, maxDemand: 80, units: 0 },
        { id: 'Actuators', margin: 140, minCommitment: 0, maxDemand: 50, units: 0 },
      ],
      Recipe: [
        { product: 'Brackets', resource: 'CNC-Hours', perUnit: 1.0 },
        { product: 'Brackets', resource: 'Assembly-Hours', perUnit: 0.5 },
        { product: 'Brackets', resource: 'Aluminum-Kg', perUnit: 2.0 },
        { product: 'Housings', resource: 'CNC-Hours', perUnit: 2.0 },
        { product: 'Housings', resource: 'Assembly-Hours', perUnit: 1.5 },
        { product: 'Housings', resource: 'Aluminum-Kg', perUnit: 5.0 },
        { product: 'Actuators', resource: 'CNC-Hours', perUnit: 3.5 },
        { product: 'Actuators', resource: 'Assembly-Hours', perUnit: 2.5 },
        { product: 'Actuators', resource: 'Aluminum-Kg', perUnit: 6.0 },
      ],
    }),
    checks: `COUNT(Products) == 3
COUNT(Resources) == 3
`,
    watches: ['totalProfit', 'totalUnits'],
  },
  {
    id: 'lp-marketing-spend',
    title: 'Marketing Channel Spend Allocation',
    blurb:
      'Allocate a quarterly acquisition budget across marketing channels to maximize expected qualified leads under channel caps and minimum brand investment.',
    persona: 'product',
    feature: 'lp',
    expectedProblemClass: 'lp',
    source: `input totalBudget: money(USD) = 120000 { min: 0 }
input minBrandSpend: money(USD) = 20000 { min: 0 }

sheet Channels {
  key id: string
  name: string
  leadsPerThousand: number { min: 0 }
  isBrand: number { min: 0, max: 1 }
  minSpend: money(USD) = 0 { min: 0 }
  maxSpend: money(USD) { min: 0 }
  variable spend: money(USD) = 0 { min: minSpend, max: maxSpend }
  expectedLeads = spend * (leadsPerThousand / 1000)
  brandSpend: money(USD) = spend * isBrand
}

totalSpend: money(USD) = SUM(Channels.spend)
totalLeads = SUM(Channels.expectedLeads)
totalBrandSpend: money(USD) = SUM(Channels.brandSpend)

constraint totalSpend <= totalBudget
constraint totalBrandSpend >= minBrandSpend

goal maximize(totalLeads)
`,
    rows: rows({
      Channels: [
        {
          id: 'SEM',
          name: 'Paid Search',
          leadsPerThousand: 18,
          isBrand: 0,
          minSpend: 10000,
          maxSpend: 45000,
          spend: 0,
        },
        {
          id: 'SOCIAL',
          name: 'Paid Social',
          leadsPerThousand: 14,
          isBrand: 0,
          minSpend: 5000,
          maxSpend: 40000,
          spend: 0,
        },
        {
          id: 'SEO',
          name: 'Content & SEO',
          leadsPerThousand: 16,
          isBrand: 1,
          minSpend: 10000,
          maxSpend: 30000,
          spend: 0,
        },
        {
          id: 'EVENTS',
          name: 'Events & Webinars',
          leadsPerThousand: 11,
          isBrand: 1,
          minSpend: 0,
          maxSpend: 35000,
          spend: 0,
        },
        {
          id: 'PARTNERS',
          name: 'Affiliate & Partners',
          leadsPerThousand: 15,
          isBrand: 0,
          minSpend: 0,
          maxSpend: 25000,
          spend: 0,
        },
      ],
    }),
    checks: `totalBudget > 0
COUNT(Channels) == 5
`,
    watches: ['totalLeads', 'totalSpend'],
  },
  {
    id: 'lp-hospital-diet',
    title: 'Hospital Nutrition Blending',
    blurb:
      'Minimize daily patient meal cost across food items while meeting minimum calorie, protein, and fiber targets under a sodium ceiling.',
    persona: 'healthcare',
    feature: 'lp',
    expectedProblemClass: 'lp',
    source: `input minCalories: number = 2000 { min: 0 }
input minProtein: number = 75 { min: 0 }
input minFiber: number = 28 { min: 0 }
input maxSodium: number = 2200 { min: 0 }

sheet Foods {
  key id: string
  name: string
  costPerServing: money(USD) { min: 0 }
  calories: number { min: 0 }
  proteinG: number { min: 0 }
  fiberG: number { min: 0 }
  sodiumMg: number { min: 0 }
  maxServings: number { min: 0 }
  variable servings: number = 0 { min: 0, max: maxServings }
  cost: money(USD) = servings * costPerServing
  calTotal = servings * calories
  proteinTotal = servings * proteinG
  fiberTotal = servings * fiberG
  sodiumTotal = servings * sodiumMg
}

totalCost: money(USD) = SUM(Foods.cost)
totalCalories = SUM(Foods.calTotal)
totalProtein = SUM(Foods.proteinTotal)
totalFiber = SUM(Foods.fiberTotal)
totalSodium = SUM(Foods.sodiumTotal)

constraint totalCalories >= minCalories
constraint totalProtein >= minProtein
constraint totalFiber >= minFiber
constraint totalSodium <= maxSodium

goal minimize(totalCost)
`,
    rows: rows({
      Foods: [
        {
          id: 'OATS',
          name: 'Rolled Oats',
          costPerServing: 0.45,
          calories: 300,
          proteinG: 10,
          fiberG: 8,
          sodiumMg: 5,
          maxServings: 4,
          servings: 0,
        },
        {
          id: 'CHICKEN',
          name: 'Grilled Chicken',
          costPerServing: 2.2,
          calories: 280,
          proteinG: 38,
          fiberG: 0,
          sodiumMg: 120,
          maxServings: 3,
          servings: 0,
        },
        {
          id: 'LENTILS',
          name: 'Cooked Lentils',
          costPerServing: 0.75,
          calories: 230,
          proteinG: 18,
          fiberG: 15,
          sodiumMg: 15,
          maxServings: 4,
          servings: 0,
        },
        {
          id: 'RICE',
          name: 'Brown Rice',
          costPerServing: 0.5,
          calories: 215,
          proteinG: 5,
          fiberG: 3.5,
          sodiumMg: 10,
          maxServings: 5,
          servings: 0,
        },
        {
          id: 'BROCCOLI',
          name: 'Steamed Broccoli',
          costPerServing: 0.9,
          calories: 55,
          proteinG: 4,
          fiberG: 5,
          sodiumMg: 40,
          maxServings: 4,
          servings: 0,
        },
        {
          id: 'YOGURT',
          name: 'Greek Yogurt',
          costPerServing: 1.35,
          calories: 150,
          proteinG: 17,
          fiberG: 0,
          sodiumMg: 65,
          maxServings: 3,
          servings: 0,
        },
      ],
    }),
    checks: `COUNT(Foods) == 6
minCalories > 0
`,
    watches: ['totalCost', 'totalProtein'],
  },
  {
    id: 'lp-cloud-routing',
    title: 'Multi-Region Cloud Workload Routing',
    blurb:
      'Route incoming requests across cloud regions to minimize hourly compute cost while satisfying total RPS demand, regional capacities, and an average latency cap.',
    persona: 'engineering',
    feature: 'lp',
    expectedProblemClass: 'lp',
    source: `input totalDemandRps: number = 12000 { min: 0 }
input maxAvgLatencyMs: number = 45 { min: 1 }

sheet Regions {
  key id: string
  name: string
  costPerKiloRps: money(USD) { min: 0 }
  latencyMs: number { min: 0 }
  minRps: number = 0 { min: 0 }
  capacityRps: number { min: 0 }
  variable routedRps: number = 0 { min: minRps, max: capacityRps }
  hourlyCost: money(USD) = routedRps * (costPerKiloRps / 1000)
  weightedLatency = routedRps * latencyMs
}

totalRoutedRps = SUM(Regions.routedRps)
totalHourlyCost: money(USD) = SUM(Regions.hourlyCost)
totalWeightedLatency = SUM(Regions.weightedLatency)

constraint totalRoutedRps >= totalDemandRps
constraint totalWeightedLatency <= totalDemandRps * maxAvgLatencyMs

goal minimize(totalHourlyCost)
`,
    rows: rows({
      Regions: [
        {
          id: 'us-east',
          name: 'US East',
          costPerKiloRps: 14.5,
          latencyMs: 28,
          minRps: 1000,
          capacityRps: 6000,
          routedRps: 0,
        },
        {
          id: 'us-west',
          name: 'US West',
          costPerKiloRps: 16.0,
          latencyMs: 42,
          minRps: 500,
          capacityRps: 5000,
          routedRps: 0,
        },
        {
          id: 'eu-west',
          name: 'EU West',
          costPerKiloRps: 17.5,
          latencyMs: 55,
          minRps: 500,
          capacityRps: 4500,
          routedRps: 0,
        },
        {
          id: 'ap-south',
          name: 'AP South',
          costPerKiloRps: 12.0,
          latencyMs: 85,
          minRps: 0,
          capacityRps: 4000,
          routedRps: 0,
        },
      ],
    }),
    checks: `COUNT(Regions) == 4
totalDemandRps > 0
`,
    watches: ['totalHourlyCost', 'totalRoutedRps'],
  },
];
