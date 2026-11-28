import { useMemo, useState } from 'react';
import type { AnalysisResult } from '../lib/audio/analyze';
import type { BpmMatch, KeyMatch } from '../lib/audio/library';
import { DEFAULT_ENERGY_WEIGHTS, type EnergyWeights } from '../lib/audio/structure';
import { buildReport, fitEnergyWeights, MIN_ENERGY_PAIRS, reportCsv } from '../lib/audio/validate';
import { downloadText } from '../lib/export';
import type { Track } from '../lib/library/types';
import { saveEnergyWeights } from '../lib/store/db';

const BPM_LABEL: Record<BpmMatch, string> = { same: '같음', half: '라이브러리가 절반', double: '라이브러리가 두 배', differs: '다름', missing: '라이브러리에 없음' };
const KEY_LABEL: Record<KeyMatch, string> = { same: '같음', relative: '나란한조', adjacent: '인접 키', differs: '다름', missing: '라이브러리에 없음' };

const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : '–');

export function ValidationCard({
  pairs,
  weights,
  onWeights,
}: {
  pairs: { result: AnalysisResult; track: Track }[];
  weights: EnergyWeights;
  onWeights: (w: EnergyWeights | undefined) => void;
}) {
  const rep = useMemo(() => buildReport(pairs, weights), [pairs, weights]);
  const [fitNote, setFitNote] = useState<string>();
  const custom = weights !== DEFAULT_ENERGY_WEIGHTS;
  const bpmKnown = rep.n - rep.bpm.missing;
  const keyKnown = rep.n - rep.key.missing;
  const energyData = rep.rows
    .filter((r) => r.energyLib !== undefined && r.result.structure?.features)
    .map((r) => ({ features: r.result.structure!.features, target: r.energyLib! }));

  const fit = () => {
    const f = fitEnergyWeights(energyData);
    if (!f) return setFitNote(`에너지 태그가 있는 곡이 ${MIN_ENERGY_PAIRS}곡 이상 필요해요.`);
    onWeights(f.weights);
    saveEnergyWeights(f.weights);
    setFitNote(`보정했어요: 평균 오차 ${f.maeBefore.toFixed(2)} → ${f.maeAfter.toFixed(2)} (${energyData.length}곡). 이 브라우저에 저장했고, 화면의 에너지와 내보내기에 쓰여요.`);
  };
  const reset = () => {
    onWeights(undefined);
    saveEnergyWeights(undefined);
    setFitNote('기본 가중치로 되돌렸어요.');
  };

  const bad = (r: (typeof rep.rows)[number]) => r.bpm === 'differs' || r.bpm === 'half' || r.bpm === 'double' || r.key === 'differs';
  const misses = rep.rows.filter(bad);

  return (
    <section className="au-card va-card">
      <div className="va-head">
        <span className="kw-label">라이브러리로 검증 · {rep.n}곡</span>
        <button className="ghost sm" onClick={() => downloadText('분석 검증.csv', reportCsv(rep), 'text/csv')}>
          검증 CSV
        </button>
      </div>
      <p className="muted small va-note">라이브러리에 이미 있는 BPM·키·에너지·핫큐(Rekordbox·Mixed In Key 등이 분석해 둔 값)를 정답으로 보고 비교해요. 음원 폴더를 통째로 넣으면 한 번에 볼 수 있어요.</p>
      <div className="va-grid">
        <div className="au-stat">
          <span className="muted small">BPM 일치 ({bpmKnown}곡)</span>
          <b className="num">{pct(rep.bpm.same, bpmKnown)}</b>
          <span className="small muted">
            반·두 배 {rep.bpm.half + rep.bpm.double} · 다름 {rep.bpm.differs}
            {bpmKnown ? ` · 반·두 배 포함 ${pct(rep.bpm.same + rep.bpm.half + rep.bpm.double, bpmKnown)}` : ''}
          </span>
        </div>
        <div className="au-stat">
          <span className="muted small">키 일치 ({keyKnown}곡)</span>
          <b className="num">{pct(rep.key.same, keyKnown)}</b>
          <span className="small muted">
            나란한조 {rep.key.relative} · 인접 {rep.key.adjacent} · 다름 {rep.key.differs}
            {keyKnown ? ` · 섞기 가능 범위 ${pct(rep.key.same + rep.key.relative + rep.key.adjacent, keyKnown)}` : ''}
          </span>
        </div>
        <div className="au-stat">
          <span className="muted small">에너지 ({rep.energy?.n ?? 0}곡에 태그)</span>
          <b className="num">{rep.energy ? `±${rep.energy.mae.toFixed(1)}` : '–'}</b>
          <span className="small muted">
            {rep.energy ? `평균 오차 · 상관 ${Number.isFinite(rep.energy.corr) ? rep.energy.corr.toFixed(2) : '–'}` : '라이브러리에 에너지 태그가 없어요'}
            {custom ? ' · 보정한 가중치' : ''}
          </span>
        </div>
        <div className="au-stat">
          <span className="muted small">오토 큐 ({rep.cues?.tracks ?? 0}곡에 핫큐)</span>
          <b className="num">{rep.cues ? pct(rep.cues.matched, rep.cues.total) : '–'}</b>
          <span className="small muted">{rep.cues ? `내 핫큐 ${rep.cues.total}개 중 ${rep.cues.matched}개가 ±1마디 안` : '라이브러리에 핫큐가 없어요'}</span>
        </div>
      </div>

      <div className="gig-actions">
        <button className="ghost sm" onClick={fit} disabled={energyData.length < MIN_ENERGY_PAIRS}>
          내 라이브러리에 맞춰 에너지 보정
        </button>
        {custom && (
          <button className="link small" onClick={reset}>
            기본 가중치로
          </button>
        )}
        <span className="muted small">{energyData.length < MIN_ENERGY_PAIRS ? `에너지 태그가 있는 곡 ${energyData.length}/${MIN_ENERGY_PAIRS}` : `${energyData.length}곡으로 보정할 수 있어요`}</span>
      </div>
      {fitNote && <p className="small va-note">{fitNote}</p>}

      {misses.length > 0 && (
        <details className="va-miss">
          <summary className="small">
            BPM·키가 다른 곡 {misses.length}개 보기
          </summary>
          <table className="au-pen">
            <thead>
              <tr>
                <th>곡</th>
                <th className="num">BPM 라이브러리 / 분석</th>
                <th>키 라이브러리 / 분석</th>
              </tr>
            </thead>
            <tbody>
              {misses.map((r) => (
                <tr key={r.name}>
                  <td>{r.name}</td>
                  <td className={`num ${r.bpm === 'same' ? '' : 'dn'}`}>
                    {r.track.bpm?.toFixed(2) ?? '–'} / {r.result.tempo?.bpm.toFixed(2) ?? '–'} · {BPM_LABEL[r.bpm]}
                  </td>
                  <td className={r.key === 'differs' ? 'dn' : ''}>
                    {r.track.camelot ?? '–'} / {r.result.key?.camelot ?? '–'} · {KEY_LABEL[r.key]}
                    {r.result.key ? ` (신뢰도 ${Math.round(r.result.key.confidence * 100)}%)` : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </section>
  );
}
