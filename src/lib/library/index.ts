import { detectKind } from './detect';
import { parseApple } from './parsers/apple';
import { parseRekordbox } from './parsers/rekordbox';
import { cratesToPlaylists, parseSerato, parseSeratoCrate } from './parsers/serato';
import { parseTraktor } from './parsers/traktor';
import { parseVirtualDJ } from './parsers/virtualdj';
import { LibraryError, PLATFORM_LABEL, resolveOptions, type ParseOptions, type ParsedLibrary } from './types';
import { parseXmlLenient } from './xml';

export * from './types';
export { camelotToNoteName, parseCamelot, toCamelot } from './keys';
export { computeSummary, type LibrarySummary } from './summary';

export interface InputFile {
  name: string;
  bytes: Uint8Array;
}

/**
 * 사용자가 넣은 파일들에서 라이브러리를 읽는다.
 * 라이브러리 파일 하나와 Serato 크레이트(.crate) 여러 개를 함께 넣을 수 있다.
 */
export function parseLibraryFiles(files: InputFile[], options?: ParseOptions): ParsedLibrary {
  const opts = resolveOptions(options);
  const detected = files.map((f) => ({ file: f, ...detectKind(f.name, f.bytes) }));
  const libs = detected.filter((d) => d.kind !== 'serato-crate' && d.kind !== 'audio' && d.kind !== 'unknown');
  const crates = detected.filter((d) => d.kind === 'serato-crate');

  if (!libs.length) {
    if (crates.length) {
      throw new LibraryError(
        'serato_crate_only',
        '크레이트 파일만 있습니다. 음악 폴더의 _Serato_ 폴더에 있는 "database V2" 파일을 크레이트와 함께 넣어 주세요.',
      );
    }
    if (detected.some((d) => d.kind === 'audio')) {
      throw new LibraryError(
        'audio_file',
        '음원 파일이 아니라 DJ 앱의 라이브러리 파일을 넣어 주세요. (예: Rekordbox › File › Export Collection in xml format)',
      );
    }
    throw new LibraryError(
      'unknown_format',
      '지원하지 않는 파일입니다. Rekordbox XML, Traktor NML, VirtualDJ database.xml, Apple Music Library.xml, Serato database V2를 지원합니다.',
    );
  }

  const main = libs[0];
  let lib: ParsedLibrary;
  if (main.kind === 'serato') {
    lib = parseSerato(main.file.bytes, opts);
  } else {
    const { root, sanitized } = parseXmlLenient(main.text ?? '');
    switch (main.kind) {
      case 'rekordbox':
        lib = parseRekordbox(root, opts);
        break;
      case 'traktor':
        lib = parseTraktor(root, opts);
        break;
      case 'virtualdj':
        lib = parseVirtualDJ(root, opts);
        break;
      default:
        lib = parseApple(root, opts);
    }
    if (sanitized) lib.warnings.unshift('파일에 XML 규칙에 어긋나는 문자가 있어서 정리한 뒤 읽었습니다.');
  }

  if (libs.length > 1) {
    lib.warnings.push(
      `라이브러리 파일이 ${libs.length}개라서 첫 번째(${main.file.name}, ${PLATFORM_LABEL[lib.platform]})만 읽었습니다.`,
    );
  }
  if (crates.length) {
    if (lib.platform === 'serato') {
      const { playlists, missing } = cratesToPlaylists(
        lib,
        crates.map((c) => ({ fileName: c.file.name, paths: parseSeratoCrate(c.file.bytes) })),
      );
      lib.playlists.push(...playlists);
      if (missing) lib.warnings.push(`크레이트에 있는 트랙 ${missing}곡을 데이터베이스에서 찾지 못했습니다.`);
    } else {
      lib.warnings.push('Serato 크레이트는 Serato 데이터베이스와 함께 넣을 때만 읽을 수 있어서 무시했습니다.');
    }
  }
  const ignored = detected.filter((d) => d.kind === 'audio' || d.kind === 'unknown').length;
  if (ignored) lib.warnings.push(`라이브러리 파일이 아닌 파일 ${ignored}개는 무시했습니다.`);
  return lib;
}
