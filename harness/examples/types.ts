export type PersonaId = 'finance' | 'operations' | 'product' | 'healthcare' | 'engineering';

export type FeatureId = 'core' | '1d-root' | '1d-opt' | 'lp' | 'milp' | 'nlp-smooth' | 'cp' | 'sequencing' | 'blackbox';

export interface Doc {
  source: string;
  rows: string;
  checks: string;
}

export interface Example extends Doc {
  id: string;
  title: string;
  blurb: string;
  watches: string[];
  persona?: PersonaId;
  feature?: FeatureId;
  /** Expected solver ProblemClass for automated verification (omitted for non-solver core demos). */
  expectedProblemClass?: Exclude<FeatureId, 'core'>;
}

export const PERSONAS: Record<PersonaId, { label: string; description: string }> = {
  finance: {
    label: 'Financial Analyst (FP&A)',
    description: 'Loans, valuation, budgets, pricing, capital allocation, and portfolio modeling',
  },
  operations: {
    label: 'Operations & Supply Chain',
    description: 'Production mix, inventory, warehouse logistics, job-shop scheduling, and routing',
  },
  product: {
    label: 'Product & Growth Strategist',
    description: 'SaaS pricing, marketing mix, roadmap prioritization, launch scheduling, and funnels',
  },
  healthcare: {
    label: 'Healthcare & Workforce',
    description: 'Nurse rostering, clinic/OR scheduling, nutrition planning, and home-health routing',
  },
  engineering: {
    label: 'Engineering & Infrastructure',
    description: 'Cloud sizing, bin packing, CI/CD pipeline scheduling, latency tuning, and rollouts',
  },
};

export const FEATURES: Record<FeatureId, { label: string; solver?: string }> = {
  core: { label: 'Core Reactive & Relational' },
  '1d-root': { label: '1D Goal Seek (Brent Root)', solver: 'brent-root' },
  '1d-opt': { label: '1D Nonlinear Opt (Brent Min)', solver: 'brent-min' },
  lp: { label: 'Linear Programming (Simplex)', solver: 'simplex-2phase' },
  milp: { label: 'Mixed-Integer LP (Branch & Bound)', solver: 'bnb-simplex' },
  'nlp-smooth': { label: 'Smooth Constrained NLP (Dual AD + ALM)', solver: 'lbfgs-alm' },
  cp: { label: 'Constraint Programming (CP-FD)', solver: 'cp-fd' },
  sequencing: { label: 'Sequencing & Routing (2-opt / Or-opt)', solver: 'seq-2opt' },
  blackbox: { label: 'Black-Box & Mixed Opt (Halton / Pattern)', solver: 'blackbox-halton' },
};

export const rows = (o: unknown): string => `${JSON.stringify(o, null, 2)}\n`;
