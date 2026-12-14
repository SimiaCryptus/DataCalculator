import { rows, type Example } from './types';

export const CORE_EXAMPLES: Example[] = [
  {
    id: 'core-finance-cashflow',
    title: 'Quarterly Cash Flow & Budget Rollup',
    blurb:
      'Department budget rollup using reverse relations and overridable reserves, paired with an ordered cash ledger tracking running balances.',
    persona: 'finance',
    feature: 'core',
    source: `input openingCash: money(USD) = 250000 { min: 0 }
input reserveRate: percent    = 10%    { min: 0%, max: 50% }

sheet Departments {
  key id: string
  name: string { required }
  cap: money(USD) { min: 0 }
  items = Expenses[dept == this]
  spend: money(USD)   = SUM(items.amount)
  reserve: money(USD) = spend * reserveRate { overridable }
  total: money(USD)   = spend + reserve
  constraint total <= cap
}

sheet Expenses {
  dept: ref Departments
  category: enum("payroll", "cloud", "marketing", "travel")
  amount: money(USD) { min: 0 }
}

sheet CashLedger ordered by month {
  month: integer { min: 1, max: 12 }
  inflow: money(USD)
  outflow: money(USD)
  endingCash: money(USD) = (prev?.endingCash ?? openingCash) + inflow - outflow
  constraint endingCash >= 0
}

totalBudget: money(USD) = SUM(Departments.total)
minCash: money(USD)     = MIN(CashLedger.endingCash)

view form(openingCash, reserveRate) -> totalBudget, minCash
view value(totalBudget)
view table(Departments: id, name, spend, reserve, total, cap)
view table(CashLedger)
`,
    rows: rows({
      Departments: [
        { id: 'ENG', name: 'Engineering', cap: 150000 },
        { id: 'GTM', name: 'Go-To-Market', cap: 90000 },
      ],
      Expenses: [
        { dept: 'ENG', category: 'payroll', amount: 95000 },
        { dept: 'ENG', category: 'cloud', amount: 25000 },
        { dept: 'GTM', category: 'marketing', amount: 60000 },
        { dept: 'GTM', category: 'travel', amount: 12000 },
      ],
      CashLedger: [
        { month: 2, inflow: 115000, outflow: 110000 },
        { month: 1, inflow: 90000, outflow: 105000 },
        { month: 3, inflow: 140000, outflow: 112000 },
      ],
    }),
    checks: `COUNT(Departments) == 2
abs(totalBudget - 211200) < 0.01
minCash >= 200000
`,
    watches: ['SUM(Departments.reserve)', 'FIRST(CashLedger).endingCash'],
  },
  {
    id: 'core-operations-bom',
    title: 'Bill of Materials & Reorder Tracker',
    blurb:
      'Relational BOM linking assemblies to parts with reverse usage lookups, overridable safety stock, and automatic reorder cost rollups.',
    persona: 'operations',
    feature: 'core',
    source: `input safetyFactor: percent = 20% { min: 0%, max: 100% }

sheet Parts {
  key sku: string
  name: string { required }
  unitCost: money(USD) { min: 0 }
  onHand: integer { min: 0 }
  demand: integer       = SUM(BomLines[part == this].requiredQty)
  safetyStock: integer  = ceil(demand * safetyFactor) { overridable }
  shortfall: integer    = IF(demand + safetyStock > onHand, demand + safetyStock - onHand, 0)
  reorderCost: money(USD) = shortfall * unitCost
}

sheet Assemblies {
  key id: string
  name: string { required }
  buildQty: integer { min: 0 }
  lines = BomLines[assembly == this]
  unitBomCost: money(USD) = SUM(lines.lineUnitCost)
  buildCost: money(USD)   = unitBomCost * buildQty
}

sheet BomLines {
  assembly: ref Assemblies
  part: ref Parts
  qtyPerUnit: integer { min: 1 }
  lineUnitCost: money(USD) = qtyPerUnit * part.unitCost
  requiredQty: integer     = qtyPerUnit * assembly.buildQty
}

totalBuildCost: money(USD)   = SUM(Assemblies.buildCost)
totalReorderCost: money(USD) = SUM(Parts.reorderCost)
constraint totalReorderCost >= 0

view form(safetyFactor) -> totalBuildCost, totalReorderCost
view value(totalReorderCost)
view table(Parts: sku, name, onHand, demand, safetyStock, shortfall, reorderCost)
view table(Assemblies: id, name, buildQty, unitBomCost, buildCost)
`,
    rows: rows({
      Parts: [
        { sku: 'MTR-1', name: 'Brushless Motor', unitCost: 42, onHand: 30 },
        { sku: 'CTL-2', name: 'Controller PCB', unitCost: 28, onHand: 50 },
        { sku: 'FRM-3', name: 'Aluminum Frame', unitCost: 19, onHand: 20 },
      ],
      Assemblies: [
        { id: 'DRN-A', name: 'Quad Drone', buildQty: 10 },
        { id: 'RVR-B', name: 'Field Rover', buildQty: 5 },
      ],
      BomLines: [
        { assembly: 'DRN-A', part: 'MTR-1', qtyPerUnit: 4 },
        { assembly: 'DRN-A', part: 'CTL-2', qtyPerUnit: 1 },
        { assembly: 'DRN-A', part: 'FRM-3', qtyPerUnit: 1 },
        { assembly: 'RVR-B', part: 'MTR-1', qtyPerUnit: 2 },
        { assembly: 'RVR-B', part: 'CTL-2', qtyPerUnit: 1 },
      ],
    }),
    checks: `LOOKUP(Parts, "MTR-1").demand == 50
totalBuildCost > 0
totalReorderCost > 0
`,
    watches: ['SUM(Parts.shortfall)', 'COUNT(Parts[shortfall > 0])'],
  },
  {
    id: 'core-product-saas-mrr',
    title: 'SaaS Cohort Retention & MRR',
    blurb:
      'Ordered monthly cohorts using prev for compounding retention, linked to subscription tiers with overridable expansion multipliers.',
    persona: 'product',
    feature: 'core',
    source: `input churnRate: percent     = 4% { min: 0%, max: 50% }
input expansionRate: percent = 2% { min: 0%, max: 30% }

sheet Plans {
  key id: string
  tier: enum("starter", "pro", "enterprise")
  monthlyPrice: money(USD) { min: 0 }
  cohorts = Cohorts[plan == this]
  planMrr: money(USD) = SUM(cohorts.mrr)
}

sheet Cohorts ordered by month {
  month: integer { min: 1 }
  plan: ref Plans
  newCustomers: integer { min: 0 }
  activeCustomers: number = round((prev?.activeCustomers ?? 0) * (1 - churnRate) + newCustomers, 1)
  netMultiplier: number   = 1 + expansionRate { overridable }
  mrr: money(USD)         = activeCustomers * plan.monthlyPrice * netMultiplier
}

totalMrr: money(USD) = SUM(Plans.planMrr)
arr: money(USD)      = totalMrr * 12
constraint totalMrr > 0

view form(churnRate, expansionRate) -> totalMrr, arr
view value(arr)
view table(Plans: id, tier, monthlyPrice, planMrr)
view table(Cohorts: month, plan, newCustomers, activeCustomers, mrr)
`,
    rows: rows({
      Plans: [
        { id: 'STR', tier: 'starter', monthlyPrice: 29 },
        { id: 'PRO', tier: 'pro', monthlyPrice: 99 },
        { id: 'ENT', tier: 'enterprise', monthlyPrice: 399 },
      ],
      Cohorts: [
        { month: 1, plan: 'STR', newCustomers: 40 },
        { month: 2, plan: 'PRO', newCustomers: 18 },
        { month: 3, plan: 'PRO', newCustomers: 22 },
        { month: 4, plan: 'ENT', newCustomers: 6 },
      ],
    }),
    checks: `COUNT(Plans) == 3
FIRST(Cohorts).activeCustomers == 40
arr == totalMrr * 12
`,
    watches: ['MAX(Cohorts.activeCustomers)', 'AVG(Cohorts.mrr)'],
  },
  {
    id: 'core-healthcare-ward-staffing',
    title: 'Hospital Ward Staffing & Acuity',
    blurb:
      'Ward-to-nurse roster checking nurse-to-patient safety ratios via reverse relations, shift premiums, and overridable certification bonuses.',
    persona: 'healthcare',
    feature: 'core',
    source: `input baseShiftRate: money(USD) = 380 { min: 100 }
input nightPremium: percent     = 15% { min: 0%, max: 50% }

sheet Wards {
  key id: string
  name: string { required }
  patients: integer { min: 0 }
  maxPatientsPerNurse: number { min: 1 }
  staff = Nurses[ward == this]
  nurseCount: integer      = COUNT(staff)
  patientsPerNurse: number = try(patients / nurseCount, 999)
  constraint patientsPerNurse <= maxPatientsPerNurse
}

sheet Nurses {
  key id: string
  name: string { required }
  ward: ref Wards
  shift: enum("day", "night")
  certBonus: money(USD) = 0 { overridable }
  shiftPay: money(USD)  = baseShiftRate * IF(shift == "night", 1 + nightPremium, 1) + certBonus
}

totalPayroll: money(USD) = SUM(Nurses.shiftPay)
totalPatients: integer   = SUM(Wards.patients)

view form(baseShiftRate, nightPremium) -> totalPayroll, totalPatients
view value(totalPayroll)
view table(Wards: id, name, patients, nurseCount, patientsPerNurse, maxPatientsPerNurse)
view table(Nurses: id, name, ward, shift, certBonus, shiftPay)
`,
    rows: rows({
      Wards: [
        { id: 'ICU', name: 'Intensive Care', patients: 4, maxPatientsPerNurse: 2 },
        { id: 'MED', name: 'Med-Surg', patients: 12, maxPatientsPerNurse: 5 },
      ],
      Nurses: [
        { id: 'N1', name: 'Maya Chen', ward: 'ICU', shift: 'day', certBonus: 60 },
        { id: 'N2', name: 'Liam Patel', ward: 'ICU', shift: 'night', certBonus: 60 },
        { id: 'N3', name: 'Elena Ruiz', ward: 'MED', shift: 'day' },
        { id: 'N4', name: 'Noah Kim', ward: 'MED', shift: 'night' },
        { id: 'N5', name: 'Priya Nair', ward: 'MED', shift: 'day' },
      ],
    }),
    checks: `LOOKUP(Wards, "ICU").nurseCount == 2
LOOKUP(Wards, "MED").patientsPerNurse == 4
totalPayroll > 2000
`,
    watches: ['MAX(Wards.patientsPerNurse)', 'COUNT(Nurses[shift == "night"])'],
  },
  {
    id: 'core-engineering-cloud-capacity',
    title: 'Microservice Fleet & Cloud Cost',
    blurb:
      'Service-to-cluster capacity model with reverse vCPU utilization rollups, overridable replica counts, and ordered canary rollout stages.',
    persona: 'engineering',
    feature: 'core',
    source: `input vcpuHourly: money(USD) = 0.045 { min: 0 }
input hoursPerMonth: integer = 730   { min: 1, max: 744 }

sheet Clusters {
  key id: string
  region: enum("us-east", "eu-west", "ap-south")
  vcpuCap: number { min: 1 }
  services = Services[cluster == this]
  usedVcpu: number     = SUM(services.totalVcpu)
  utilization: percent = usedVcpu / vcpuCap
  constraint utilization <= 85%
}

sheet Services {
  key name: string
  cluster: ref Clusters
  vcpuPerPod: number { min: 0.25 }
  targetRps: integer { min: 0 }
  rpsPerPod: integer { min: 1 }
  replicas: integer        = ceil(targetRps / rpsPerPod) { overridable }
  totalVcpu: number        = replicas * vcpuPerPod
  monthlyCost: money(USD)  = totalVcpu * vcpuHourly * hoursPerMonth
}

sheet RolloutStages ordered by stage {
  stage: integer { min: 1 }
  label: string
  addedTraffic: percent
  cumulativeTraffic: percent = (prev?.cumulativeTraffic ?? 0%) + addedTraffic
  constraint cumulativeTraffic <= 100%
}

totalMonthlyCost: money(USD) = SUM(Services.monthlyCost)
peakUtilization: percent     = MAX(Clusters.utilization)

view form(vcpuHourly, hoursPerMonth) -> totalMonthlyCost, peakUtilization
view value(totalMonthlyCost)
view table(Clusters: id, region, usedVcpu, vcpuCap, utilization)
view table(Services: name, cluster, replicas, totalVcpu, monthlyCost)
view table(RolloutStages)
`,
    rows: rows({
      Clusters: [
        { id: 'prod-us', region: 'us-east', vcpuCap: 64 },
        { id: 'prod-eu', region: 'eu-west', vcpuCap: 32 },
      ],
      Services: [
        { name: 'api-gateway', cluster: 'prod-us', vcpuPerPod: 2, targetRps: 3200, rpsPerPod: 400 },
        { name: 'auth-svc', cluster: 'prod-us', vcpuPerPod: 1, targetRps: 1500, rpsPerPod: 500 },
        { name: 'billing-svc', cluster: 'prod-eu', vcpuPerPod: 2, targetRps: 900, rpsPerPod: 300 },
        { name: 'search-svc', cluster: 'prod-eu', vcpuPerPod: 4, targetRps: 1200, rpsPerPod: 400 },
      ],
      RolloutStages: [
        { stage: 1, label: 'Canary', addedTraffic: 0.05 },
        { stage: 2, label: 'Regional', addedTraffic: 0.25 },
        { stage: 3, label: 'General', addedTraffic: 0.7 },
      ],
    }),
    checks: `COUNT(Services) == 4
peakUtilization <= 0.85
MAX(RolloutStages.cumulativeTraffic) == 1
`,
    watches: ['SUM(Clusters.usedVcpu)', 'round(totalMonthlyCost, 2)'],
  },
];
