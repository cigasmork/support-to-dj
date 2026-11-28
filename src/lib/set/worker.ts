/**
 * 셋 생성 워커. 라이브러리는 바뀔 때 한 번만 받아 두고(init), 그 뒤로는 옵션만 받아서 만든다.
 * 결과의 곡은 ID로 돌려준다(곡 객체를 매번 복사하지 않으려고).
 */
import { computeEnergies, type Energy } from '../harmony/energy';
import type { Track } from '../library/types';
import { buildSet, type BuildOptions, type SetResult, type SetSlot } from './build';

export type WireOptions = Omit<BuildOptions, 'energies'>;
export type WireSlot = Omit<SetSlot, 'track'> & { trackId: string };
export type WireResult = Omit<SetResult, 'slots'> & { slots: WireSlot[] };

export type SetWorkerRequest = { type: 'init'; version: number; tracks: Track[] } | { type: 'build'; id: number; version: number; opts: WireOptions };

export type SetWorkerResponse = { type: 'built'; id: number; result: WireResult } | { type: 'error'; id: number; message: string };

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<SetWorkerRequest>) => void) | null;
  postMessage(m: SetWorkerResponse): void;
};

let tracks: Track[] = [];
let energies = new Map<string, Energy>();
let version = -1;

scope.onmessage = (e) => {
  const req = e.data;
  if (req.type === 'init') {
    tracks = req.tracks;
    energies = computeEnergies(tracks);
    version = req.version;
    return;
  }
  try {
    if (req.version !== version) throw new Error('라이브러리가 아직 준비되지 않았습니다.');
    const r = buildSet(tracks, { ...req.opts, energies });
    const slots = r.slots.map(({ track, ...rest }) => ({ ...rest, trackId: track.id }));
    scope.postMessage({ type: 'built', id: req.id, result: { ...r, slots } });
  } catch (err) {
    scope.postMessage({ type: 'error', id: req.id, message: err instanceof Error ? err.message : String(err) });
  }
};
