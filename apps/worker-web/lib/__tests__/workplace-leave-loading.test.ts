import { workerQuery } from '../worker-account';
import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// Run the page's actual effect with controllable replies. An older facility's
// request must never overwrite the selected facility after effect cleanup.
const source = readFileSync(new URL('../../app/workplace/page.tsx', import.meta.url), 'utf8');
const file = ts.createSourceFile('page.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let callback = '';
function visit(node: ts.Node) {
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'useEffect') {
    const first = node.arguments[0];
    if (first?.getText(file).includes("'staff_leave_balances'")) callback = first.getText(file);
  }
  ts.forEachChild(node, visit);
}
visit(file);
if (!callback) throw new Error('Workplace leave effect not found');
const setters = ['setLeaveStaffId', 'setLeaveLoadError', 'setLeaveMinutes', 'setLeaves', 'setCancelTarget'] as const;
const createEffect = new Function('selectedStaffId', 'supabase', 'staffRead', 'workerQuery', ...setters,
  ts.transpileModule(`return (${callback});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText,
) as (...args: unknown[]) => () => undefined | (() => void);

type Reply = { data: unknown; error?: unknown };
function transport() {
  const pending = new Map<string, { resolve: (reply: Reply) => void; reject: (error: unknown) => void }>();
  return {
    pending,
    client: {
      from(table: string) {
        let resolve!: (reply: Reply) => void, reject!: (error: unknown) => void;
        const promise = new Promise<Reply>((yes, no) => { resolve = yes; reject = no; });
        const query = {
          select: () => query, order: () => query, limit: () => query, maybeSingle: () => query,
          eq(column: string, value: string) {
            if (column === 'staff_id') pending.set(`${value}:${table}`, { resolve, reject });
            return query;
          },
          then: promise.then.bind(promise),
        };
        return query;
      },
    },
  };
}
type State = { leaveStaffId: string; leaveLoadError: string; leaveMinutes: number; leaves: unknown[]; cancelTarget: string };
function state(): State { return { leaveStaffId: 'old', leaveLoadError: '', leaveMinutes: 123, leaves: [{ id: 'old' }], cancelTarget: 'old' }; }
function start(staffId: string, io: ReturnType<typeof transport>, current: State) {
  return createEffect(staffId, io.client, { current: () => true, check: async () => true }, workerQuery, ...setters.map((name) => {
    const key = `${name[3].toLowerCase()}${name.slice(4)}` as keyof State;
    return (value: never) => { current[key] = value; };
  }))();
}
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
function reply(io: ReturnType<typeof transport>, staff: string, minutes: number) {
  io.pending.get(`${staff}:staff_leave_balances`)!.resolve({ data: { granted_minutes: minutes, used_minutes: 0 }, error: null });
  io.pending.get(`${staff}:staff_leave_requests`)!.resolve({ data: [{ id: `${staff}-leave`, staff_id: staff }], error: null });
}

describe('selected workplace leave loading', () => {
  it('clears the previous facility’s balance, requests and cancellation before loading', () => {
    const io = transport(), current = state();
    const cleanup = start('b', io, current);
    expect(current).toEqual({ leaveStaffId: '', leaveLoadError: '', leaveMinutes: 0, leaves: [], cancelTarget: '' });
    cleanup?.();
  });

  it('ignores a slow previous facility even when its reply arrives last', async () => {
    const io = transport(), current = state();
    const cleanup = start('a', io, current);
    cleanup?.();
    start('b', io, current);
    reply(io, 'b', 480);
    await settle();
    expect(current.leaveStaffId).toBe('b');
    expect(current.leaveMinutes).toBe(480);
    reply(io, 'a', 960);
    await settle();
    expect(current.leaveStaffId).toBe('b');
    expect(current.leaveMinutes).toBe(480);
    expect(current.leaves).toEqual([{ id: 'b-leave', staff_id: 'b' }]);
  });

  it.each(['staff_leave_balances', 'staff_leave_requests'])('reports %s failures instead of displaying zero as a successful balance', async (table) => {
    const io = transport(), current = state();
    start('b', io, current);
    for (const name of ['staff_leave_balances', 'staff_leave_requests']) {
      io.pending.get(`b:${name}`)!.resolve({ data: null, error: name === table ? { message: 'offline' } : null });
    }
    await settle();
    expect(current.leaveStaffId).toBe('b');
    expect(current.leaveLoadError).toContain('연차 정보를 불러오지 못했어요');
    expect(current.leaves).toEqual([]);
  });

  it('can retry after a thrown transport error without preserving the error or old data', async () => {
    const io = transport(), current = state();
    start('b', io, current);
    io.pending.get('b:staff_leave_balances')!.reject(new Error('offline'));
    io.pending.get('b:staff_leave_requests')!.resolve({ data: [] });
    await settle();
    expect(current.leaveLoadError).not.toBe('');
    start('b', io, current);
    expect(current.leaveLoadError).toBe('');
    expect(current.leaveStaffId).toBe('');
    reply(io, 'b', 240);
    await settle();
    expect(current.leaveMinutes).toBe(240);
    expect(current.leaveStaffId).toBe('b');
    expect(current.leaveLoadError).toBe('');
  });

  it('ignores a failed request after leaving the facility', async () => {
    const io = transport(), current = state();
    const cleanup = start('a', io, current);
    cleanup?.();
    start('b', io, current);
    reply(io, 'b', 480);
    await settle();
    io.pending.get('a:staff_leave_balances')!.reject(new Error('offline'));
    io.pending.get('a:staff_leave_requests')!.resolve({ data: [] });
    await settle();
    expect(current.leaveStaffId).toBe('b');
    expect(current.leaveLoadError).toBe('');
    expect(current.leaveMinutes).toBe(480);
  });
});
