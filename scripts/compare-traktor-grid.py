"""Compare grid positions and BPM values in two single-track NML exports."""
import argparse
import math
import xml.etree.ElementTree as ET


def read_grid(path):
    root = ET.parse(path).getroot()
    entries = root.findall('./COLLECTION/ENTRY')
    if len(entries) != 1:
        raise ValueError(f'{path}: expected one track, found {len(entries)}')
    result = []
    for cue in entries[0].findall('CUE_V2'):
        if cue.get('TYPE') != '4':
            continue
        grid = cue.find('GRID')
        bpm = float(grid.get('BPM')) if grid is not None and grid.get('BPM') else None
        result.append((float(cue.attrib['START']), bpm))
    return sorted(result)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('candidate')
    parser.add_argument('exported')
    args = parser.parse_args()
    a, b = read_grid(args.candidate), read_grid(args.exported)
    print(f'Grid markers: candidate={len(a)}, exported={len(b)}')
    if len(a) != len(b):
        print('FAIL: marker counts differ')
        return 1
    if not a:
        print('FAIL: no grid markers found')
        return 1
    positions = [abs(x[0] - y[0]) for x, y in zip(a, b)]
    missing = sum(x[1] is None or y[1] is None for x, y in zip(a, b))
    diffs = [abs(x[1] - y[1]) for x, y in zip(a, b)
             if x[1] is not None and y[1] is not None]
    print(f'Max position difference: {max(positions):.6f} ms')
    print(f'Missing BPM pairs: {missing}')
    if diffs:
        print(f'Mean BPM difference: {sum(diffs) / len(diffs):.6f}; max: {max(diffs):.6f}')
    ok = not missing and all(math.isfinite(x) and x <= 0.001 for x in positions + diffs)
    print('PASS: positions and BPM values preserved' if ok else 'FAIL: values changed or missing')
    return 0 if ok else 1


if __name__ == '__main__':
    raise SystemExit(main())
