/**
 * 휴지통 폴더·백업 폴더 비우기. 영구 삭제라 화면에서 내용과 크기를 보여 주고 확인을 받은 뒤에만 부른다.
 * 비우면 그 폴더에 기대는 되돌리기 기록(휴지통으로 옮기기, 태그 쓰기 백업)도 쓸모가 없어지므로 함께 정리한다.
 */
import type { Journal, JournalItem } from './apply';
import { BACKUP_DIR, TRASH_DIR, type DirHandleLike } from './folder';

export type CleanupTarget = 'trash' | 'backup';
export const DIR_OF: Record<CleanupTarget, string> = { trash: TRASH_DIR, backup: BACKUP_DIR };

export interface FolderSize {
  files: number;
  bytes: number;
  /** 확인용으로 보여 줄 앞쪽 파일 경로(폴더 안 기준) */
  sample: string[];
}

/** 루트 바로 아래 정리용 폴더의 크기. 없으면 undefined */
export async function measure(root: DirHandleLike, target: CleanupTarget, sampleMax = 30): Promise<FolderSize | undefined> {
  let dir: DirHandleLike;
  try { dir = await root.getDirectoryHandle(DIR_OF[target]); } catch { return undefined; }
  const out: FolderSize = { files: 0, bytes: 0, sample: [] };
  const walk = async (d: DirHandleLike, prefix: string) => {
    for await (const h of d.values()) {
      if (h.kind === 'directory') await walk(h, `${prefix}${h.name}/`);
      else {
        out.files++;
        try { out.bytes += (await h.getFile()).size; } catch { /* 크기를 못 읽어도 센다 */ }
        if (out.sample.length < sampleMax) out.sample.push(prefix + h.name);
      }
    }
  };
  await walk(dir, '');
  out.sample.sort((a, b) => a.localeCompare(b));
  return out;
}

/** 정리용 폴더를 통째로 지운다(되돌릴 수 없음). 정해 둔 두 폴더 말고는 지우지 않는다 */
export async function emptyFolder(root: DirHandleLike, target: CleanupTarget): Promise<void> {
  const name = DIR_OF[target];
  if (name !== TRASH_DIR && name !== BACKUP_DIR) throw new Error('지울 수 없는 폴더입니다.');
  if (!root.removeEntry) throw new Error('이 브라우저는 폴더를 지울 수 없습니다.');
  await root.removeEntry(name, { recursive: true });
  try { await root.getDirectoryHandle(name); } catch { return; }
  throw new Error('폴더가 아직 남아 있습니다. 다른 프로그램이 파일을 쓰고 있는지 확인해 주세요.');
}

const uses = (it: JournalItem, target: CleanupTarget) => (target === 'trash' ? it.kind === 'trash' : 'backup' in it);

/** 비우면 쓸모없어지는 기록: 기록마다 남길 항목(빈 배열이면 기록을 지운다) */
export function journalsAfterEmpty(journals: Journal[], target: CleanupTarget): { journal: Journal; remaining: JournalItem[] }[] {
  return journals
    .filter((j) => j.items.some((it) => uses(it, target)))
    .map((journal) => ({ journal, remaining: journal.items.filter((it) => !uses(it, target)) }));
}
