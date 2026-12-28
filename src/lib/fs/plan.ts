/**
 * 음원 폴더에 할 변경 목록(계획)과 그 검사. 실제로 쓰기 전에 화면에 보여 주고 확인받는 데 쓴다.
 * 여기서는 파일을 건드리지 않는다: 경로 문자열과 값만 본다.
 */
import type { AnalysisTags } from '../audio/tag-write';
import { TRASH_DIR } from './folder';

export type Change =
  | { kind: 'tags'; path: string; before: AnalysisTags; after: AnalysisTags }
  /** 같은 폴더 안에서 파일 이름만 바꾼다. `to`는 새 파일 이름(경로 아님) */
  | { kind: 'rename'; path: string; to: string }
  /** 지우지 않고 휴지통 폴더로 옮긴다 */
  | { kind: 'trash'; path: string; reason?: string };

export type Status = 'ready' | 'unchanged' | 'blocked';

export interface Reviewed {
  change: Change;
  status: Status;
  /** 막힌 이유. 하나라도 있으면 blocked */
  problems: string[];
  /** 적용은 되지만 알아 둘 점 */
  notes: string[];
}

const TAG_FORMATS = /\.(mp3|flac|wav|wave|aif|aiff|aifc)$/i;
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;
const PATH_NOTE = 'DJ 앱 라이브러리에 등록된 곡이면 경로가 끊겨 큐·플레이리스트가 "파일 없음"이 될 수 있습니다.';

const dirOf = (p: string) => p.slice(0, p.lastIndexOf('/') + 1);
const baseOf = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const extOf = (n: string) => (/\.[^.]+$/.exec(n)?.[0] ?? '').toLowerCase();
/** Windows·macOS 기본 설정은 대소문자를 구별하지 않는다. 충돌 검사도 그렇게 한다. */
const fold = (p: string) => p.normalize('NFC').toLowerCase();

/** 휴지통으로 옮길 때의 경로(원래 폴더 구조를 그대로 둔다) */
export const trashPathOf = (path: string) => `${TRASH_DIR}/${path}`;

/** Windows·macOS 양쪽에서 쓸 수 있는 파일 이름인지. 문제가 있으면 그 이유 */
export function fileNameProblem(name: string): string | undefined {
  if (!name.trim()) return '파일 이름이 비어 있습니다.';
  if (/[\\/:*?"<>|\u0000-\u001f]/.test(name)) return '파일 이름에 쓸 수 없는 문자(\\ / : * ? " < > |)가 있습니다.';
  if (/[. ]$/.test(name)) return '파일 이름이 점이나 공백으로 끝나면 Windows에서 열 수 없습니다.';
  if (name.startsWith('.')) return '점으로 시작하는 이름은 숨김 파일이 됩니다.';
  if (RESERVED.test(name)) return 'Windows에서 쓸 수 없는 이름입니다.';
  if (new TextEncoder().encode(name).length > 255) return '파일 이름이 너무 깁니다(255바이트 이하).';
  return undefined;
}

const sameTags = (a: AnalysisTags, b: AnalysisTags) =>
  (b.key === undefined || (a.key ?? '').trim().toLowerCase() === b.key.trim().toLowerCase()) &&
  (b.energy === undefined || a.energy === b.energy);

/**
 * 변경 목록을 검사한다. `existing`은 폴더를 마지막으로 훑었을 때의 파일 경로 전체.
 * 순서는 그대로 두고 각 항목에 상태를 붙인다.
 */
export function reviewPlan(changes: Change[], existing: Iterable<string>): Reviewed[] {
  const files = new Map<string, string>();
  for (const p of existing) files.set(fold(p), p);

  const out: Reviewed[] = changes.map((change) => ({ change, status: 'ready' as Status, problems: [], notes: [] }));
  const byPath = new Map<string, Reviewed[]>();
  for (const r of out) {
    const k = fold(r.change.path);
    (byPath.get(k) ?? byPath.set(k, []).get(k)!).push(r);
  }

  // 이름 바꾸기 목표 경로 → 그 목표를 쓰려는 항목들.
  // 다른 파일이 이름을 바꿔 비게 될 자리라도 이미 있는 이름이면 막는다(적용 순서에 따라 덮어쓸 수 있어서).
  const targets = new Map<string, Reviewed[]>();
  for (const r of out) {
    const c = r.change;
    if (!files.has(fold(c.path))) { r.problems.push('폴더에 이 파일이 없습니다. 폴더를 다시 훑어 보세요.'); continue; }
    const same = byPath.get(fold(c.path))!;

    if (c.kind === 'tags') {
      if (!TAG_FORMATS.test(c.path)) r.problems.push('이 형식은 태그를 직접 쓸 수 없습니다(MP3·FLAC·WAV·AIFF만).');
      if (!c.after.key && c.after.energy === undefined) r.problems.push('쓸 값이 없습니다.');
      if (c.after.energy !== undefined && (!Number.isInteger(c.after.energy) || c.after.energy < 1 || c.after.energy > 10)) r.problems.push('에너지는 1~10 정수여야 합니다.');
      if (same.filter((x) => x.change.kind === 'tags').length > 1) r.problems.push('같은 파일에 태그 변경이 두 번 있습니다.');
      if (!r.problems.length && sameTags(c.before, c.after)) r.status = 'unchanged';
    } else if (c.kind === 'rename') {
      const problem = fileNameProblem(c.to);
      if (problem) r.problems.push(problem);
      else if (c.to === baseOf(c.path)) r.status = 'unchanged';
      else {
        if (extOf(c.to) !== extOf(c.path)) r.problems.push('확장자는 바꿀 수 없습니다.');
        const target = dirOf(c.path) + c.to;
        const caseOnly = fold(target) === fold(c.path);
        if (!caseOnly && files.has(fold(target))) r.problems.push(`같은 폴더에 "${c.to}" 파일이 이미 있습니다.`);
        (targets.get(fold(target)) ?? targets.set(fold(target), []).get(fold(target))!).push(r);
        if (same.filter((x) => x.change.kind === 'rename').length > 1) r.problems.push('같은 파일에 이름 바꾸기가 두 번 있습니다.');
        r.notes.push(PATH_NOTE);
      }
    } else {
      const trashes = same.filter((x) => x.change.kind === 'trash');
      if (trashes[0] !== r) { r.status = 'unchanged'; r.notes.push('이미 휴지통으로 옮길 목록에 있습니다.'); continue; }
      for (const other of same) if (other.change.kind !== 'trash') other.problems.push('휴지통으로 옮길 파일이라 다른 변경은 하지 않습니다.');
      r.notes.push(`${TRASH_DIR} 폴더로 옮깁니다. 직접 확인한 뒤 비우세요.`, PATH_NOTE);
    }
  }
  for (const group of targets.values()) {
    if (group.length > 1) for (const r of group) r.problems.push('다른 파일도 같은 이름으로 바꾸려 합니다.');
  }
  for (const r of out) if (r.problems.length) r.status = 'blocked';
  return out;
}

export interface PlanSummary {
  ready: number;
  unchanged: number;
  blocked: number;
  /** 적용할(ready) 항목 수를 종류별로 */
  kinds: Record<Change['kind'], number>;
}

export function summarizePlan(reviewed: Reviewed[]): PlanSummary {
  const s: PlanSummary = { ready: 0, unchanged: 0, blocked: 0, kinds: { tags: 0, rename: 0, trash: 0 } };
  for (const r of reviewed) {
    s[r.status]++;
    if (r.status === 'ready') s.kinds[r.change.kind]++;
  }
  return s;
}
