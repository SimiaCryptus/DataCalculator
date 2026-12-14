import { rows, type Example } from './types';

export const MILP_EXAMPLES: Example[] = [
  {
    id: 'milp-capital-budgeting',
    title: 'Capital Budgeting (Binary MILP)',
    blurb:
      'Select the optimal subset of capital projects within CapEx and headcount limits to maximize total NPV via Branch-and-Bound.',
    persona: 'finance',
    feature: 'milp',
    expectedProblemClass: 'milp',
    source: `input capexBudget: money(USD) = 1200000 { min: 0 }
input maxHeadcount: integer = 14 { min: 1 }

sheet Projects {
  key id: string
  name: string
  capex: money(USD) { min: 0 }
  npv: money(USD)
  headcount: integer { min: 0 }
  variable selected: boolean = false

  usedCapex: money(USD) = IF(selected, capex, 0)
  earnedNpv: money(USD) = IF(selected, npv, 0)
  usedHeadcount: integer = IF(selected, headcount, 0)
}

totalCapex: money(USD) = SUM(Projects.usedCapex)
totalNpv: money(USD) = SUM(Projects.earnedNpv)
totalHeadcount: integer = SUM(Projects.usedHeadcount)

constraint totalCapex <= capexBudget
constraint totalHeadcount <= maxHeadcount
goal maximize(totalNpv)

view form(capexBudget, maxHeadcount) -> totalNpv, totalCapex, totalHeadcount
view table(Projects: id, name, capex, npv, headcount, selected)
`,
    rows: rows({
      Projects: [
        { id: 'P1', name: 'Cloud Migration', capex: 450000, npv: 680000, headcount: 5, selected: false },
        { id: 'P2', name: 'ERP Upgrade', capex: 550000, npv: 790000, headcount: 6, selected: false },
        { id: 'P3', name: 'Warehouse Robotics', capex: 380000, npv: 590000, headcount: 4, selected: false },
        { id: 'P4', name: 'Pricing Analytics', capex: 220000, npv: 360000, headcount: 3, selected: false },
        { id: 'P5', name: 'Solar Microgrid', capex: 310000, npv: 460000, headcount: 2, selected: false },
        { id: 'P6', name: 'Billing Automation', capex: 180000, npv: 310000, headcount: 2, selected: false },
      ],
    }),
    checks: `totalCapex <= capexBudget
totalHeadcount <= maxHeadcount
`,
    watches: ['totalNpv', 'totalCapex'],
  },
  {
    id: 'milp-cargo-loading',
    title: 'Container Cargo Loading (Integer MILP)',
    blurb: 'Choose integer pallet counts per SKU to maximize shipment value within container weight and volume limits.',
    persona: 'operations',
    feature: 'milp',
    expectedProblemClass: 'milp',
    source: `input maxWeight: number = 18000 { min: 0 }
input maxVolume: number = 60 { min: 0 }

sheet Items {
  key sku: string
  name: string
  weightKg: number { min: 0 }
  volumeM3: number { min: 0 }
  value: money(USD) { min: 0 }
  maxPallets: integer { min: 0 }
  variable count: integer = 0 { min: 0, max: maxPallets }

  lineWeight = count * weightKg
  lineVolume = count * volumeM3
  lineValue: money(USD) = count * value
}

totalWeight = SUM(Items.lineWeight)
totalVolume = SUM(Items.lineVolume)
totalValue: money(USD) = SUM(Items.lineValue)

constraint totalWeight <= maxWeight
constraint totalVolume <= maxVolume
goal maximize(totalValue)

view form(maxWeight, maxVolume) -> totalValue, totalWeight, totalVolume
view table(Items: sku, name, weightKg, volumeM3, value, count, lineValue)
`,
    rows: rows({
      Items: [
        { sku: 'ELEC', name: 'Industrial Sensors', weightKg: 1800, volumeM3: 5, value: 14500, maxPallets: 5, count: 0 },
        { sku: 'PUMP', name: 'Hydraulic Pumps', weightKg: 2600, volumeM3: 6, value: 19200, maxPallets: 4, count: 0 },
        { sku: 'SOLR', name: 'Solar Inverters', weightKg: 1400, volumeM3: 7, value: 12800, maxPallets: 6, count: 0 },
        { sku: 'BATT', name: 'Lithium Modules', weightKg: 3200, volumeM3: 4, value: 22500, maxPallets: 4, count: 0 },
        { sku: 'VALV', name: 'Control Valves', weightKg: 950, volumeM3: 3, value: 7900, maxPallets: 6, count: 0 },
      ],
    }),
    checks: `totalWeight <= maxWeight
totalVolume <= maxVolume
`,
    watches: ['totalValue', 'totalWeight'],
  },
  {
    id: 'milp-sprint-roadmap',
    title: 'Sprint Feature Selection (Binary MILP)',
    blurb: 'Pick binary roadmap features to maximize user impact within sprint engineering points and QA hour budgets.',
    persona: 'product',
    feature: 'milp',
    expectedProblemClass: 'milp',
    source: `input sprintCapacity: integer = 34 { min: 1 }
input qaBudget: integer = 40 { min: 1 }

sheet Features {
  key id: string
  feature: string
  points: integer { min: 1 }
  qaHours: integer { min: 0 }
  impact: number { min: 0 }
  variable ship: boolean = false

  usedPoints: integer = IF(ship, points, 0)
  usedQa: integer = IF(ship, qaHours, 0)
  earnedImpact = IF(ship, impact, 0)
}

totalPoints: integer = SUM(Features.usedPoints)
totalQaHours: integer = SUM(Features.usedQa)
totalImpact = SUM(Features.earnedImpact)

constraint totalPoints <= sprintCapacity
constraint totalQaHours <= qaBudget
goal maximize(totalImpact)

view form(sprintCapacity, qaBudget) -> totalImpact, totalPoints, totalQaHours
view table(Features: id, feature, points, qaHours, impact, ship)
`,
    rows: rows({
      Features: [
        { id: 'F1', feature: 'SSO & SAML Login', points: 13, qaHours: 14, impact: 92, ship: false },
        { id: 'F2', feature: 'Bulk CSV Export', points: 8, qaHours: 10, impact: 64, ship: false },
        { id: 'F3', feature: 'Webhook Retries', points: 5, qaHours: 8, impact: 48, ship: false },
        { id: 'F4', feature: 'Usage Alerts', points: 8, qaHours: 9, impact: 61, ship: false },
        { id: 'F5', feature: 'Audit Log Search', points: 10, qaHours: 12, impact: 78, ship: false },
        { id: 'F6', feature: 'Dark Mode Polish', points: 5, qaHours: 6, impact: 35, ship: false },
      ],
    }),
    checks: `totalPoints <= sprintCapacity
totalQaHours <= qaBudget
`,
    watches: ['totalImpact', 'totalPoints'],
  },
  {
    id: 'milp-shift-staffing',
    title: 'Clinic Shift Staffing (Integer MILP)',
    blurb:
      'Determine integer clinician headcount across overlapping shifts to minimize daily payroll while meeting coverage targets.',
    persona: 'healthcare',
    feature: 'milp',
    expectedProblemClass: 'milp',
    source: `input minMorning: integer = 8 { min: 1 }
input minMidday: integer = 11 { min: 1 }
input minEvening: integer = 9 { min: 1 }
input minNight: integer = 5 { min: 1 }

sheet Shifts {
  key id: string
  hours: string
  shiftCost: money(USD) { min: 0 }
  covMorning: integer { min: 0, max: 1 }
  covMidday: integer { min: 0, max: 1 }
  covEvening: integer { min: 0, max: 1 }
  covNight: integer { min: 0, max: 1 }
  maxStaff: integer { min: 1 }
  variable staff: integer = 4 { min: 1, max: maxStaff }

  payroll: money(USD) = staff * shiftCost
  morningStaff = staff * covMorning
  middayStaff = staff * covMidday
  eveningStaff = staff * covEvening
  nightStaff = staff * covNight
}

morningCov = SUM(Shifts.morningStaff)
middayCov = SUM(Shifts.middayStaff)
eveningCov = SUM(Shifts.eveningStaff)
nightCov = SUM(Shifts.nightStaff)
totalStaff = SUM(Shifts.staff)
totalPayroll: money(USD) = SUM(Shifts.payroll)

constraint morningCov >= minMorning
constraint middayCov >= minMidday
constraint eveningCov >= minEvening
constraint nightCov >= minNight
goal minimize(totalPayroll)

view form(minMorning, minMidday, minEvening, minNight) -> totalPayroll, totalStaff
view table(Shifts: id, hours, shiftCost, staff, payroll)
`,
    rows: rows({
      Shifts: [
        {
          id: 'S1',
          hours: 'Morning (06-14)',
          shiftCost: 340,
          covMorning: 1,
          covMidday: 1,
          covEvening: 0,
          covNight: 0,
          maxStaff: 10,
          staff: 4,
        },
        {
          id: 'S2',
          hours: 'Midday (12-20)',
          shiftCost: 360,
          covMorning: 0,
          covMidday: 1,
          covEvening: 1,
          covNight: 0,
          maxStaff: 10,
          staff: 4,
        },
        {
          id: 'S3',
          hours: 'Evening (18-02)',
          shiftCost: 410,
          covMorning: 0,
          covMidday: 0,
          covEvening: 1,
          covNight: 1,
          maxStaff: 10,
          staff: 4,
        },
        {
          id: 'S4',
          hours: 'Night (00-08)',
          shiftCost: 450,
          covMorning: 1,
          covMidday: 0,
          covEvening: 0,
          covNight: 1,
          maxStaff: 8,
          staff: 4,
        },
        {
          id: 'S5',
          hours: 'Float Peak (08-18)',
          shiftCost: 520,
          covMorning: 1,
          covMidday: 1,
          covEvening: 1,
          covNight: 0,
          maxStaff: 6,
          staff: 4,
        },
      ],
    }),
    checks: `morningCov >= minMorning && middayCov >= minMidday
eveningCov >= minEvening && nightCov >= minNight
`,
    watches: ['totalPayroll', 'totalStaff'],
  },
  {
    id: 'milp-instance-provisioning',
    title: 'Microservice Instance Provisioning (Integer MILP)',
    blurb:
      'Choose integer instance counts across compute tiers to minimize monthly cloud spend while meeting CPU, RAM, and redundancy targets.',
    persona: 'engineering',
    feature: 'milp',
    expectedProblemClass: 'milp',
    source: `input minCpu: integer = 36 { min: 1 }
input minRamGb: integer = 128 { min: 1 }
input minNodes: integer = 4 { min: 1 }

sheet Tiers {
  key tier: string
  vcpu: integer { min: 1 }
  ramGb: integer { min: 1 }
  monthlyCost: money(USD) { min: 0 }
  maxInstances: integer { min: 1 }
  variable instances: integer = 2 { min: 0, max: maxInstances }

  tierCpu = instances * vcpu
  tierRam = instances * ramGb
  tierCost: money(USD) = instances * monthlyCost
}

totalCpu = SUM(Tiers.tierCpu)
totalRamGb = SUM(Tiers.tierRam)
totalNodes = SUM(Tiers.instances)
monthlyBill: money(USD) = SUM(Tiers.tierCost)

constraint totalCpu >= minCpu
constraint totalRamGb >= minRamGb
constraint totalNodes >= minNodes
goal minimize(monthlyBill)

view form(minCpu, minRamGb, minNodes) -> monthlyBill, totalCpu, totalRamGb, totalNodes
view table(Tiers: tier, vcpu, ramGb, monthlyCost, instances, tierCost)
`,
    rows: rows({
      Tiers: [
        { tier: 'c7g.xlarge', vcpu: 4, ramGb: 8, monthlyCost: 105, maxInstances: 10, instances: 2 },
        { tier: 'm7g.2xlarge', vcpu: 8, ramGb: 32, monthlyCost: 240, maxInstances: 8, instances: 2 },
        { tier: 'r7g.2xlarge', vcpu: 8, ramGb: 64, monthlyCost: 310, maxInstances: 6, instances: 1 },
        { tier: 'c7g.4xlarge', vcpu: 16, ramGb: 32, monthlyCost: 395, maxInstances: 6, instances: 1 },
      ],
    }),
    checks: `totalCpu >= minCpu && totalRamGb >= minRamGb
totalNodes >= minNodes
`,
    watches: ['monthlyBill', 'totalCpu'],
  },
];
