// @break-glass/sdk: the browser-safe core. Import this from the site, the CLI and the scripts.
// Node-only helpers (stellar CLI identities, Wasm files) are in ./node/index.ts, never imported from here.
//
//   import { BreakGlass, explainOutcome } from "@break-glass/sdk";
//   const bg = new BreakGlass({ deployment });                 // deployments/testnet.json, parsed
//   const armed = await bg.arm(finder, { pool, payee, wasm }); // freeze first; keep armed.salt
//   const r = await bg.claimArmed(finder, { pool, payee, wasm, salt: armed.salt });
//   console.log(explainOutcome(r.outcome!));                    // "Paid 12.05 XLM for a 2.41% loss; ..."
export {
  BreakGlass,
  NULL_ACCOUNT,
  PinCheckError,
  ContractCallError,
  termsArg,
  runnerOp,
  xdrOf,
  contractDataKey,
  instanceKey,
  codeKey,
  balanceAfter,
  balanceKey,
  registryKey,
  accountKey,
  keyId,
  entryVal,
  withRetry,
  transientRpcError,
} from "./client.js";
export type { BreakGlassOptions, TxResult, SendOptions, Prepared, ClaimInput, ClaimOptions, ClaimResult, SealedRun, HealthState, HealthReport, Resources, TermsInput } from "./client.js";
export {
  CODE,
  LOSS_BASE,
  MAX_BPS,
  OUTCOME_TABLE,
  REGISTRY_ERRORS,
  COMETKIT_ERRORS,
  GUARD_ERRORS,
  COMET_VERIFIER_ERRORS,
  VAULT_VERIFIER_ERRORS,
  COMET_FROZEN_ERROR,
  OZ_ENFORCED_PAUSE,
  OZ_VAULT_ERRORS,
  SLASHED,
  decodeLoss,
  describeCode,
  decodeOutcome,
  explainOutcome,
  freezeCheckText,
  payoutFor,
  fmtBps,
  parseError,
  errorText,
  registryErrorName,
  claimVerdict,
  BOND_BACK,
} from "./codes.js";
export type { CodeInfo, Outcome, ContractError, ClaimVerdict } from "./codes.js";
export { padWriteBytes, applyPad, writePadFor, ENTRY_OVERHEAD, PAD_FEE_MARGIN } from "./pad.js";
export type { PadResult, EntryReader } from "./pad.js";
export { decodeEvents, decodeEvent, parseRegistryEvent, registryEvents, parseTransfer, firstDiagnosticError, diagnosticErrors, nativeOf } from "./events.js";
export type { DecodedEvent, RegistryEvent, ClaimKind, DisarmReason, DiagnosticError } from "./events.js";
export { friendbot, FriendbotBusyError } from "./friendbot.js";
export type { FriendbotOptions } from "./friendbot.js";
export { TESTNET } from "./deployment.js";
export type { Deployment, DeployedPair, DeployedContract } from "./deployment.js";
export { hexToBytes, bytesToHex, sha256, randomBytes, contractIdFor, units, parseUnits, toJson, sleep, isContractId, isAccountId } from "./util.js";
export { watchEvents, classify, decodeRpcEvent, fieldsOf, eventFilters, formatEvent, postWebhook, webhookBody, cursorLedger, retentionRange, jsonSafe, REGISTRY_EVENTS, GUARD_EVENTS, AMOUNT_FIELDS, type WatchScope, type WatchedEvent, type WatchOptions } from "./watch.js";
