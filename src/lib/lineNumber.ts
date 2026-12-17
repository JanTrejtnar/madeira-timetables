import type { Line } from '../types';

/** The numbers a traveller may know the line by on the bus: the new ones (one per direction after a renumbering), else the number itself. */
export function lineNumbers(line: Pick<Line, 'number' | 'newNumber' | 'newNumbers'>): string[] {
  if (line.newNumbers?.length) return line.newNumbers;
  return [line.newNumber || line.number];
}

/** "380 / 381": what the line page shows next to "formerly 80". */
export const lineNumberLabel = (line: Pick<Line, 'number' | 'newNumber' | 'newNumbers'>) => lineNumbers(line).join(' / ');

/** The old number worth showing as "formerly …": only when it differs from what the line is called now. */
export function formerNumber(line: Pick<Line, 'number' | 'newNumber' | 'newNumbers' | 'oldNumber'>): string | null {
  // only a number: the airport line 500 is still "Aerobus" (a name, not a former number)
  if (!line.oldNumber || !/^\d+[a-z]?$/i.test(line.oldNumber)) return null;
  const now = lineNumbers(line);
  if (line.newNumbers?.length) return now.includes(line.oldNumber) ? null : line.oldNumber;
  // a line created under its new number (the Santana lines 801 - 885 of the CAM renumbering): `number` is the new one, `oldNumber` the line it grew out of
  const cur = line.newNumber || line.number;
  return cur && Number(cur) !== Number(line.oldNumber) && line.oldNumber !== cur ? line.oldNumber : null;
}
