/**
 * 공연 준비도 = 문제없는 곡 수 ÷ 점검한 곡 수 × 100.
 * 점수에 들어가는 항목(critical·warn, BPM 흐름 제외)이 하나라도 남아 있는 곡을 문제로 센다.
 * "고쳤음"으로 표시한 이슈는 뺀다.
 */
import { CHECK_ORDER, CHECKS, issueKey, type CheckId, type Issue } from './checks';

export interface CheckSummary {
  id: CheckId;
  /** 고쳤음 표시를 뺀 남은 이슈 */
  open: Issue[];
  /** 고쳤음 표시한 이슈 */
  fixed: Issue[];
  /** 남은 이슈가 걸린 곡 수 */
  trackCount: number;
}

export interface GigReport {
  /** 점검한 곡 수(같은 곡은 한 번) */
  total: number;
  /** 점수에 들어가는 문제가 남은 곡 수 */
  problemTracks: number;
  /** 0~100 정수 */
  readiness: number;
  checks: CheckSummary[];
}

export function scoreReport(totalTracks: number, issues: Issue[], fixed: ReadonlySet<string>): GigReport {
  const problem = new Set<string>();
  const by = new Map<CheckId, CheckSummary>(
    CHECK_ORDER.map((id) => [id, { id, open: [], fixed: [], trackCount: 0 }]),
  );
  for (const i of issues) {
    const s = by.get(i.check)!;
    if (fixed.has(issueKey(i))) {
      s.fixed.push(i);
      continue;
    }
    s.open.push(i);
    if (CHECKS[i.check].scored) problem.add(i.trackId);
  }
  for (const s of by.values()) s.trackCount = new Set(s.open.map((i) => i.trackId)).size;
  const readiness = totalTracks ? Math.floor(((totalTracks - problem.size) / totalTracks) * 100) : 100;
  return { total: totalTracks, problemTracks: problem.size, readiness, checks: [...by.values()] };
}
