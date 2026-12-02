import { pick } from './util';

const PRE = ['Ash', 'Bram', 'Brad', 'Chip', 'Craw', 'Dun', 'Elm', 'Fair', 'Fen', 'Glen', 'Hart', 'Hol', 'Kings', 'Lang',
  'Lyd', 'Mar', 'Nether', 'Oak', 'Pen', 'Ravens', 'Rush', 'Salt', 'Stan', 'Thorn', 'Tad', 'Wal', 'Wey', 'Whit',
  'Win', 'Wood', 'Yar', 'Bur', 'Cold', 'Gor', 'Har', 'Kel', 'Lox', 'Mel', 'Nor', 'Ox', 'Pid', 'Quen', 'Sher',
  'Stow', 'Tew', 'Wen', 'Brack', 'Ched', 'Dor', 'Hen', 'Lin', 'Mal', 'Pem', 'Sel', 'Tun', 'Ux'];
const SUF = ['ford', 'ham', 'bury', 'ton', 'wick', 'by', 'stead', 'field', 'worth', 'ley', 'borough', 'combe',
  'minster', 'well', 'bridge', 'mouth', 'hurst', 'den', 'cester', 'thorpe', 'stow', 'wood', 'marsh', 'gate', 'ing'];
const BEFORE = ['Upper', 'Lower', 'Little', 'Great', 'Long', 'East', 'West', 'North', 'South', 'Old'];
const AFTER = [' Parva', ' Magna', ' Green', ' Heath', ' Cross', ' End', '-on-Sea'];
const GENERIC = ['Town Centre', 'Retail Park', 'Hospital', 'Industrial Est.', 'Services', 'Station'];

export function townName(): string {
  let name = pick(PRE) + pick(SUF);
  const r = Math.random();
  if (r < 0.18) name = pick(BEFORE) + ' ' + name;
  else if (r < 0.28) name += pick(AFTER);
  return name;
}

export function routeNumber(): string {
  const r = Math.random();
  if (r < 0.15) return 'M' + Math.floor(1 + Math.random() * 69);
  if (r < 0.75) return 'A' + Math.floor(10 + Math.random() * 990);
  return 'B' + Math.floor(1000 + Math.random() * 8999);
}

/** Unique destination names. The first `towns` entries are always proper towns. */
export function destinationNames(count: number): string[] {
  const out = new Set<string>();
  while (out.size < count) {
    out.add(Math.random() < 0.12 ? pick(GENERIC) : townName());
  }
  return [...out];
}
