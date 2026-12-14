export * from './core/types';
export { lex } from './language/lexer';
export { parseExpr, type Expr } from './language/parser';
export { formatExpr } from './language/format';
export { parseSource, type Decl } from './syntax/statements';
export { printSource, valueLiteral } from './syntax/printer';
export {
  jsonToSource,
  type CanonicalJson,
  type CanonicalSheet,
  type CanonicalColumn,
  type CanonicalParam,
  type CanonicalGoal,
} from './syntax/json';
export { STDLIB, FUNCTIONS } from './stdlib';
export {
  load,
  Workbook,
  DEFAULT_LIMITS,
  type LoadOptions,
  type ChangeSet,
  type Limits,
  type WorkbookSchema,
  type SchemaParam,
  type SchemaSheet,
  type SchemaColumn,
} from './engine/workbook';
export {
  DEFAULT_SOLVER_LIMITS,
  analyzeProblem,
  createCpSatBackend,
  createHighsBackend,
  extractCpProblem,
  linearIrToCplexLp,
  type AnalyzedProblem,
  type BackendSolution,
  type ConstraintReport,
  type CpBinaryConstraint,
  type CpGlobalConstraint,
  type CpProblemIR,
  type CpSatLike,
  type CpSatSolutionLike,
  type DecisionVar,
  type ExprClass,
  type HighsLike,
  type HighsSolutionLike,
  type LinearConstraintIR,
  type LinearProblemIR,
  type ProblemClass,
  type SolveOptions,
  type SolveProgress,
  type SolveResult,
  type SolveStatus,
  type SolverBackend,
  type SolverLimits,
  type TrialGradResult,
  type TrialOracle,
  type TrialResult,
} from './solver';
export { coerce } from './engine/coerce';
export { formatValue } from './format';
export * from './view';
export { mountForm, mountDocument, type Mounted } from './dom/mount';
export { mount, renderView, renderTable, type MountOptions } from './dom/views';
export { isSafeAttr, setSafeAttr } from './dom/safe';
export {
  buildDiagnosticsReport,
  clearLogHistory,
  createLogger,
  detectInitialLevel,
  formatError,
  getLogHistory,
  getLogLevel,
  installGlobalErrorHandlers,
  isLogLevel,
  LOG_STORAGE_KEY,
  onLogEntry,
  redactString,
  setLogLevel,
  summarizeValue,
  type CreateLoggerOptions,
  type LogEntry,
  type Logger,
  type LogLevel,
} from './logger';
