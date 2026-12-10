// The renderer's way to ask the data engine for a domain function (DLookup, DCount…): expressions of forms, reports, macros and Python call it
// through the evaluator (src/shared/expr/domain.ts); an error of the engine is the #Error of the cell.
import { ExprRuntimeError, type ExprRuntimeErrorCode } from '../../shared/expr/ast';
import { setDomainRunner } from '../../shared/expr/domain';
import { api } from '../bridge';
import { keptDomain } from './domain-cache';

const CODES = /\b(typeMismatch|divByZero|overflow|unknownField|badArgument)\b/;
setDomainRunner((req) => keptDomain(JSON.stringify(req), async () => {
  try {
    return await api.domain.run(req);
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    throw new ExprRuntimeError((CODES.exec(m)?.[1] as ExprRuntimeErrorCode | undefined) ?? 'badArgument', m);
  }
}));
