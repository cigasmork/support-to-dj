import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AudioWorkerPool } from '../lib/flac/client';
import { flacFileName, mergeTags, tagsFromFileName, type ConvertResult, type InspectResult } from '../lib/flac/convert';
import type { Level } from '../lib/flac/encoder';
import { TAG_FIELDS, type AudioTags, type Picture } from '../lib/flac/types';
import { camelotToNoteName, toCamelot } from '../lib/library/keys';
import type { ParsedLibrary, Track } from '../lib/library/types';
import { makeZip } from '../lib/zip';

type Status = 'reading' | 'ready' | 'converting' | 'done' | 'error';

interface Item {
  id: string;
  file: File;
  status: Status;
  info?: InspectResult;
  tags: AudioTags;
  picture?: Picture;
  pictureUrl?: string;
  progress?: { fraction: number; stage: 'encode' | 'verify' };
  result?: ConvertResult;
  error?: string;
  libraryMatch?: boolean;
  open?: boolean;
}

type KeyStyle = 'asis' | 'camelot' | 'musical';

const MAIN_FIELDS: (keyof AudioTags)[] = ['title', 'artist', 'album', 'genre', 'bpm', 'key', 'year', 'label'];
const EXTRA_FIELDS = TAG_FIELDS.filter((f) => !MAIN_FIELDS.includes(f.key));
const BULK_FIELDS: (keyof AudioTags)[] = ['album', 'albumArtist', 'genre', 'label', 'year'];
const labelOf = (k: keyof AudioTags) => TAG_FIELDS.find((f) => f.key === k)!.label;

const fmtMB = (b: number) => `${(b / 1e6).toFixed(1)}MB`;
const fmtDur = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
const stem = (name: string) => name.replace(/\.[A-Za-z0-9]{1,5}$/, '').toLowerCase();

function trackToTags(t: Track): AudioTags {
  return {
    title: t.title,
    artist: t.artist,
    album: t.album,
    genre: t.genre,
    label: t.label,
    remixer: t.remixer,
    composer: t.composer,
    comment: t.comment,
    year: t.year ? String(t.year) : undefined,
    bpm: t.bpm ? String(Math.round(t.bpm * 100) / 100) : undefined,
    key: t.camelot ?? t.keyRaw,
  };
}

function applyKeyStyle(tags: AudioTags, style: KeyStyle): AudioTags {
  if (style === 'asis' || !tags.key) return tags;
  const c = toCamelot(tags.key);
  if (!c) return tags;
  return { ...tags, key: style === 'camelot' ? c : camelotToNoteName(c) };
}

async function readPicture(file: File): Promise<Picture | undefined> {
  if (!/^image\/(jpeg|png)$/.test(file.type)) return undefined;
  return { mime: file.type, data: new Uint8Array(await file.arrayBuffer()) };
}

function download(name: string, data: Uint8Array, mime: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data as BlobPart], { type: mime }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

type DirHandle = { getFileHandle(name: string, o: { create: boolean }): Promise<{ createWritable(): Promise<{ write(d: BlobPart): Promise<void>; close(): Promise<void> }> }> };

