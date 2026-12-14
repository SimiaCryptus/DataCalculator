import { rows, type Example } from './types';

export const SEQUENCING_EXAMPLES: Example[] = [
  {
    id: 'seq-debt-payoff',
    title: 'Debt Payoff Sequencing',
    blurb:
      'Order debt accounts across payoff waves to minimize accrued carry interest plus servicing-desk switching penalties.',
    persona: 'finance',
    feature: 'sequencing',
    expectedProblemClass: 'sequencing',
    source: `sheet Accounts ordered by seq {
  key id: string
  balance: money(USD)
  apr: percent
  deskCode: integer
  variable seq: integer = 1 in [1, 6]
  carryCost: money(USD) = balance * apr * (seq / 12)
  switchPenalty: money(USD) = prev == null ? 0 : abs(deskCode - prev.deskCode) * 250
  waveCost: money(USD) = carryCost + switchPenalty
}

totalCost: money(USD) = SUM(Accounts.waveCost)
constraint ALLDIFFERENT(Accounts.seq)
goal minimize(totalCost)

view value(totalCost)
view table(Accounts: id, balance, apr, deskCode, seq, carryCost, switchPenalty)
`,
    rows: rows({
      Accounts: [
        { id: 'Auto-Note', balance: 18000, apr: 0.06, deskCode: 1, seq: 1 },
        { id: 'Vendor-Line', balance: 42000, apr: 0.19, deskCode: 3, seq: 2 },
        { id: 'Equip-Lease', balance: 24000, apr: 0.08, deskCode: 1, seq: 3 },
        { id: 'Bridge-Loan', balance: 55000, apr: 0.22, deskCode: 3, seq: 4 },
        { id: 'Corp-Card', balance: 31000, apr: 0.24, deskCode: 2, seq: 5 },
        { id: 'Revolver-B', balance: 28000, apr: 0.14, deskCode: 2, seq: 6 },
      ],
    }),
    checks: `ALLDIFFERENT(Accounts.seq)
totalCost > 0
`,
    watches: ['totalCost', 'SUM(Accounts.switchPenalty)'],
  },
  {
    id: 'seq-delivery-routing',
    title: 'Delivery Truck Stop Routing',
    blurb:
      'Sequence regional delivery stops using ALLDIFFERENT + ordered by + prev to minimize total Euclidean travel distance.',
    persona: 'operations',
    feature: 'sequencing',
    expectedProblemClass: 'sequencing',
    source: `sheet Stops ordered by seq {
  key id: string
  zone: string
  x: number
  y: number
  variable seq: integer = 1 in [1, 6]
  legDist = prev == null ? 0 : sqrt((x - prev.x) ** 2 + (y - prev.y) ** 2)
}

totalDist = SUM(Stops.legDist)
constraint ALLDIFFERENT(Stops.seq)
goal minimize(totalDist)

view value(totalDist)
view table(Stops: id, zone, x, y, seq, legDist)
`,
    rows: rows({
      Stops: [
        { id: 'Depot-W', zone: 'West', x: 0, y: 1, seq: 1 },
        { id: 'Harbor-E', zone: 'East', x: 14, y: 2, seq: 2 },
        { id: 'Midtown-N', zone: 'Central', x: 3, y: 4, seq: 3 },
        { id: 'Airport-SE', zone: 'East', x: 12, y: 0, seq: 4 },
        { id: 'Market-C', zone: 'Central', x: 6, y: 3, seq: 5 },
        { id: 'Rail-SW', zone: 'West', x: 1, y: 0, seq: 6 },
      ],
    }),
    checks: `ALLDIFFERENT(Stops.seq)
totalDist > 0
`,
    watches: ['totalDist', 'MAX(Stops.legDist)'],
  },
  {
    id: 'seq-onboarding-flow',
    title: 'Onboarding Rollout Sequencing',
    blurb:
      'Order product onboarding steps to minimize cognitive complexity jumps between consecutive screens and early user drop-off.',
    persona: 'product',
    feature: 'sequencing',
    expectedProblemClass: 'sequencing',
    source: `sheet Steps ordered by seq {
  key id: string
  complexity: integer
  variable seq: integer = 1 in [1, 6]
  transitionFriction = prev == null ? 0 : abs(complexity - prev.complexity) * 4
  earlyDropoff = (complexity - 1) * (7 - seq) * 2
  stepFriction = transitionFriction + earlyDropoff
}

totalFriction = SUM(Steps.stepFriction)
constraint ALLDIFFERENT(Steps.seq)
goal minimize(totalFriction)

view value(totalFriction)
view table(Steps: id, complexity, seq, transitionFriction, earlyDropoff, stepFriction)
`,
    rows: rows({
      Steps: [
        { id: 'SSO-Setup', complexity: 5, seq: 1 },
        { id: 'Profile-Name', complexity: 1, seq: 2 },
        { id: 'API-Webhooks', complexity: 4, seq: 3 },
        { id: 'Pick-Template', complexity: 2, seq: 4 },
        { id: 'Billing-Seats', complexity: 4, seq: 5 },
        { id: 'Invite-Team', complexity: 2, seq: 6 },
      ],
    }),
    checks: `ALLDIFFERENT(Steps.seq)
totalFriction > 0
`,
    watches: ['totalFriction', 'SUM(Steps.transitionFriction)'],
  },
  {
    id: 'seq-nurse-routing',
    title: 'Home-Health Nurse Visit Routing',
    blurb:
      'Sequence home-health patient visits across neighborhoods to minimize nurse driving distance between consecutive homes.',
    persona: 'healthcare',
    feature: 'sequencing',
    expectedProblemClass: 'sequencing',
    source: `sheet Patients ordered by seq {
  key id: string
  neighborhood: string
  x: number
  y: number
  visitMins: integer
  variable seq: integer = 1 in [1, 6]
  travelMiles = prev == null ? 0 : sqrt((x - prev.x) ** 2 + (y - prev.y) ** 2)
}

totalMiles = SUM(Patients.travelMiles)
totalShiftMins = SUM(Patients.visitMins) + totalMiles * 3
constraint ALLDIFFERENT(Patients.seq)
goal minimize(totalMiles)

view value(totalMiles)
view table(Patients: id, neighborhood, x, y, visitMins, seq, travelMiles)
`,
    rows: rows({
      Patients: [
        { id: 'PT-101', neighborhood: 'Oakridge', x: 1, y: 2, visitMins: 30, seq: 1 },
        { id: 'PT-102', neighborhood: 'Bayview', x: 11, y: 8, visitMins: 45, seq: 2 },
        { id: 'PT-103', neighborhood: 'Cedar-Park', x: 3, y: 1, visitMins: 25, seq: 3 },
        { id: 'PT-104', neighborhood: 'Eastside', x: 10, y: 6, visitMins: 35, seq: 4 },
        { id: 'PT-105', neighborhood: 'Hillcrest', x: 6, y: 5, visitMins: 40, seq: 5 },
        { id: 'PT-106', neighborhood: 'Riverside', x: 2, y: 4, visitMins: 30, seq: 6 },
      ],
    }),
    checks: `ALLDIFFERENT(Patients.seq)
totalMiles > 0
`,
    watches: ['totalMiles', 'totalShiftMins'],
  },
  {
    id: 'seq-service-migration',
    title: 'Zero-Downtime Service Migration',
    blurb:
      'Order batch migration jobs to minimize environment context-switch overhead and deferral cost for foundational services.',
    persona: 'engineering',
    feature: 'sequencing',
    expectedProblemClass: 'sequencing',
    source: `sheet Jobs ordered by seq {
  key id: string
  envCode: integer
  dependencyWeight: integer
  variable seq: integer = 1 in [1, 6]
  contextSwitchMins = prev == null ? 0 : abs(envCode - prev.envCode) * 12
  deferralCost = dependencyWeight * seq * 2
  jobCost = contextSwitchMins + deferralCost
}

totalMigrationCost = SUM(Jobs.jobCost)
constraint ALLDIFFERENT(Jobs.seq)
goal minimize(totalMigrationCost)

view value(totalMigrationCost)
view table(Jobs: id, envCode, dependencyWeight, seq, contextSwitchMins, deferralCost)
`,
    rows: rows({
      Jobs: [
        { id: 'Reporting-ETL', envCode: 3, dependencyWeight: 2, seq: 1 },
        { id: 'Auth-Tokens', envCode: 1, dependencyWeight: 9, seq: 2 },
        { id: 'Search-Index', envCode: 3, dependencyWeight: 3, seq: 3 },
        { id: 'Session-Store', envCode: 1, dependencyWeight: 8, seq: 4 },
        { id: 'Billing-Ledger', envCode: 2, dependencyWeight: 6, seq: 5 },
        { id: 'Webhook-Queue', envCode: 2, dependencyWeight: 4, seq: 6 },
      ],
    }),
    checks: `ALLDIFFERENT(Jobs.seq)
totalMigrationCost > 0
`,
    watches: ['totalMigrationCost', 'SUM(Jobs.contextSwitchMins)'],
  },
];
