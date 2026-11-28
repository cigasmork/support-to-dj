import { SaxesParser } from 'saxes';
import { LibraryError } from './types';

/** 가벼운 XML 트리 노드. 자식이 있는 노드의 text는 비워 둔다. */
export interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

/**
 * 엄격한 XML 파서로 트리를 만든다. DOMParser가 없는 Web Worker와 Node에서도 돈다.
 * 문법 오류면 예외를 던진다.
 */
export function parseXmlStrict(text: string): XmlNode {
  const parser = new SaxesParser({ xmlns: false });
  const stack: XmlNode[] = [];
  let root: XmlNode | undefined;

  parser.on('opentag', (tag) => {
    const node: XmlNode = {
      name: tag.name,
      attrs: tag.attributes as Record<string, string>,
      children: [],
      text: '',
    };
    const parent = stack[stack.length - 1];
    if (parent) {
      parent.children.push(node);
      parent.text = '';
    } else {
      root = node;
    }
    stack.push(node);
  });
  parser.on('closetag', () => {
    stack.pop();
  });
  const onText = (t: string) => {
    const top = stack[stack.length - 1];
    if (top && top.children.length === 0) top.text += t;
  };
  parser.on('text', onText);
  parser.on('cdata', onText);
  parser.on('error', (err) => {
    throw err;
  });

  parser.write(text).close();
  if (!root) throw new Error('XML에 루트 요소가 없습니다.');
  return root;
}

/**
 * DJ 앱이 가끔 쓰는, 엄격한 XML이 거부하는 문자를 정리한다.
 * BOM, 루트 앞의 쓰레기, 제어 문자, 이스케이프 안 된 & 를 처리한다.
 */
export function sanitizeXml(text: string): string {
  return text
    .replace(/^﻿/, '')
    .replace(/^[^<]+/, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
    .replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g, '&amp;');
}

const ROOT_CLOSE = /<\/(DJ_PLAYLISTS|NML|plist|VirtualDJ_Database)>\s*$/;

/**
 * 먼저 그대로 파싱해 보고, 실패하면 정리한 뒤 한 번 더 시도한다.
 * 그래도 실패하면 파일이 잘렸는지(클라우드 동기화 중 등) 구분해서 알려 준다.
 */
export function parseXmlLenient(text: string): { root: XmlNode; sanitized: boolean } {
  try {
    return { root: parseXmlStrict(text), sanitized: false };
  } catch {
    // 아래에서 정리 후 재시도
  }
  try {
    return { root: parseXmlStrict(sanitizeXml(text)), sanitized: true };
  } catch (err) {
    if (!ROOT_CLOSE.test(text.trimEnd())) {
      throw new LibraryError(
        'truncated',
        '파일이 중간에 잘린 것 같습니다. iCloud·Dropbox 같은 동기화 폴더에 있다면 다운로드가 끝난 뒤 다시 내보내서 시도해 주세요.',
      );
    }
    const detail = err instanceof Error ? err.message.split('\n')[0].slice(0, 120) : '';
    throw new LibraryError('malformed', `파일을 읽을 수 없습니다. 다시 내보낸 뒤 시도해 주세요. (${detail})`);
  }
}

export function child(node: XmlNode | undefined, name: string): XmlNode | undefined {
  if (!node) return undefined;
  for (const c of node.children) if (c.name === name) return c;
  return undefined;
}

export function childrenNamed(node: XmlNode | undefined, name: string): XmlNode[] {
  if (!node) return [];
  return node.children.filter((c) => c.name === name);
}