export function ConvertView({ library }: { library?: ParsedLibrary }) {
  const [items, setItems] = useState<Item[]>([]);
  const [level, setLevel] = useState<Level>('normal');
  const [keyStyle, setKeyStyle] = useState<KeyStyle>('asis');
  const [bulk, setBulk] = useState<AudioTags>({});
  const [bulkPic, setBulkPic] = useState<Picture>();
  const [notice, setNotice] = useState<string>();
  const poolRef = useRef<AudioWorkerPool | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const seq = useRef(0);

  const bulkPicUrl = useMemo(() => (bulkPic ? URL.createObjectURL(new Blob([bulkPic.data as BlobPart], { type: bulkPic.mime })) : undefined), [bulkPic]);
  const pool = () => (poolRef.current ??= new AudioWorkerPool());
  useEffect(() => () => poolRef.current?.dispose(), []);

  const byStem = useMemo(() => {
    const m = new Map<string, Track>();
    for (const t of library?.tracks ?? []) {
      const b = t.location?.split(/[\\/]/).pop();
      if (b) m.set(stem(b), t);
    }
    return m;
  }, [library]);

  const update = useCallback((id: string, patch: Partial<Item> | ((it: Item) => Partial<Item>)) => {
    setItems((list) => list.map((it) => (it.id === id ? { ...it, ...(typeof patch === 'function' ? patch(it) : patch) } : it)));
  }, []);

  const addFiles = useCallback(
    async (files: File[]) => {
      const audio = files.filter((f) => /\.(wav|wave|flac)$/i.test(f.name));
      const skipped = files.length - audio.length;
      setNotice(skipped ? `WAV·FLAC이 아닌 파일 ${skipped}개는 건너뛰었습니다.` : undefined);
      const fresh: Item[] = audio.map((file) => ({ id: `f${++seq.current}`, file, status: 'reading', tags: {} }));
      setItems((list) => [...list, ...fresh]);
      for (const it of fresh) {
        try {
          const info = await pool().inspect(await it.file.arrayBuffer());
          const lib = byStem.get(stem(it.file.name));
          update(it.id, {
            status: 'ready',
            info,
            tags: mergeTags(info.tags, lib ? trackToTags(lib) : undefined, tagsFromFileName(it.file.name)),
            picture: info.picture,
            pictureUrl: info.picture ? URL.createObjectURL(new Blob([info.picture.data as BlobPart], { type: info.picture.mime })) : undefined,
            libraryMatch: !!lib,
          });
        } catch (e) {
          update(it.id, { status: 'error', error: e instanceof Error ? e.message : String(e) });
        }
      }
    },
    [byStem, update],
  );

  // 화면 어디에 떨어뜨려도 받는다(이미지는 일괄 커버로).
  useEffect(() => {
    const over = (e: DragEvent) => e.preventDefault();
    const drop = async (e: DragEvent) => {
      e.preventDefault();
      if ((e.target as HTMLElement | null)?.closest?.('[data-cover-drop]')) return;
      const files = [...(e.dataTransfer?.files ?? [])];
      const img = files.find((f) => f.type.startsWith('image/'));
      if (img) {
        const p = await readPicture(img);
        if (p) setBulkPic(p);
      }
      addFiles(files.filter((f) => !f.type.startsWith('image/')));
    };
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, [addFiles]);

  const setTag = (id: string, key: keyof AudioTags, value: string) =>
    update(id, (it) => ({ tags: { ...it.tags, [key]: value }, ...(it.status === 'done' ? { status: 'ready', result: undefined } : {}) }));

  const setCover = async (id: string, file: File | undefined) => {
    if (!file) return;
    const p = await readPicture(file);
    if (!p) {
      setNotice('커버는 JPEG 또는 PNG만 넣을 수 있습니다.');
      return;
    }
    update(id, (it) => ({
      picture: p,
      pictureUrl: URL.createObjectURL(file),
      ...(it.status === 'done' ? { status: 'ready', result: undefined } : {}),
    }));
  };

  const applyBulk = () => {
    const patch = Object.fromEntries(Object.entries(bulk).filter(([, v]) => v && v.trim())) as AudioTags;
    setItems((list) =>
      list.map((it) =>
        it.status === 'reading' || it.status === 'converting' || it.status === 'error'
          ? it
          : {
              ...it,
              tags: { ...it.tags, ...patch },
              ...(bulkPic ? { picture: bulkPic, pictureUrl: bulkPicUrl } : {}),
              ...(it.status === 'done' ? { status: 'ready' as Status, result: undefined } : {}),
            },
      ),
    );
  };

  const convertOne = async (it: Item) => {
    update(it.id, { status: 'converting', progress: { fraction: 0, stage: 'encode' }, error: undefined });
    try {
      const result = await pool().convert(await it.file.arrayBuffer(), applyKeyStyle(it.tags, keyStyle), it.picture, level, (fraction, stage) =>
        update(it.id, { progress: { fraction, stage } }),
      );
      update(it.id, { status: 'done', result, progress: undefined });
    } catch (e) {
      update(it.id, { status: 'error', error: e instanceof Error ? e.message : String(e), progress: undefined });
    }
  };

  const convertAll = () => {
    for (const it of items) if (it.status === 'ready' || (it.status === 'error' && it.info)) convertOne(it);
  };

  const done = items.filter((i) => i.status === 'done' && i.result);
  const saveZip = () => download('flac.zip', makeZip(done.map((i) => ({ name: flacFileName(i.file.name), data: i.result!.flac }))), 'application/zip');
  const canPickDir = typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';
  const saveToFolder = async () => {
    try {
      const dir = await (window as unknown as { showDirectoryPicker(o: object): Promise<DirHandle> }).showDirectoryPicker({ mode: 'readwrite' });
      for (const it of done) {
        const fh = await dir.getFileHandle(flacFileName(it.file.name), { create: true });
        const w = await fh.createWritable();
        await w.write(it.result!.flac as BlobPart);
        await w.close();
      }
      setNotice(`${done.length}개 파일을 폴더에 저장했습니다.`);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setNotice(`저장하지 못했습니다: ${(e as Error).message}`);
    }
  };

  const totalIn = done.reduce((a, i) => a + i.result!.inputBytes, 0);
  const totalOut = done.reduce((a, i) => a + i.result!.outputBytes, 0);

  return (
    <main className="conv">
      <section className="conv-head">
        <div>
          <span className="eyebrow">WAV → FLAC · 무손실</span>
          <h1>FLAC으로 바꾸고 태그 넣기</h1>
          <p className="muted">
            변환한 파일은 다시 풀어서 원본과 샘플 하나하나 비교한 뒤에만 내려받을 수 있습니다. 이미 FLAC인 파일은 오디오를 그대로 두고 태그만 바꿉니다.
          </p>
        </div>
      </section>

      <div className="drop small-drop" role="button" tabIndex={0} onClick={() => inputRef.current?.click()} onKeyDown={(e) => e.key === 'Enter' && inputRef.current?.click()}>
        <strong>WAV·FLAC 파일을 끌어다 놓거나 눌러서 고르기</strong>
        <small>여러 개 가능 · JPEG/PNG를 같이 넣으면 모든 곡의 커버 후보가 됩니다{library ? ` · 불러온 라이브러리(${library.tracks.length.toLocaleString()}곡)에서 태그를 찾아 채웁니다` : ''}</small>
        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          accept=".wav,.wave,.flac,audio/wav,audio/flac,image/jpeg,image/png"
          onChange={async (e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            const img = files.find(f => /^image\/(jpeg|png)$/.test(f.type));
            if (img) { const p = await readPicture(img); if (p) setBulkPic(p); }
            addFiles(files.filter(f => !/^image\/(jpeg|png)$/.test(f.type)));
          }}
        />
      </div>
      {notice && <p className="status">{notice}</p>}

      {items.length > 0 && (
        <>
          <section className="conv-bar">
            <label>
              압축
              <select value={level} onChange={(e) => setLevel(e.target.value as Level)}>
                <option value="fast">빠름</option>
                <option value="normal">보통</option>
                <option value="max">최대(느림)</option>
              </select>
            </label>
            <label>
              키 표기
              <select value={keyStyle} onChange={(e) => setKeyStyle(e.target.value as KeyStyle)}>
                <option value="asis">입력한 그대로</option>
                <option value="camelot">카멜롯 (8A)</option>
                <option value="musical">음이름 (Am)</option>
              </select>
            </label>
            <span className="grow" />
            <button className="btn-acc" onClick={convertAll} disabled={!items.some((i) => i.status === 'ready')}>
              모두 변환
            </button>
            <button className="ghost" onClick={saveZip} disabled={!done.length}>
              ZIP으로 받기 ({done.length})
            </button>
            {canPickDir && (
              <button className="ghost" onClick={saveToFolder} disabled={!done.length}>
                폴더에 저장
              </button>
            )}
          </section>

          <section className="bulk">
            <span className="muted small">모든 곡에 한 번에</span>
            {BULK_FIELDS.map((k) => (
              <input key={k} placeholder={labelOf(k)} value={bulk[k] ?? ''} onChange={(e) => setBulk((b) => ({ ...b, [k]: e.target.value }))} />
            ))}
            <label className="cover-pick" data-cover-drop>
              {bulkPicUrl ? <img alt="일괄 커버" src={bulkPicUrl} /> : <span>커버</span>}
              <input type="file" accept="image/jpeg,image/png" hidden onChange={async (e) => setBulkPic(await readPicture(e.target.files![0]))} />
            </label>
            <button className="ghost" onClick={applyBulk}>
              적용
            </button>
          </section>

          <div className="table-wrap">
            <table className="conv-table">
              <thead>
                <tr>
                  <th>파일</th>
                  {MAIN_FIELDS.map((k) => (
                    <th key={k}>{labelOf(k)}</th>
                  ))}
                  <th>커버</th>
                  <th>상태</th>
                </tr>
              </thead>
              <tbody>
                {items.map((it) => (
                  <ItemRows
                    key={it.id}
                    it={it}
                    onTag={setTag}
                    onCover={setCover}
                    onToggle={() => update(it.id, { open: !it.open })}
                    onConvert={() => convertOne(it)}
                    onRemove={() => setItems((l) => l.filter((x) => x.id !== it.id))}
                  />
                ))}
              </tbody>
            </table>
          </div>
          {done.length > 0 && (
            <p className="muted small">
              완료 {done.length}개 · {fmtMB(totalIn)} → {fmtMB(totalOut)} ({Math.round((totalOut / totalIn) * 100)}%)
            </p>
          )}
        </>
      )}
    </main>
  );
}

function ItemRows({
  it,
  onTag,
  onCover,
  onToggle,
  onConvert,
  onRemove,
}: {
  it: Item;
  onTag: (id: string, k: keyof AudioTags, v: string) => void;
  onCover: (id: string, f: File | undefined) => void;
  onToggle: () => void;
  onConvert: () => void;
  onRemove: () => void;
}) {
  const editable = it.status === 'ready' || it.status === 'done' || (it.status === 'error' && !!it.info);
  const r = it.result;
  return (
    <>
      <tr className={`st-${it.status}`}>
        <td className="file">
          <div className="file-in">
          <button className="x" title="목록에서 빼기" onClick={onRemove} aria-label="목록에서 빼기">
            ×
          </button>
          <div>
            <b title={it.file.name}>{it.file.name}</b>
            <span className="muted small">
              {it.info
                ? `${it.info.format === 'flac' ? 'FLAC' : it.info.format === 'float' ? 'float' : 'PCM'} ${it.info.bitsPerSample}bit · ${(it.info.sampleRate / 1000).toFixed(1)}kHz · ${fmtDur(it.info.durationSec)} · ${fmtMB(it.file.size)}`
                : '읽는 중…'}
              {it.libraryMatch ? ' · 라이브러리에서 채움' : ''}
            </span>
            <button className="link small" onClick={onToggle}>
              {it.open ? '태그 접기' : '태그 더보기'}
            </button>
          </div>
          </div>
        </td>
        {MAIN_FIELDS.map((k) => (
          <td key={k}>
            <input className={`cell f-${k}`} value={it.tags[k] ?? ''} disabled={!editable} onChange={(e) => onTag(it.id, k, e.target.value)} />
          </td>
        ))}
        <td>
          <label className="cover-pick" data-cover-drop onDrop={(e) => { e.preventDefault(); onCover(it.id, e.dataTransfer.files[0]); }} onDragOver={(e) => e.preventDefault()}>
            {it.pictureUrl ? <img alt="커버" src={it.pictureUrl} /> : <span>+</span>}
            <input type="file" accept="image/jpeg,image/png" hidden onChange={(e) => onCover(it.id, e.target.files?.[0])} />
          </label>
        </td>
        <td className="state">
          {it.status === 'reading' && <span className="muted">읽는 중…</span>}
          {it.status === 'ready' && (
            <button className="ghost sm" onClick={onConvert}>
              {it.info?.kind === 'flac' ? '태그 쓰기' : '변환'}
            </button>
          )}
          {it.status === 'converting' && (
            <div className="prog">
              <span style={{ width: `${Math.round((it.progress?.stage === 'verify' ? 0.85 + 0.15 * (it.progress.fraction ?? 0) : 0.85 * (it.progress?.fraction ?? 0)) * 100)}%` }} />
              <small>{it.progress?.stage === 'verify' ? '검증 중' : '인코딩'}</small>
            </div>
          )}
          {it.status === 'done' && r && (
            <div className="result">
              <span className={r.lossless ? 'ok' : 'warn'}>{r.retagOnly ? '태그 변경 ✓' : r.lossless ? '무손실 확인 ✓' : '⚠ 24bit 반올림'}</span>
              <small className="muted">
                {fmtMB(r.outputBytes)}
                {!r.retagOnly ? ` (${Math.round((r.outputBytes / r.inputBytes) * 100)}%)` : ''}
              </small>
              <button className="ghost sm" onClick={() => download(flacFileName(it.file.name), r.flac, 'audio/flac')}>
                받기
              </button>
            </div>
          )}
          {it.status === 'error' && <span className="warn small">{it.error}</span>}
        </td>
      </tr>
      {(it.open || (r && r.warnings.length > 0) || (it.info?.notes.length ?? 0) > 0) && (
        <tr className="sub">
          <td colSpan={MAIN_FIELDS.length + 3}>
            {[...(it.info?.notes ?? []), ...(r?.warnings ?? [])].map((n) => (
              <p key={n} className="muted small">
                {n}
              </p>
            ))}
            {it.open && (
              <div className="extra">
                {EXTRA_FIELDS.map((f) => (
                  <label key={f.key}>
                    <span>{f.label}</span>
                    <input value={it.tags[f.key] ?? ''} disabled={!editable} onChange={(e) => onTag(it.id, f.key, e.target.value)} />
                  </label>
                ))}
              </div>
            )}
          </td>
        </tr>
      )}
    </>
  );
}
