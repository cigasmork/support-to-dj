import { camelotToNoteName, parseCamelot } from '../lib/library/keys';

/** 카멜롯 번호별 색(휠과 같은 색) */
export function keyHue(camelot: string | undefined): number | undefined {
  const p = parseCamelot(camelot);
  return p ? ((p.number - 1) * 30 + 200) % 360 : undefined;
}

export function KeyChip({ camelot, title, className = '' }: { camelot?: string; title?: string; className?: string }) {
  const p = parseCamelot(camelot);
  if (!p || !camelot) return <span className="muted">–</span>;
  return (
    <span
      className={`key ${p.minor ? 'minor' : 'major'} ${className}`}
      style={{ ['--h' as string]: keyHue(camelot) }}
      title={title ?? camelotToNoteName(camelot)}
    >
      {camelot} ({camelotToNoteName(camelot)})
    </span>
  );
}
