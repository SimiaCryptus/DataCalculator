import { rows, type Example } from './types';

export const CP_EXAMPLES: Example[] = [
  {
    id: 'cp-audit-assignment',
    title: 'Audit Team Assignment (CP)',
    blurb:
      'Assign distinct senior auditors to client engagements using ref variables and ALLDIFFERENT to minimize total audit fees.',
    persona: 'finance',
    feature: 'cp',
    expectedProblemClass: 'cp',
    source: `sheet Auditors {
  key id: string
  specialty: string
  hourlyRate: money(USD)
}

sheet Engagements {
  key id: string
  client: string
  hours: integer
  variable auditor: ref Auditors
  fee: money(USD) = auditor.hourlyRate * hours
}

totalFees: money(USD) = SUM(Engagements.fee)
constraint ALLDIFFERENT(Engagements.auditor)
goal minimize(totalFees)

view value(totalFees)
view table(Engagements: id, client, hours, auditor, fee)
view table(Auditors)
`,
    rows: rows({
      Auditors: [
        { id: 'Priya', specialty: 'SOX', hourlyRate: 220 },
        { id: 'Marcus', specialty: 'Tax', hourlyRate: 185 },
        { id: 'Elena', specialty: 'M&A', hourlyRate: 250 },
        { id: 'Devon', specialty: 'Controls', hourlyRate: 160 },
      ],
      Engagements: [
        { id: 'E1', client: 'Northwind', hours: 40, auditor: 'Elena' },
        { id: 'E2', client: 'Contoso', hours: 28, auditor: 'Elena' },
        { id: 'E3', client: 'Fabrikam', hours: 18, auditor: 'Elena' },
        { id: 'E4', client: 'Tailspin', hours: 12, auditor: 'Elena' },
      ],
    }),
    checks: `COUNT(Engagements) == 4
totalFees > 0
`,
    watches: ['totalFees', 'ALLDIFFERENT(Engagements.auditor)'],
  },
  {
    id: 'cp-job-shop',
    title: 'Disjunctive Machine Scheduling (CP)',
    blurb:
      'Schedule non-overlapping CNC machine jobs with precedence constraints via NO_OVERLAP to minimize total makespan.',
    persona: 'operations',
    feature: 'cp',
    expectedProblemClass: 'cp',
    source: `sheet Jobs {
  key id: string
  operation: string
  duration: integer
  predecessor: ref Jobs?
  variable start: integer = 0 in [0, 12]
  end = start + duration
  constraint predecessor == null || start >= predecessor.end
}

makespan = MAX(Jobs.end)
constraint NO_OVERLAP(Jobs, start, duration)
goal minimize(makespan)

view value(makespan)
view table(Jobs: id, operation, duration, predecessor, start, end)
`,
    rows: rows({
      Jobs: [
        { id: 'Cut', operation: 'Laser Cut', duration: 3, predecessor: null, start: 0 },
        { id: 'Mill', operation: 'CNC Mill', duration: 4, predecessor: 'Cut', start: 0 },
        { id: 'Polish', operation: 'Deburr & Polish', duration: 2, predecessor: 'Mill', start: 0 },
        { id: 'Inspect', operation: 'QA Calibration', duration: 2, predecessor: null, start: 0 },
      ],
    }),
    checks: `COUNT(Jobs) == 4
SUM(Jobs.duration) == 11
`,
    watches: ['makespan', 'NO_OVERLAP(Jobs, start, duration)'],
  },
  {
    id: 'cp-launch-calendar',
    title: 'Feature Launch Calendar (CP)',
    blurb:
      'Schedule product feature launches within a 4-engineer capacity envelope using CUMULATIVE to minimize launch makespan.',
    persona: 'product',
    feature: 'cp',
    expectedProblemClass: 'cp',
    source: `sheet Launches {
  key id: string
  feature: string
  weeks: integer
  engineers: integer
  variable startWeek: integer = 0 in [0, 4]
  endWeek = startWeek + weeks
}

launchMakespan = MAX(Launches.endWeek)
constraint CUMULATIVE(Launches, startWeek, weeks, engineers, 4)
goal minimize(launchMakespan)

view value(launchMakespan)
view table(Launches: id, feature, weeks, engineers, startWeek, endWeek)
`,
    rows: rows({
      Launches: [
        { id: 'L1', feature: 'AI Search', weeks: 2, engineers: 3, startWeek: 0 },
        { id: 'L2', feature: 'Usage Billing', weeks: 2, engineers: 2, startWeek: 0 },
        { id: 'L3', feature: 'Enterprise SSO', weeks: 2, engineers: 2, startWeek: 0 },
        { id: 'L4', feature: 'Funnel Analytics', weeks: 2, engineers: 1, startWeek: 0 },
      ],
    }),
    checks: `COUNT(Launches) == 4
MAX(Launches.engineers) <= 4
`,
    watches: ['launchMakespan', 'CUMULATIVE(Launches, startWeek, weeks, engineers, 4)'],
  },
  {
    id: 'cp-nurse-rostering',
    title: 'Nurse Shift Rostering (CP)',
    blurb:
      'Assign distinct nurses to hospital ward shifts using ref variables and ALLDIFFERENT to minimize total shift payroll.',
    persona: 'healthcare',
    feature: 'cp',
    expectedProblemClass: 'cp',
    source: `sheet Nurses {
  key id: string
  role: string
  hourlyRate: money(USD)
}

sheet Shifts {
  key id: string
  ward: string
  hours: integer
  variable nurse: ref Nurses
  payroll: money(USD) = nurse.hourlyRate * hours
}

totalPayroll: money(USD) = SUM(Shifts.payroll)
constraint ALLDIFFERENT(Shifts.nurse)
goal minimize(totalPayroll)

view value(totalPayroll)
view table(Shifts: id, ward, hours, nurse, payroll)
view table(Nurses)
`,
    rows: rows({
      Nurses: [
        { id: 'Maya', role: 'Charge RN', hourlyRate: 64 },
        { id: 'Liam', role: 'Staff RN', hourlyRate: 48 },
        { id: 'Chloe', role: 'ICU RN', hourlyRate: 56 },
        { id: 'Omar', role: 'Float RN', hourlyRate: 42 },
      ],
      Shifts: [
        { id: 'S1', ward: 'ICU Night', hours: 12, nurse: 'Maya' },
        { id: 'S2', ward: 'ER Swing', hours: 10, nurse: 'Maya' },
        { id: 'S3', ward: 'Pediatrics Day', hours: 8, nurse: 'Maya' },
        { id: 'S4', ward: 'Triage Short', hours: 4, nurse: 'Maya' },
      ],
    }),
    checks: `COUNT(Shifts) == 4
SUM(Shifts.hours) == 34
`,
    watches: ['totalPayroll', 'ALLDIFFERENT(Shifts.nurse)'],
  },
  {
    id: 'cp-cicd-pipeline',
    title: 'CI/CD Pipeline Scheduling (CP)',
    blurb:
      'Schedule CI/CD build and test stages with DAG dependencies and a 3-runner pool via CUMULATIVE to minimize build makespan.',
    persona: 'engineering',
    feature: 'cp',
    expectedProblemClass: 'cp',
    source: `sheet Pipelines {
  key id: string
  stage: string
  minutes: integer
  runners: integer
  predecessor: ref Pipelines?
  variable startMin: integer = 0 in [0, 6]
  endMin = startMin + minutes
  constraint predecessor == null || startMin >= predecessor.endMin
}

buildMakespan = MAX(Pipelines.endMin)
constraint CUMULATIVE(Pipelines, startMin, minutes, runners, 3)
goal minimize(buildMakespan)

view value(buildMakespan)
view table(Pipelines: id, stage, minutes, runners, predecessor, startMin, endMin)
`,
    rows: rows({
      Pipelines: [
        { id: 'Build', stage: 'Compile App', minutes: 3, runners: 2, predecessor: null, startMin: 0 },
        { id: 'Lint', stage: 'Static Lint', minutes: 2, runners: 1, predecessor: null, startMin: 0 },
        { id: 'UnitTest', stage: 'Unit Suite', minutes: 3, runners: 2, predecessor: 'Build', startMin: 0 },
        { id: 'E2E', stage: 'Smoke E2E', minutes: 2, runners: 1, predecessor: 'Build', startMin: 0 },
      ],
    }),
    checks: `COUNT(Pipelines) == 4
MAX(Pipelines.runners) <= 3
`,
    watches: ['buildMakespan', 'CUMULATIVE(Pipelines, startMin, minutes, runners, 3)'],
  },
];
